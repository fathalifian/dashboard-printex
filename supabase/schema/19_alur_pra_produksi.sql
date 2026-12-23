-- Alur baru: praproduksi (desain dan pembayaran) lebih dulu, baru penerbitan SPK, lalu produksi.
--   Proses Desain -> Menunggu Pembayaran -> Penerbitan SPK -> Proses Sublim -> Proses Press -> Order Selesai -> Diterima Customer
-- Proses Desain punya empat status di Board Desain: Order Masuk, Proses Design, Review Customer, dan Revisi.
-- "Tambah Design" mulai dari Proses Desain (nama customer, estimasi selesai, foto). "Tambah Order" langsung ke Penerbitan SPK.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor, sesudah 18_judul_file_spk_otomatis.sql.
-- Aman dijalankan ulang. Order, kode SPK, foto, dan arsip tetap; order di Order Masuk pindah ke Proses Desain (status Order Masuk).

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('public.orders') AND attname='file_title' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Jalankan supabase/schema/18_judul_file_spk_otomatis.sql terlebih dahulu.';
  END IF;
END $$;

-- 1. Status desain. Hanya berarti selama order berada di Proses Desain.
--    Order desain belum punya data SPK: production_type kosong dan meter 0 sampai SPK diterbitkan.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS design_status text NOT NULL DEFAULT 'incoming';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS design_status_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_design_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_design_status_check CHECK (design_status IN ('incoming','process','review','revision'));
ALTER TABLE public.order_activity DROP CONSTRAINT IF EXISTS order_activity_action_check;
ALTER TABLE public.order_activity ADD CONSTRAINT order_activity_action_check
  CHECK (action IN ('create','edit','issue','design','move','machine','photo','archive','finish','delete'));

-- 2. Aturan order. Tahap awal: order desain di Proses Desain, order dengan data lengkap di Penerbitan SPK.
CREATE OR REPLACE FUNCTION public.printex_order_defaults() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE step_code text;
BEGIN
  IF current_setting('printex.importing',true)='yes' THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    -- Tanpa jenis produksi = order desain (SPK belum diterbitkan); dengan data lengkap langsung ke Penerbitan SPK.
    SELECT id INTO NEW.current_step_id FROM public.production_steps WHERE code=CASE WHEN NEW.production_type='' THEN 'DESIGN' ELSE 'SPK' END;
  END IF;
  SELECT code INTO STRICT step_code FROM public.production_steps WHERE id=NEW.current_step_id;
  NEW.order_state := CASE WHEN step_code IN ('DONE','ARCHIVE') THEN 'completed' ELSE 'active' END;
  NEW.updated_at := statement_timestamp();
  IF TG_OP='INSERT' THEN NEW.design_status_at := statement_timestamp();
  ELSE
    NEW.version := OLD.version+1;
    IF NEW.design_status IS DISTINCT FROM OLD.design_status OR NEW.current_step_id IS DISTINCT FROM OLD.current_step_id THEN
      NEW.design_status_at := statement_timestamp();
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Order hanya pindah ke tahap sebelah, kecuali DTF melewati Press. Tahap produksi memerlukan data SPK.
CREATE OR REPLACE FUNCTION public.enforce_adjacent_order_stage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous_code text; next_code text; previous_position integer; next_position integer;
BEGIN
  IF current_setting('printex.importing',true)='yes' THEN RETURN NEW; END IF;
  IF OLD.current_step_id IS NOT DISTINCT FROM NEW.current_step_id THEN RETURN NEW; END IF;
  SELECT code,sequence INTO previous_code,previous_position FROM public.production_steps WHERE id=OLD.current_step_id;
  SELECT code,sequence INTO next_code,next_position FROM public.production_steps WHERE id=NEW.current_step_id;
  IF previous_code='PRINTING' AND next_code='DONE' AND NEW.production_type='DTF' THEN RETURN NEW; END IF;
  IF previous_position IS NULL OR next_position IS NULL OR abs(next_position-previous_position)<>1 THEN
    RAISE EXCEPTION 'Orders can only move to the previous or next stage, or skip Press for DTF';
  END IF;
  IF next_code IN ('SPK','PRINTING','PRESS','DONE') AND NEW.production_type='' THEN
    RAISE EXCEPTION 'Data SPK belum lengkap. Isi Penerbitan SPK terlebih dahulu.';
  END IF;
  RETURN NEW;
END $$;

-- 3. Riwayat aktivitas mencatat status desain dan penerbitan SPK.
CREATE OR REPLACE FUNCTION public.printex_log_order_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  actor_label text;
  o public.orders;
  kind text;
  diff jsonb := '{}';
