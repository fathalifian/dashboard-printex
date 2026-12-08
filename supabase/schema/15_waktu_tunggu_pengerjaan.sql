-- Waktu tunggu dan waktu pengerjaan di board: Proses Desain, Proses Sublim, dan Proses Press.
-- Waktu tunggu   = order masuk tahap sampai tombol Mulai ditekan.
-- Waktu pengerjaan = tombol Mulai sampai order digeser ke tahap lain (trigger close_runs_on_move menutup catatannya).
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor. Aman dijalankan ulang.

-- 1. Catatan Mulai juga dipakai di Proses Desain (tanpa mesin).
ALTER TABLE public.print_runs DROP CONSTRAINT IF EXISTS print_runs_stage_check;
ALTER TABLE public.print_runs ADD CONSTRAINT print_runs_stage_check CHECK (stage IN ('design','printing','press'));

-- 2. Mulai desain/cetak/press. Cetak memakai mesin order; press memakai satu-satunya mesin Press bila hanya ada satu.
--    Satu catatan per kunjungan tahap: catatan baru hanya bila order belum dimulai sejak terakhir masuk tahap ini.
CREATE OR REPLACE FUNCTION public.printex_start_run(p_order uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; step text; run_stage text; machine uuid; busy text; new_id uuid; entered timestamptz;
BEGIN
  IF NOT public.printex_staff() THEN RAISE EXCEPTION 'Akun belum diberi akses oleh admin' USING ERRCODE='42501'; END IF;
  SELECT * INTO o FROM public.orders WHERE id=p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order tidak ditemukan'; END IF;
  SELECT code INTO step FROM public.production_steps WHERE id=o.current_step_id;
  run_stage := CASE step WHEN 'DESIGN' THEN 'design' WHEN 'PRINTING' THEN 'printing' WHEN 'PRESS' THEN 'press' END;
  IF run_stage IS NULL THEN RAISE EXCEPTION 'Mulai hanya untuk order di Proses Desain, Proses Sublim, atau Proses Press'; END IF;
  IF run_stage='press' AND upper(btrim(o.production_type))='DTF' THEN RAISE EXCEPTION 'Press DTF memakai lini sendiri dan tidak dicatat'; END IF;
  IF EXISTS(SELECT 1 FROM public.print_runs WHERE order_id=p_order AND ended_at IS NULL) THEN RAISE EXCEPTION 'Order ini sedang berjalan'; END IF;
  SELECT max(h.occurred_at) INTO entered FROM public.process_history h
  WHERE h.order_identity=p_order::text AND (
    (h.step_id=o.current_step_id AND h.event_kind='entered') OR h.next_step_id=o.current_step_id);
  IF entered IS NOT NULL AND EXISTS(SELECT 1 FROM public.print_runs WHERE order_id=p_order AND stage=run_stage AND started_at>=entered) THEN
    RAISE EXCEPTION 'Pengerjaan tahap ini sudah dimulai';
  END IF;
  IF run_stage='printing' THEN
    machine := o.print_machine_id;
    IF machine IS NULL THEN RAISE EXCEPTION 'Pilih mesin print terlebih dahulu'; END IF;
  ELSIF run_stage='press' THEN
    SELECT CASE WHEN count(*)=1 THEN (array_agg(id))[1] END INTO machine
    FROM public.production_machines WHERE kind='press' AND removed_at IS NULL;
  END IF;
  IF machine IS NOT NULL THEN
    SELECT x.spk_code INTO busy FROM public.print_runs r JOIN public.orders x ON x.id=r.order_id
    WHERE r.machine_id=machine AND r.ended_at IS NULL;
    IF busy IS NOT NULL THEN RAISE EXCEPTION 'Mesin masih mengerjakan SPK %. Geser order itu ke tahap berikutnya dulu.', busy; END IF;
  END IF;
  INSERT INTO public.print_runs(order_id,machine_id,stage) VALUES(p_order,machine,run_stage) RETURNING id INTO new_id;
  RETURN new_id;
END $$;

REVOKE ALL ON FUNCTION public.printex_start_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printex_start_run(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
