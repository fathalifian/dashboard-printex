-- Proses Press dapat mengerjakan sampai 3 SPK bersamaan. Mesin print (Fedar dan DTF) tetap satu order pada satu waktu.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor. Aman dijalankan ulang.
-- Tidak ada order, riwayat, atau catatan waktu yang dihapus.

-- 1. Aturan satu order per mesin sekarang hanya untuk mesin print.
DROP INDEX IF EXISTS public.print_runs_open_machine;
CREATE UNIQUE INDEX print_runs_open_machine ON public.print_runs(machine_id) WHERE ended_at IS NULL AND machine_id IS NOT NULL AND stage<>'press';

-- 2. Mulai: sama seperti file 21, dengan batas 3 SPK untuk Proses Press.
CREATE OR REPLACE FUNCTION public.printex_start_run(p_order uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; step text; run_stage text; machine uuid; machine_name text; busy text; busy_count int; new_id uuid; entered timestamptz;
BEGIN
  IF NOT public.printex_staff() THEN RAISE EXCEPTION 'Akun belum diberi akses oleh admin' USING ERRCODE='42501'; END IF;
  SELECT * INTO o FROM public.orders WHERE id=p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order tidak ditemukan'; END IF;
  SELECT code INTO step FROM public.production_steps WHERE id=o.current_step_id;
  run_stage := CASE step WHEN 'DESIGN' THEN 'design' WHEN 'PRINTING' THEN 'printing' WHEN 'PRESS' THEN 'press' END;
  IF run_stage IS NULL THEN RAISE EXCEPTION 'Mulai hanya untuk order di Proses Desain, Proses Sublim, atau Proses Press'; END IF;
  IF run_stage='design' AND NOT public.printex_admin() THEN RAISE EXCEPTION 'Role Anda tidak dapat mengerjakan desain' USING ERRCODE='42501'; END IF;
  IF run_stage='press' AND upper(btrim(o.production_type))='DTF' THEN RAISE EXCEPTION 'Press DTF memakai lini sendiri dan tidak dicatat'; END IF;
  UPDATE public.print_runs SET ended_at=greatest(started_at,now()) WHERE order_id=p_order AND ended_at IS NULL AND stage<>run_stage;
  SELECT id INTO new_id FROM public.print_runs WHERE order_id=p_order AND ended_at IS NULL;
  -- Proses Desain: Mulai memindahkan status ke Proses Design; catatannya dibuka oleh trigger design_runs.
  IF run_stage='design' THEN
    IF o.design_status='review' THEN RAISE EXCEPTION 'Desain sedang direview customer. Pindahkan ke Revisi atau Selesai di Board Desain.'; END IF;
    IF o.design_status='incoming' THEN
      UPDATE public.orders SET design_status='process' WHERE id=p_order;
      SELECT id INTO new_id FROM public.print_runs WHERE order_id=p_order AND ended_at IS NULL;
    ELSIF new_id IS NULL THEN
      INSERT INTO public.print_runs(order_id,stage) VALUES(p_order,'design') RETURNING id INTO new_id;
    END IF;
    RETURN new_id;
  END IF;
  IF new_id IS NOT NULL THEN RETURN new_id; END IF;
  SELECT max(h.occurred_at) INTO entered FROM public.process_history h
  WHERE h.order_identity=p_order::text AND (
    (h.step_id=o.current_step_id AND h.event_kind='entered') OR h.next_step_id=o.current_step_id);
  IF entered IS NOT NULL AND EXISTS(SELECT 1 FROM public.print_runs WHERE order_id=p_order AND stage=run_stage AND started_at>=entered) THEN
    RAISE EXCEPTION 'Pengerjaan tahap ini sudah dimulai';
  END IF;
  IF run_stage='printing' THEN
    machine := o.print_machine_id;
    IF machine IS NULL THEN RAISE EXCEPTION 'Pilih mesin print terlebih dahulu'; END IF;
  ELSE
    SELECT CASE WHEN count(*)=1 THEN (array_agg(id))[1] END INTO machine
    FROM public.production_machines WHERE kind='press' AND removed_at IS NULL;
  END IF;
  IF run_stage='press' THEN
    -- Dihitung untuk seluruh Proses Press. Orang yang menekan Mulai bersamaan dilayani bergantian, sehingga batasnya tidak terlewati.
    PERFORM pg_advisory_xact_lock(hashtext('printex_press_runs'));
    UPDATE public.print_runs r SET ended_at=greatest(r.started_at,now())
    FROM public.orders x JOIN public.production_steps s ON s.id=x.current_step_id
    WHERE r.stage='press' AND r.ended_at IS NULL AND x.id=r.order_id AND s.code IS DISTINCT FROM 'PRESS';
    SELECT count(*),string_agg(x.spk_code,', ' ORDER BY r.started_at,x.spk_code) INTO busy_count,busy
    FROM public.print_runs r JOIN public.orders x ON x.id=r.order_id WHERE r.stage='press' AND r.ended_at IS NULL;
    IF busy_count>=3 THEN
      RAISE EXCEPTION 'Proses Press sudah mengerjakan 3 SPK (%). Selesaikan salah satu dulu.',busy;
    END IF;
  ELSIF machine IS NOT NULL THEN
    -- Dua orang yang menekan Mulai bersamaan di mesin yang sama dilayani bergantian.
    SELECT name INTO machine_name FROM public.production_machines WHERE id=machine FOR UPDATE;
    UPDATE public.print_runs r SET ended_at=greatest(r.started_at,now())
    FROM public.orders x JOIN public.production_steps s ON s.id=x.current_step_id
    WHERE r.machine_id=machine AND r.ended_at IS NULL AND x.id=r.order_id
      AND s.code IS DISTINCT FROM CASE r.stage WHEN 'printing' THEN 'PRINTING' END;
    SELECT x.spk_code INTO busy FROM public.print_runs r JOIN public.orders x ON x.id=r.order_id
    WHERE r.machine_id=machine AND r.ended_at IS NULL;
    IF busy IS NOT NULL THEN
      RAISE EXCEPTION 'Mesin % masih mengerjakan %. Geser order itu ke tahap berikutnya dulu.',machine_name,busy;
    END IF;
  END IF;
  INSERT INTO public.print_runs(order_id,machine_id,stage) VALUES(p_order,machine,run_stage) RETURNING id INTO new_id;
  RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.printex_start_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printex_start_run(uuid) TO authenticated;

-- 3. Jam mesin Press untuk dashboard: waktu yang dipakai bersama oleh beberapa SPK dihitung satu kali,
--    sehingga kapasitas dan produktivitas Press tidak terlihat turun.
CREATE OR REPLACE FUNCTION public.printex_efficiency_inputs(p_start date, p_end date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE ps timestamptz; pe timestamptz;
BEGIN
  IF NOT public.printex_staff() THEN RAISE EXCEPTION 'Akun belum diberi akses oleh admin' USING ERRCODE='42501'; END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end<p_start OR p_end-p_start>366 THEN RAISE EXCEPTION 'Periode tidak valid'; END IF;
  ps := p_start::timestamp AT TIME ZONE 'Asia/Jakarta';
  pe := least((p_end+1)::timestamp AT TIME ZONE 'Asia/Jakarta',now());
  RETURN jsonb_build_object(
    'runs',coalesce((SELECT jsonb_agg(jsonb_build_object('machineId',x.machine_id,'stage',x.stage,'milliseconds',x.ms,'meter',x.meter,'count',x.n)) FROM (
      SELECT g.machine_id,g.stage,g.meter,g.n,
        CASE WHEN g.stage='press' AND g.machine_id IS NOT NULL
          THEN (SELECT (sum(extract(epoch FROM upper(span)-lower(span)))*1000)::bigint FROM unnest(g.busy) span) ELSE g.ms END AS ms
      FROM (SELECT r.machine_id,r.stage,
        range_agg(tstzrange(greatest(r.started_at,ps),least(coalesce(r.ended_at,now()),pe))) AS busy,
        sum(greatest(0,extract(epoch FROM least(coalesce(r.ended_at,now()),pe)-greatest(r.started_at,ps)))*1000)::bigint AS ms,
        sum(CASE WHEN r.ended_at>=ps AND r.ended_at<pe THEN o.meter ELSE 0 END) AS meter,
        count(*) FILTER (WHERE r.ended_at>=ps AND r.ended_at<pe) AS n
      FROM public.print_runs r JOIN public.orders o ON o.id=r.order_id
      WHERE r.started_at<pe AND coalesce(r.ended_at,now())>ps
        AND NOT (r.stage='press' AND upper(btrim(o.production_type))='DTF')
      GROUP BY r.machine_id,r.stage) g) x),'[]'::jsonb),
    'shifts',coalesce((SELECT jsonb_agg(jsonb_build_object('stage',x.stage,'manHours',x.mh,'peopleDays',x.pd)) FROM (
      WITH days AS (
        SELECT DISTINCT (h.occurred_at AT TIME ZONE 'Asia/Jakarta')::date AS d FROM public.process_history h
        WHERE h.occurred_at>=ps AND h.occurred_at<pe
        UNION
        SELECT s.work_date FROM public.operator_shifts s WHERE s.work_date BETWEEN p_start AND p_end
      ), crew AS (
        SELECT st.stage,
          coalesce(s.people,CASE st.stage WHEN 'printing' THEN c.operators_printing WHEN 'dtf' THEN c.operators_dtf
            WHEN 'press' THEN c.operators_press ELSE c.operators_design END) AS people,
          coalesce(s.hours,c.effective_hours) AS hours
        FROM days dy CROSS JOIN public.production_settings c
        CROSS JOIN (VALUES ('design'),('printing'),('press'),('dtf')) st(stage)
        LEFT JOIN public.operator_shifts s ON s.work_date=dy.d AND s.stage=st.stage
      )
      SELECT stage,sum(people*hours) AS mh,sum(people) AS pd FROM crew WHERE people>0 GROUP BY stage) x),'[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.printex_efficiency_inputs(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printex_efficiency_inputs(date,date) TO authenticated;

NOTIFY pgrst, 'reload schema';