BEGIN
  -- Skrip pemindahan data tidak dicatat sebagai aktivitas pengguna.
  IF TG_OP='UPDATE' AND current_setting('printex.importing',true)='yes' THEN RETURN NULL; END IF;
  SELECT p.full_name INTO actor_label FROM public.profiles p WHERE p.id=actor;
  IF TG_OP='INSERT' THEN
    o := NEW; kind := 'create';
  ELSIF TG_OP='DELETE' THEN
    o := OLD; kind := 'delete';
  ELSE
    o := NEW;
    -- Pasangan [lama, baru] per kolom yang berubah. Versi dan updated_at saja tidak dicatat.
    IF NEW.current_step_id IS DISTINCT FROM OLD.current_step_id THEN
      diff := diff || jsonb_build_object('stage', jsonb_build_array(
        (SELECT s.name FROM public.production_steps s WHERE s.id=OLD.current_step_id),
        (SELECT s.name FROM public.production_steps s WHERE s.id=NEW.current_step_id)));
    END IF;
    IF NEW.current_step_id IS NOT DISTINCT FROM OLD.current_step_id AND NEW.design_status IS DISTINCT FROM OLD.design_status THEN
      diff := diff || jsonb_build_object('design', jsonb_build_array(OLD.design_status, NEW.design_status));
    END IF;
    IF NEW.spk_code IS DISTINCT FROM OLD.spk_code THEN diff := diff || jsonb_build_object('spk', jsonb_build_array(OLD.spk_code, NEW.spk_code)); END IF;
    IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
      diff := diff || jsonb_build_object('customer', jsonb_build_array(
        (SELECT c.name FROM public.customers c WHERE c.id=OLD.customer_id), (SELECT c.name FROM public.customers c WHERE c.id=NEW.customer_id)));
    END IF;
    IF NEW.production_type IS DISTINCT FROM OLD.production_type THEN diff := diff || jsonb_build_object('type', jsonb_build_array(OLD.production_type, NEW.production_type)); END IF;
    IF NEW.meter IS DISTINCT FROM OLD.meter THEN diff := diff || jsonb_build_object('meter', jsonb_build_array(OLD.meter, NEW.meter)); END IF;
    IF NEW.paper_width IS DISTINCT FROM OLD.paper_width THEN diff := diff || jsonb_build_object('paper', jsonb_build_array(OLD.paper_width, NEW.paper_width)); END IF;
    IF NEW.fabric_type IS DISTINCT FROM OLD.fabric_type THEN diff := diff || jsonb_build_object('fabric', jsonb_build_array(OLD.fabric_type, NEW.fabric_type)); END IF;
    IF NEW.file_title IS DISTINCT FROM OLD.file_title THEN diff := diff || jsonb_build_object('file_title', jsonb_build_array(OLD.file_title, NEW.file_title)); END IF;
    IF NEW.customer_type IS DISTINCT FROM OLD.customer_type THEN diff := diff || jsonb_build_object('customer_type', jsonb_build_array(OLD.customer_type, NEW.customer_type)); END IF;
    IF NEW.order_date IS DISTINCT FROM OLD.order_date THEN diff := diff || jsonb_build_object('order_date', jsonb_build_array(OLD.order_date, NEW.order_date)); END IF;
    IF NEW.due_at IS DISTINCT FROM OLD.due_at THEN diff := diff || jsonb_build_object('due', jsonb_build_array(OLD.due_at, NEW.due_at)); END IF;
    IF NEW.notes IS DISTINCT FROM OLD.notes THEN diff := diff || jsonb_build_object('notes', jsonb_build_array(left(OLD.notes, 200), left(NEW.notes, 200))); END IF;
    IF NEW.print_machine_id IS DISTINCT FROM OLD.print_machine_id THEN
      diff := diff || jsonb_build_object('machine', jsonb_build_array(
        (SELECT m.name FROM public.production_machines m WHERE m.id=OLD.print_machine_id), (SELECT m.name FROM public.production_machines m WHERE m.id=NEW.print_machine_id)));
    END IF;
    IF NEW.photo_path IS DISTINCT FROM OLD.photo_path THEN diff := diff || jsonb_build_object('photo', jsonb_build_array(OLD.photo_path IS NOT NULL, NEW.photo_path IS NOT NULL)); END IF;
    IF NEW.delivery_method IS DISTINCT FROM OLD.delivery_method THEN diff := diff || jsonb_build_object('delivery', jsonb_build_array(OLD.delivery_method, NEW.delivery_method)); END IF;
    IF diff='{}' AND NOT (OLD.archive_finalized_at IS NULL AND NEW.archive_finalized_at IS NOT NULL) THEN RETURN NULL; END IF;
    kind := CASE
      WHEN OLD.archive_finalized_at IS NULL AND NEW.archive_finalized_at IS NOT NULL THEN 'finish'
      WHEN OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN 'archive'
      WHEN diff ? 'stage' AND OLD.production_type='' AND NEW.production_type<>'' THEN 'issue'
      WHEN diff ? 'stage' THEN 'move'
      WHEN diff - 'design' = '{}' THEN 'design'
      WHEN diff - 'photo' = '{}' THEN 'photo'
      WHEN diff - 'machine' = '{}' THEN 'machine'
      ELSE 'edit' END;
  END IF;
  INSERT INTO public.order_activity(order_identity, spk_code, action, changes, actor_id, actor_name)
  VALUES (o.id::text, o.spk_code, kind, diff, actor, coalesce(actor_label, CASE WHEN actor IS NULL THEN 'Sistem' END));
  RETURN NULL;
