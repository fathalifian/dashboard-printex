-- Perbaikan tombol Mulai di Proses Desain, Proses Sublim, dan Proses Press.
-- Satu mesin tetap mengerjakan satu order pada satu waktu.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor. Aman dijalankan ulang.
-- Tidak ada order, riwayat, atau catatan waktu yang dihapus.

-- 1. Mulai. Menekan Mulai pada order yang sudah berjalan tidak lagi menjadi error: catatan yang berjalan dipakai terus.
--    Catatan tertinggal dari tahap yang sudah lewat ditutup, sehingga tidak menahan order atau mesinnya.
CREATE OR REPLACE FUNCTION public.printex_start_run(p_order uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; step text; run_stage text; machine uuid; machine_name text; busy text; new_id uuid; entered timestamptz;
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
  IF machine IS NOT NULL THEN
    -- Dua orang yang menekan Mulai bersamaan di mesin yang sama dilayani bergantian.
    SELECT name INTO machine_name FROM public.production_machines WHERE id=machine FOR UPDATE;
    UPDATE public.print_runs r SET ended_at=greatest(r.started_at,now())
    FROM public.orders x JOIN public.production_steps s ON s.id=x.current_step_id
    WHERE r.machine_id=machine AND r.ended_at IS NULL AND x.id=r.order_id
      AND s.code IS DISTINCT FROM CASE r.stage WHEN 'printing' THEN 'PRINTING' WHEN 'press' THEN 'PRESS' END;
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

-- 2. Mengganti mesin saat order sedang dicetak ikut memindahkan catatannya, sehingga mesin lama langsung bebas.
CREATE OR REPLACE FUNCTION public.printex_set_print_machine(p_order uuid, p_expected_version bigint, p_machine uuid, p_move boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; m public.production_machines; step text; required text; busy text;
BEGIN
  IF NOT public.printex_staff() THEN RAISE EXCEPTION 'Akun belum diberi akses oleh admin' USING ERRCODE='42501'; END IF;
  SELECT * INTO o FROM public.orders WHERE id=p_order;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order tidak ditemukan'; END IF;
  SELECT * INTO m FROM public.production_machines WHERE id=p_machine AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mesin tidak tersedia'; END IF;
  required := CASE WHEN upper(btrim(o.production_type))='DTF' THEN 'dtf' ELSE 'fedar' END;
  IF m.kind<>required THEN RAISE EXCEPTION 'Order DTF hanya dapat dicetak di mesin DTF; bahan lain di mesin Fedar'; END IF;
  IF p_move THEN
    PERFORM public.printex_mutate_order('move',p_order,p_expected_version,jsonb_build_object('code','PRINTING'));
  ELSIF o.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Order telah diubah oleh pengguna lain. Muat ulang lalu coba kembali.' USING ERRCODE='40001';
  END IF;
  SELECT * INTO o FROM public.orders WHERE id=p_order FOR UPDATE;
  SELECT code INTO step FROM public.production_steps WHERE id=o.current_step_id;
  IF step IS DISTINCT FROM 'PRINTING' THEN RAISE EXCEPTION 'Mesin hanya dapat dipilih saat order berada di Proses Sublim'; END IF;
  IF EXISTS(SELECT 1 FROM public.print_runs WHERE order_id=p_order AND stage='printing' AND ended_at IS NULL AND machine_id IS DISTINCT FROM p_machine) THEN
    PERFORM 1 FROM public.production_machines WHERE id=p_machine FOR UPDATE;
    SELECT x.spk_code INTO busy FROM public.print_runs r JOIN public.orders x ON x.id=r.order_id
    WHERE r.machine_id=p_machine AND r.ended_at IS NULL;
    IF busy IS NOT NULL THEN RAISE EXCEPTION 'Mesin % masih mengerjakan %. Pilih mesin lain atau geser order itu dulu.',m.name,busy; END IF;
    UPDATE public.print_runs SET machine_id=p_machine WHERE order_id=p_order AND stage='printing' AND ended_at IS NULL;
  END IF;
  IF o.print_machine_id IS DISTINCT FROM p_machine THEN UPDATE public.orders SET print_machine_id=p_machine WHERE id=p_order; END IF;
END $$;
REVOKE ALL ON FUNCTION public.printex_set_print_machine(uuid,bigint,uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printex_set_print_machine(uuid,bigint,uuid,boolean) TO authenticated;

-- 3. Rapikan catatan yang masih berjalan: tutup yang tahapnya sudah lewat, lalu samakan mesinnya dengan mesin order.
UPDATE public.print_runs r SET ended_at=greatest(r.started_at,now())
FROM public.orders o JOIN public.production_steps s ON s.id=o.current_step_id
WHERE o.id=r.order_id AND r.ended_at IS NULL
  AND s.code IS DISTINCT FROM CASE r.stage WHEN 'design' THEN 'DESIGN' WHEN 'printing' THEN 'PRINTING' WHEN 'press' THEN 'PRESS' END;
UPDATE public.print_runs r SET machine_id=pick.machine
FROM (SELECT DISTINCT ON (o.print_machine_id) x.id,o.print_machine_id AS machine
  FROM public.print_runs x JOIN public.orders o ON o.id=x.order_id
  WHERE x.stage='printing' AND x.ended_at IS NULL AND o.print_machine_id IS NOT NULL AND x.machine_id IS DISTINCT FROM o.print_machine_id
    AND NOT EXISTS(SELECT 1 FROM public.print_runs y WHERE y.machine_id=o.print_machine_id AND y.ended_at IS NULL)
  ORDER BY o.print_machine_id,x.started_at) pick
WHERE r.id=pick.id;

NOTIFY pgrst, 'reload schema';