END $$;

-- 4. Waktu pengerjaan desain: berjalan selama Proses Design dan Revisi, berhenti selama Order Masuk dan Review Customer.
--    Keluar dari Proses Desain menutup catatan lewat trigger close_runs_on_move.
CREATE OR REPLACE FUNCTION public.printex_design_runs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF current_setting('printex.importing',true)='yes'
     OR NOT EXISTS(SELECT 1 FROM public.production_steps WHERE id=NEW.current_step_id AND code='DESIGN') THEN RETURN NULL; END IF;
  IF NEW.design_status IN ('process','revision') THEN
    INSERT INTO public.print_runs(order_id,stage) SELECT NEW.id,'design'
      WHERE NOT EXISTS(SELECT 1 FROM public.print_runs WHERE order_id=NEW.id AND ended_at IS NULL);
  ELSE
    UPDATE public.print_runs SET ended_at=greatest(started_at,now()) WHERE order_id=NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.printex_design_runs() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS design_runs ON public.orders;
CREATE TRIGGER design_runs AFTER UPDATE OF design_status,current_step_id ON public.orders
  FOR EACH ROW WHEN (OLD.design_status IS DISTINCT FROM NEW.design_status OR OLD.current_step_id IS DISTINCT FROM NEW.current_step_id)
  EXECUTE FUNCTION public.printex_design_runs();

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
  -- Proses Desain: Mulai memindahkan status ke Proses Design; catatannya dibuka oleh trigger design_runs.
  IF run_stage='design' THEN
    IF NOT public.printex_admin() THEN RAISE EXCEPTION 'Role Anda tidak dapat mengerjakan desain' USING ERRCODE='42501'; END IF;
    IF o.design_status='review' THEN RAISE EXCEPTION 'Desain sedang direview customer. Pindahkan ke Revisi atau Selesai di Board Desain.'; END IF;
    IF o.design_status<>'incoming' THEN RAISE EXCEPTION 'Order ini sedang berjalan'; END IF;
    UPDATE public.orders SET design_status='process' WHERE id=p_order;
    SELECT id INTO new_id FROM public.print_runs WHERE order_id=p_order AND ended_at IS NULL;
    RETURN new_id;
  END IF;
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

-- 5. Simpan order: 'create' (design=true untuk order desain), 'issue' (Penerbitan SPK), dan 'design' (status desain).
CREATE OR REPLACE FUNCTION public.printex_mutate_order(p_action text, p_order_id uuid, p_expected_version bigint, p_data jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; customer_uuid uuid; stage_uuid uuid; actor_role text; source_code text; new_code text; title text;
  is_design boolean := false;
BEGIN
  -- Profil dikunci sampai commit, termasuk terhadap perubahan peran bersamaan.
  SELECT p.role INTO actor_role FROM public.profiles p
    WHERE p.id=auth.uid() AND p.is_active AND p.role IN ('manager','customer_service','designer','operator') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun belum diberi akses oleh admin' USING ERRCODE='42501'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('create','edit','issue','design','move','delete','archive','finish') THEN RAISE EXCEPTION 'Aksi tidak valid'; END IF;
  IF actor_role='operator' AND p_action<>'move' THEN
    RAISE EXCEPTION 'Operator tidak dapat menambah, mengedit, menghapus, atau mengarsipkan order' USING ERRCODE='42501';
  END IF;

  -- Order desain hanya berisi nama customer, estimasi selesai, dan catatan; data SPK diisi saat diterbitkan ('issue').
  is_design := (p_action='create' AND coalesce(p_data->>'design','')='true')
    OR (p_action='edit' AND nullif(p_data->>'productionType','') IS NULL
      AND EXISTS(SELECT 1 FROM public.orders x WHERE x.id=p_order_id AND x.production_type=''));
  IF is_design THEN
    IF nullif(trim(p_data->>'customerName'),'') IS NULL OR length(p_data->>'customerName')>200 OR nullif(p_data->>'dueDate','') IS NULL THEN
      RAISE EXCEPTION 'Nama customer dan estimasi selesai wajib diisi';
    END IF;
    IF length(trim(p_data->>'customerPhone'))>30 THEN RAISE EXCEPTION 'Nomor WhatsApp maksimal 30 karakter'; END IF;
  ELSIF p_action IN ('create','edit','issue') THEN
    IF p_data->>'productionType'='DTF' THEN p_data := jsonb_set(p_data,'{paperWidth}','"0.6"'::jsonb); END IF;
    -- Jenis aktif. Order yang sudah ada boleh disimpan ulang dengan jenisnya meskipun jenis itu sudah dinonaktifkan.
    IF p_data->>'productionType' IS NULL OR NOT (
         EXISTS(SELECT 1 FROM public.production_types t WHERE t.name=p_data->>'productionType' AND t.removed_at IS NULL)
         OR (p_action IN ('edit','issue') AND EXISTS(SELECT 1 FROM public.orders x WHERE x.id=p_order_id AND x.production_type=p_data->>'productionType'))) THEN
      RAISE EXCEPTION 'Jenis produksi tidak tersedia. Pilih jenis yang aktif di Pusat Admin → Pengaturan produk.';
    END IF;
    -- Jenis kain (opsional); order yang sudah ada boleh disimpan ulang dengan kainnya meskipun kain itu sudah dinonaktifkan.
    IF nullif(p_data->>'fabricType','') IS NOT NULL AND NOT (
         EXISTS(SELECT 1 FROM public.fabric_types f WHERE f.name=p_data->>'fabricType' AND f.removed_at IS NULL)
         OR (p_action IN ('edit','issue') AND EXISTS(SELECT 1 FROM public.orders x WHERE x.id=p_order_id AND x.fabric_type=p_data->>'fabricType'))) THEN
      RAISE EXCEPTION 'Jenis kain tidak tersedia. Pilih jenis kain yang aktif di Pusat Admin → Pengaturan produk.';
    END IF;
    IF p_data->>'productionType'<>'DTF' AND p_data->>'paperWidth' IS NOT NULL THEN
      IF p_data->>'paperWidth' !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'Lebar kertas tidak valid'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.paper_widths w WHERE w.meters=(p_data->>'paperWidth')::numeric AND w.removed_at IS NULL)
         AND NOT (p_action IN ('edit','issue') AND (p_data->>'paperWidth')::numeric<>0.6 AND EXISTS(SELECT 1 FROM public.orders x WHERE x.id=p_order_id AND x.paper_width=(p_data->>'paperWidth')::numeric)) THEN
        RAISE EXCEPTION 'Lebar kertas tidak tersedia. Pilih lebar yang aktif di Pusat Admin → Pengaturan produk.';
      END IF;
    END IF;
    IF length(trim(p_data->>'customerPhone'))>30 THEN RAISE EXCEPTION 'Nomor WhatsApp maksimal 30 karakter'; END IF;
    IF nullif(trim(p_data->>'customerName'),'') IS NULL OR length(p_data->>'customerName')>200
       OR p_data->>'meter' IS NULL OR (p_data->>'meter')::numeric<0
       OR p_data->>'customerType' IS NULL OR p_data->>'customerType' NOT IN ('regular','priority')
       OR nullif(p_data->>'orderDate','') IS NULL OR nullif(p_data->>'dueDate','') IS NULL THEN
      RAISE EXCEPTION 'Data order tidak lengkap atau tidak valid';
    END IF;
    title := nullif(trim(p_data->>'fileTitle'),'');
    IF length(title)>200 THEN RAISE EXCEPTION 'Judul file maksimal 200 karakter'; END IF;
  END IF;

  IF p_action='create' THEN
    -- UUID dari klien membuat pengiriman ulang setelah respons hilang tetap aman.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id::text,0));
    IF EXISTS(SELECT 1 FROM public.orders WHERE id=p_order_id) THEN RETURN p_order_id; END IF;
    -- Kode SPK selalu dari urutan database; kode kiriman klien diabaikan. Nomor yang sudah terpakai dilewati.
    LOOP
      new_code := 'SPK-'||lpad(nextval('public.printex_spk_seq')::text,10,'0');
      EXIT WHEN NOT EXISTS(SELECT 1 FROM public.orders WHERE spk_code=new_code);
    END LOOP;
    INSERT INTO public.customers(name,phone)
      VALUES(trim(p_data->>'customerName'),nullif(trim(p_data->>'customerPhone'),'')) RETURNING id INTO customer_uuid;
    IF is_design THEN
      INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,order_date,due_at,notes)
      VALUES(p_order_id,new_code,customer_uuid,'',0,
        coalesce(nullif(p_data->>'orderDate','')::date,(now() AT TIME ZONE 'Asia/Jakarta')::date),(p_data->>'dueDate')::date,coalesce(p_data->>'notes',''));
      RETURN p_order_id;
    END IF;
    INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,paper_width,customer_type,order_date,due_at,notes,fabric_type,file_title)
    VALUES(p_order_id,new_code,customer_uuid,
      p_data->>'productionType',(p_data->>'meter')::numeric,(p_data->>'paperWidth')::numeric,p_data->>'customerType',
      (p_data->>'orderDate')::date,(p_data->>'dueDate')::date,coalesce(p_data->>'notes',''),nullif(p_data->>'fabricType',''),title);
    RETURN p_order_id;
  END IF;

  SELECT * INTO o FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order sudah dihapus atau tidak ditemukan'; END IF;
  SELECT code INTO source_code FROM public.production_steps WHERE id=o.current_step_id;
  IF actor_role='operator' AND (source_code IS NULL OR source_code NOT IN ('SPK','PRINTING','PRESS','DONE')
     OR coalesce(p_data->>'code','') NOT IN ('SPK','PRINTING','PRESS','DONE')) THEN
    RAISE EXCEPTION 'Operator hanya dapat memindahkan order antara Penerbitan SPK, Sublim, Press, dan Order Selesai' USING ERRCODE='42501';
  END IF;
  IF p_action='finish' AND o.archive_finalized_at IS NOT NULL THEN RETURN o.id; END IF;
  IF o.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Order sudah diubah perangkat lain. Muat ulang dan coba lagi.' USING ERRCODE='40001';
  END IF;
  IF p_action='issue' THEN
    IF source_code<>'DESIGN_DONE' THEN RAISE EXCEPTION 'SPK hanya dapat diterbitkan untuk order di Menunggu Pembayaran'; END IF;
    SELECT id INTO STRICT stage_uuid FROM public.production_steps WHERE code='SPK';
  END IF;
  CASE p_action
  WHEN 'edit','issue' THEN
    -- Kode SPK tidak dapat diubah.
    UPDATE public.customers SET name=trim(p_data->>'customerName'),
      phone=CASE WHEN p_data ? 'customerPhone' THEN nullif(trim(p_data->>'customerPhone'),'') ELSE phone END,
      updated_at=statement_timestamp() WHERE id=o.customer_id;
    IF is_design THEN
      UPDATE public.orders SET due_at=(p_data->>'dueDate')::date,notes=CASE WHEN p_data ? 'notes' THEN coalesce(p_data->>'notes','') ELSE o.notes END WHERE id=o.id;
      RETURN o.id;
    END IF;
    -- Penerbitan SPK mengisi data dan memindahkan order dalam satu langkah; kode SPK tetap sama.
    -- Klien lama tanpa paperWidth mempertahankan lebar yang tersimpan.
    UPDATE public.orders SET production_type=p_data->>'productionType',meter=(p_data->>'meter')::numeric,
      paper_width=CASE WHEN p_data->>'productionType'='DTF' THEN 0.6
        WHEN p_data ? 'paperWidth' THEN (p_data->>'paperWidth')::numeric
        WHEN o.paper_width=0.6 THEN NULL ELSE o.paper_width END,
      customer_type=p_data->>'customerType',order_date=(p_data->>'orderDate')::date,due_at=(p_data->>'dueDate')::date,
      notes=coalesce(p_data->>'notes',''),fabric_type=CASE WHEN p_data ? 'fabricType' THEN nullif(p_data->>'fabricType','') ELSE o.fabric_type END,
      file_title=CASE WHEN p_data ? 'fileTitle' THEN title ELSE o.file_title END,
      current_step_id=coalesce(stage_uuid,o.current_step_id) WHERE id=o.id;
  WHEN 'design' THEN
    IF source_code<>'DESIGN' THEN RAISE EXCEPTION 'Status desain hanya dapat diubah di Proses Desain'; END IF;
    IF coalesce(p_data->>'status','') NOT IN ('incoming','process','review','revision') THEN RAISE EXCEPTION 'Status desain tidak valid'; END IF;
    UPDATE public.orders SET design_status=p_data->>'status' WHERE id=o.id;
  WHEN 'move' THEN
    IF p_data->>'code'='ARCHIVE' THEN RAISE EXCEPTION 'Konfirmasi penyerahan sebelum arsip'; END IF;
    SELECT id INTO STRICT stage_uuid FROM public.production_steps WHERE code=p_data->>'code';
    IF nullif(p_data->>'designStatus','') IS NOT NULL AND p_data->>'designStatus' NOT IN ('incoming','process','review','revision') THEN
      RAISE EXCEPTION 'Status desain tidak valid';
    END IF;
    -- Desain yang dikembalikan dari Menunggu Pembayaran masuk ke Revisi, kecuali kolom tujuannya disebutkan.
    UPDATE public.orders SET current_step_id=stage_uuid,
      design_status=CASE WHEN p_data->>'code'='DESIGN' THEN coalesce(nullif(p_data->>'designStatus',''),
        CASE WHEN source_code='DESIGN' THEN o.design_status ELSE 'revision' END) ELSE o.design_status END WHERE id=o.id;
  WHEN 'archive' THEN
    SELECT id INTO STRICT stage_uuid FROM public.production_steps WHERE code='ARCHIVE';
    UPDATE public.orders SET current_step_id=stage_uuid,delivery_method=p_data->>'deliveryMethod' WHERE id=o.id;
  WHEN 'finish' THEN
    UPDATE public.orders SET archive_finalized_at=statement_timestamp() WHERE id=o.id;
  WHEN 'delete' THEN
    DELETE FROM public.orders WHERE id=o.id;
  END CASE;
  RETURN o.id;
END $$;

-- 6. Laporan: waktu produksi dihitung sejak tahap pertama order, dan Penerbitan SPK ikut dihitung.
CREATE OR REPLACE FUNCTION public.printex_refresh_report_order(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; customer text; events jsonb; e jsonb; code text; kind text;
  stamp timestamptz; started timestamptz; completed timestamptz; last_stamp timestamptz; ending timestamptz;
  open_code text; open_at timestamptz; flow_code text; flow_at timestamptz;
  durations jsonb:='{}'; exits jsonb:='{}'; visited jsonb:='{}'; ms numeric; day date; dim text;
  payload jsonb; order_data jsonb; base jsonb; is_finished boolean; timing_code text;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id=p_id;
  DELETE FROM public.report_contributions WHERE order_id=p_id;
  DELETE FROM public.report_order_payloads WHERE order_id=p_id;
  -- Order yang dihapus tetap punya milestone proses selama riwayatnya ada.
  IF o.id IS NULL AND NOT EXISTS(SELECT 1 FROM public.process_history WHERE order_identity=p_id::text) THEN RETURN; END IF;
  SELECT name INTO customer FROM public.customers WHERE id=o.customer_id;
  order_data := jsonb_build_object('id',o.id,'spk_code',o.spk_code,'customer',jsonb_build_object('name',coalesce(customer,''),'phone',''),
    'production_type',o.production_type,'meter',coalesce(o.meter,0),'paper_width',o.paper_width,'customer_type',o.customer_type,
    'order_date',o.order_date,'due_at',o.due_at,'order_state',o.order_state,'photo_path',o.photo_path,
    'archive',CASE WHEN o.archived_at IS NULL THEN NULL ELSE jsonb_build_object('archivedAt',o.archived_at,
      'finalizedAt',o.archive_finalized_at,'deliveryMethod',o.delivery_method) END);
  -- Riwayat ringkas dibuka menjadi kejadian (tahap ditinggalkan + tahap tujuan).
  SELECT coalesce(jsonb_agg(t.data ORDER BY t.stamp,(t.kind='entered')::integer,t.id),'[]') INTO events FROM (
    SELECT h.id,h.occurred_at AS stamp,h.event_kind AS kind,
      jsonb_build_object('id',h.id,'code',s.code,'kind',h.event_kind,'at',h.occurred_at,'customer',h.customer_name,'spk',h.spk_code) AS data
    FROM public.process_history h JOIN public.production_steps s ON s.id=h.step_id WHERE h.order_identity=p_id::text
    UNION ALL
    SELECT h.next_event_id,h.occurred_at,'entered',
      jsonb_build_object('id',h.next_event_id,'code',s.code,'kind','entered','at',h.occurred_at,'customer',h.customer_name,'spk',h.spk_code)
    FROM public.process_history h JOIN public.production_steps s ON s.id=h.next_step_id WHERE h.order_identity=p_id::text
  ) t;
  -- Milestone selesai pertama per tahap (proses, output cetak, kertas).
  FOR e IN SELECT DISTINCT ON (value->>'code') value FROM jsonb_array_elements(events)
    WHERE value->>'kind'='completed' AND value->>'code' NOT IN ('DONE','ARCHIVE')
    ORDER BY value->>'code',(value->>'at')::timestamptz,value->>'id' LOOP
    code := e->>'code'; stamp := (e->>'at')::timestamptz; day := (stamp AT TIME ZONE 'Asia/Jakarta')::date;
    base := jsonb_build_object('id',e->>'id','orderId',p_id,'spkCode',e->>'spk','customerName',coalesce(e->>'customer',''),
      'kind','completed','orderExists',o.id IS NOT NULL,'occurredAt',stamp,'actorName',NULL);
    PERFORM public.printex_report_add(p_id,day,'process',code,0,0,jsonb_build_object('event',base));
    IF code='PRINTING' AND o.id IS NOT NULL THEN
      dim := CASE WHEN upper(trim(o.production_type))='DTF' THEN 'dtf' ELSE 'sublim' END;
      PERFORM public.printex_report_add(p_id,day,'output',dim,greatest(o.meter,0));
      dim := CASE WHEN upper(trim(o.production_type))='DTF' THEN '0.6'
        WHEN o.paper_width IN (1.2,1.6,1.8) THEN trim(trailing '0' FROM o.paper_width::text) ELSE 'unknown' END;
      dim := CASE WHEN dim IN ('1.2','1.6','1.8','0.6') THEN dim ELSE 'unknown' END;
      PERFORM public.printex_report_add(p_id,day,'paper',dim,greatest(o.meter,0));
    END IF;
  END LOOP;
  IF o.id IS NULL THEN RETURN; END IF;
  PERFORM public.printex_report_add(p_id,o.order_date,'intake','');
  IF o.order_state='completed' OR o.archive_finalized_at IS NOT NULL THEN
    PERFORM public.printex_report_add(p_id,o.order_date,'intake_completed','');
  END IF;
  IF o.archive_finalized_at IS NOT NULL THEN
    day := (o.archive_finalized_at AT TIME ZONE 'Asia/Jakarta')::date;
    PERFORM public.printex_report_add(p_id,day,'archive','',greatest(o.meter,0),0,jsonb_build_object('order',order_data));
    base := jsonb_build_object('id','archive-completed-'||p_id,'orderId',p_id,'spkCode',o.spk_code,'customerName',coalesce(customer,''),
      'kind','completed','orderExists',true,'occurredAt',o.archive_finalized_at,'actorName',NULL);
    PERFORM public.printex_report_add(p_id,day,'process','DONE',0,0,jsonb_build_object('event',base));
  END IF;
  SELECT min((value->>'at')::timestamptz) FILTER(WHERE value->>'kind'='entered' AND value->>'code' IN ('DESIGN','DESIGN_DONE','SPK')),
    min((value->>'at')::timestamptz) FILTER(WHERE value->>'kind'='entered' AND value->>'code'='DONE'),
    max((value->>'at')::timestamptz)
  INTO started,completed,last_stamp FROM jsonb_array_elements(events);
  is_finished := completed IS NOT NULL OR (SELECT s.code IN ('DONE','ARCHIVE') FROM public.production_steps s WHERE s.id=o.current_step_id);
  ending := coalesce(completed,last_stamp);
  FOR e IN SELECT value FROM jsonb_array_elements(events) LOOP
    code := e->>'code'; kind := e->>'kind'; stamp := (e->>'at')::timestamptz;
    -- Rata-rata alur menghitung semua kunjungan nyata; kembali ke tahap sebelumnya bukan penyelesaian.
    IF flow_code IS NOT NULL AND (kind='entered' OR flow_code=code) AND NOT(kind='entered' AND flow_code=code) THEN
      IF kind='completed' OR (kind='entered'
         AND (SELECT s.sequence FROM public.production_steps s WHERE s.code=e->>'code')>(SELECT s.sequence FROM public.production_steps s WHERE s.code=flow_code)) THEN
        day := (stamp AT TIME ZONE 'Asia/Jakarta')::date;
        INSERT INTO public.report_contributions(order_id,report_date,metric,dimension,milliseconds,data)
        VALUES(p_id,day,'flow',flow_code,greatest(extract(epoch FROM stamp-flow_at)*1000,0),jsonb_build_object('visits',1))
        ON CONFLICT(order_id,report_date,metric,dimension) DO UPDATE SET
          milliseconds=public.report_contributions.milliseconds+excluded.milliseconds,
          data=jsonb_build_object('visits',(public.report_contributions.data->>'visits')::integer+1);
      END IF;
      flow_code := NULL;
    END IF;
    IF kind='entered' AND flow_code IS DISTINCT FROM code THEN flow_code := code; flow_at := stamp; END IF;
    IF started IS NULL OR stamp<started OR stamp>ending THEN CONTINUE; END IF;
    IF (kind<>'entered' AND open_code=code) OR (kind='entered' AND open_code IS NOT NULL AND open_code IS DISTINCT FROM code) THEN
      ms := greatest(extract(epoch FROM least(stamp,ending)-open_at)*1000,0);
      durations := jsonb_set(durations,ARRAY[open_code],to_jsonb(coalesce((durations->>open_code)::numeric,0)+ms));
      exits := jsonb_set(exits,ARRAY[open_code],to_jsonb(least(stamp,ending))); open_code := NULL;
    END IF;
    IF kind='entered' AND code IN ('DESIGN','DESIGN_DONE','SPK','PRINTING','PRESS') AND open_code IS DISTINCT FROM code THEN
      open_code := code; open_at := stamp; visited := jsonb_set(visited,ARRAY[code],'true');
    END IF;
  END LOOP;
  IF open_code IS NOT NULL AND is_finished THEN
    durations := jsonb_set(durations,ARRAY[open_code],
      to_jsonb(coalesce((durations->>open_code)::numeric,0)+greatest(extract(epoch FROM ending-open_at)*1000,0)));
    IF completed IS NOT NULL THEN exits := jsonb_set(exits,ARRAY[open_code],to_jsonb(completed)); END IF;
  END IF;
  payload := jsonb_build_object('order',order_data,'productionMilliseconds',
    CASE WHEN started IS NOT NULL AND completed IS NOT NULL THEN greatest(extract(epoch FROM completed-started)*1000,0) END);
  IF started IS NOT NULL AND completed IS NOT NULL THEN
    day := (completed AT TIME ZONE 'Asia/Jakarta')::date;
    PERFORM public.printex_report_add(p_id,day,'production','',0,greatest(extract(epoch FROM completed-started)*1000,0),payload);
  END IF;
  -- Waktu per tahap dan produktivitas cetak/press (meter per jam per jenis kertas).
  FOREACH timing_code IN ARRAY ARRAY['DESIGN','DESIGN_DONE','SPK','PRINTING','PRESS'] LOOP
    IF visited ? timing_code AND exits ? timing_code AND NOT(coalesce(NOT is_finished AND open_code=timing_code,false)) THEN
      day := ((exits->>timing_code)::timestamptz AT TIME ZONE 'Asia/Jakarta')::date;
      ms := coalesce((durations->>timing_code)::numeric,0);
      PERFORM public.printex_report_add(p_id,day,'timing',timing_code,0,ms,payload);
      IF timing_code IN ('PRINTING','PRESS') THEN
        dim := CASE WHEN timing_code='PRESS' THEN 'press' WHEN upper(trim(o.production_type))='DTF' THEN 'dtf' ELSE 'sublim' END;
        PERFORM public.printex_report_add(p_id,day,'productivity',
          dim||':'||CASE WHEN upper(trim(o.production_type))='DTF' THEN 'dtf' ELSE coalesce((o.paper_width::float8)::text,'unknown') END,
          greatest(o.meter,0),ms);
      END IF;
    END IF;
  END LOOP;
END $$;

-- 7. Tahap baru, lalu pindahkan order dan riwayat dari Order Masuk ke Proses Desain.
DO $$
DECLARE design uuid; intake uuid; rounds integer := 0;
BEGIN
  INSERT INTO public.production_steps(code,name,sequence)
    SELECT 'SPK','Penerbitan SPK',max(sequence)+1 FROM public.production_steps HAVING count(*) FILTER (WHERE code='SPK')=0;
  SELECT id INTO intake FROM public.production_steps WHERE code='ORDER_IN';
  SELECT id INTO STRICT design FROM public.production_steps WHERE code='DESIGN';
  IF intake IS NOT NULL THEN
    -- Tanpa trigger riwayat: jam kejadian lama tetap, tidak ada aktivitas baru yang tercatat.
    PERFORM set_config('printex.importing','yes',true);
    UPDATE public.orders o SET design_status='process',
      design_status_at=(SELECT min(r.started_at) FROM public.print_runs r WHERE r.order_id=o.id AND r.ended_at IS NULL)
      WHERE o.current_step_id=design AND EXISTS(SELECT 1 FROM public.print_runs r WHERE r.order_id=o.id AND r.ended_at IS NULL);
    UPDATE public.orders o SET design_status_at=coalesce((SELECT max(h.occurred_at) FROM public.process_history h
        WHERE h.order_identity=o.id::text AND (h.next_step_id=o.current_step_id OR (h.step_id=o.current_step_id AND h.event_kind='entered'))),o.created_at)
      WHERE o.current_step_id IN (design,intake) AND o.design_status='incoming';
    UPDATE public.orders SET current_step_id=design,design_status='incoming' WHERE current_step_id=intake;
    -- Order Masuk menjadi bagian dari Proses Desain: order masuk Proses Desain sejak dibuat.
    -- Order lama yang melewati desain langsung tercatat di Menunggu Pembayaran.
    WITH first_move AS (
      SELECT DISTINCT ON (order_identity) id,order_identity,next_step_id FROM public.process_history
      WHERE step_id=intake AND event_kind='completed' AND next_step_id IS NOT NULL ORDER BY order_identity,occurred_at,id
    ), skipped AS (SELECT * FROM first_move WHERE next_step_id<>design), moved AS (
      UPDATE public.process_history h SET step_id=s.next_step_id FROM skipped s
      WHERE h.order_identity=s.order_identity AND h.step_id=intake AND h.event_kind='entered' RETURNING h.order_identity
    )
    DELETE FROM public.process_history h USING skipped s WHERE h.id=s.id AND EXISTS(SELECT 1 FROM moved m WHERE m.order_identity=s.order_identity);
    DELETE FROM public.process_history WHERE next_step_id=intake OR (step_id=intake AND event_kind<>'entered' AND (next_step_id IS NULL OR next_step_id=design));
    UPDATE public.process_history SET step_id=design WHERE step_id=intake;
    DELETE FROM public.production_steps WHERE id=intake;
    PERFORM set_config('printex.importing','',true);
  END IF;
  -- Nomor urut unik: geser dulu, lalu isi urutan baru.
  IF EXISTS(SELECT 1 FROM public.production_steps s JOIN (VALUES
      ('DESIGN','Proses Desain',1),('DESIGN_DONE','Menunggu Pembayaran',2),('SPK','Penerbitan SPK',3),('PRINTING','Proses Sublim',4),
      ('PRESS','Proses Press',5),('DONE','Order Selesai',6),('ARCHIVE','Order Diterima Customer',7)) v(code,name,sequence) USING(code)
      WHERE s.sequence<>v.sequence) THEN
    UPDATE public.production_steps SET sequence=sequence+100;
    UPDATE public.production_steps s SET sequence=v.sequence FROM (VALUES
      ('DESIGN',1),('DESIGN_DONE',2),('SPK',3),('PRINTING',4),('PRESS',5),('DONE',6),('ARCHIVE',7)) v(code,sequence) WHERE s.code=v.code;
  END IF;
  -- Hitung ulang laporan order yang riwayatnya berubah, tanpa menunggu penjadwal.
  WHILE rounds<40 AND EXISTS(SELECT 1 FROM public.report_refresh_queue) LOOP
    EXIT WHEN public.printex_refresh_report_queue(500)<1;
    rounds := rounds+1;
  END LOOP;
END $$;

-- 8. Status aplikasi: versi skema 12.
CREATE OR REPLACE FUNCTION public.printex_online_status() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.printex_staff() THEN RAISE EXCEPTION 'Akun belum aktif. Hubungi admin.' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('schema_version',12,'daily_summaries_enabled',true,'production_capacity_enabled',true,
    'realtime_tables',(SELECT jsonb_agg(tablename) FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public'));
END $$;

NOTIFY pgrst, 'reload schema';
