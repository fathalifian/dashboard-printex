-- Kode SPK otomatis berurutan (SPK-0000000001, SPK-0000000002, ...) dan judul file untuk pelacakan internal.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor, sesudah 17_hapus_owner_admin.sql.
-- Aman dijalankan ulang. Order dan kode SPK yang sudah ada tidak berubah; order baru melanjutkan dari nomor terbesar.

DO $$ BEGIN
  IF to_regprocedure('public.printex_account_admin()') IS NULL THEN
    RAISE EXCEPTION 'Jalankan supabase/schema/16_role_akun.sql lalu 17_hapus_owner_admin.sql terlebih dahulu.';
  END IF;
END $$;

-- 1. Judul file: hanya untuk internal, tidak tampil di halaman Lacak.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS file_title text;

-- 2. Urutan kode SPK. Hanya disetel saat pertama kali dijalankan (dulu mulai dari 1100), agar nomor order
--    yang sudah dihapus tidak dipakai lagi ketika file ini dijalankan ulang.
DO $$ BEGIN
  IF (SELECT seqstart FROM pg_catalog.pg_sequence WHERE seqrelid='public.printex_spk_seq'::regclass)<>1 THEN
    ALTER SEQUENCE public.printex_spk_seq START WITH 1;
    PERFORM setval('public.printex_spk_seq',
      (SELECT coalesce(max(substring(spk_code FROM '^SPK-([0-9]{1,10})$')::bigint),0)+1 FROM public.orders),false);
  END IF;
END $$;

-- 3. Simpan order: kode SPK dari urutan, judul file ikut disimpan.
CREATE OR REPLACE FUNCTION public.printex_mutate_order(p_action text, p_order_id uuid, p_expected_version bigint, p_data jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; customer_uuid uuid; stage_uuid uuid; actor_role text; source_code text; new_code text; title text;
BEGIN
  -- Profil dikunci sampai commit, termasuk terhadap perubahan peran bersamaan.
  SELECT p.role INTO actor_role FROM public.profiles p
    WHERE p.id=auth.uid() AND p.is_active AND p.role IN ('manager','customer_service','designer','operator') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun belum diberi akses oleh admin' USING ERRCODE='42501'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('create','edit','move','delete','archive','finish') THEN RAISE EXCEPTION 'Aksi tidak valid'; END IF;
  IF actor_role='operator' AND p_action<>'move' THEN
    RAISE EXCEPTION 'Operator tidak dapat menambah, mengedit, menghapus, atau mengarsipkan order' USING ERRCODE='42501';
  END IF;

  IF p_action IN ('create','edit') THEN
    IF p_data->>'productionType'='DTF' THEN p_data := jsonb_set(p_data,'{paperWidth}','"0.6"'::jsonb); END IF;
    -- Jenis aktif. Order yang sudah ada boleh disimpan ulang dengan jenisnya meskipun jenis itu sudah dinonaktifkan.
    IF p_data->>'productionType' IS NULL OR NOT (
         EXISTS(SELECT 1 FROM public.production_types t WHERE t.name=p_data->>'productionType' AND t.removed_at IS NULL)
         OR (p_action='edit' AND EXISTS(SELECT 1 FROM public.orders x WHERE x.id=p_order_id AND x.production_type=p_data->>'productionType'))) THEN
      RAISE EXCEPTION 'Jenis produksi tidak tersedia. Pilih jenis yang aktif di Pusat Admin → Pengaturan produk.';
    END IF;
    -- Jenis kain (opsional); order yang sudah ada boleh disimpan ulang dengan kainnya meskipun kain itu sudah dinonaktifkan.
    IF nullif(p_data->>'fabricType','') IS NOT NULL AND NOT (
         EXISTS(SELECT 1 FROM public.fabric_types f WHERE f.name=p_data->>'fabricType' AND f.removed_at IS NULL)
         OR (p_action='edit' AND EXISTS(SELECT 1 FROM public.orders x WHERE x.id=p_order_id AND x.fabric_type=p_data->>'fabricType'))) THEN
      RAISE EXCEPTION 'Jenis kain tidak tersedia. Pilih jenis kain yang aktif di Pusat Admin → Pengaturan produk.';
    END IF;
    IF p_data->>'productionType'<>'DTF' AND p_data->>'paperWidth' IS NOT NULL THEN
      IF p_data->>'paperWidth' !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'Lebar kertas tidak valid'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.paper_widths w WHERE w.meters=(p_data->>'paperWidth')::numeric AND w.removed_at IS NULL)
         AND NOT (p_action='edit' AND (p_data->>'paperWidth')::numeric<>0.6 AND EXISTS(SELECT 1 FROM public.orders x WHERE x.id=p_order_id AND x.paper_width=(p_data->>'paperWidth')::numeric)) THEN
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
    INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,paper_width,customer_type,order_date,due_at,notes,fabric_type,file_title)
    VALUES(p_order_id,new_code,customer_uuid,
      p_data->>'productionType',(p_data->>'meter')::numeric,(p_data->>'paperWidth')::numeric,p_data->>'customerType',
      (p_data->>'orderDate')::date,(p_data->>'dueDate')::date,coalesce(p_data->>'notes',''),nullif(p_data->>'fabricType',''),title);
    RETURN p_order_id;
  END IF;

  SELECT * INTO o FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order sudah dihapus atau tidak ditemukan'; END IF;
  IF actor_role='operator' THEN
    SELECT code INTO source_code FROM public.production_steps WHERE id=o.current_step_id;
    IF source_code IS NULL OR source_code NOT IN ('DESIGN_DONE','PRINTING','PRESS','DONE')
       OR coalesce(p_data->>'code','') NOT IN ('DESIGN_DONE','PRINTING','PRESS','DONE') THEN
      RAISE EXCEPTION 'Operator hanya dapat memindahkan order antara Menunggu Pembayaran, Sublim, Press, dan Order Selesai' USING ERRCODE='42501';
    END IF;
  END IF;
  IF p_action='finish' AND o.archive_finalized_at IS NOT NULL THEN RETURN o.id; END IF;
  IF o.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Order sudah diubah perangkat lain. Muat ulang dan coba lagi.' USING ERRCODE='40001';
  END IF;
  CASE p_action
  WHEN 'edit' THEN
    -- Kode SPK tidak dapat diubah.
    UPDATE public.customers SET name=trim(p_data->>'customerName'),
      phone=CASE WHEN p_data ? 'customerPhone' THEN nullif(trim(p_data->>'customerPhone'),'') ELSE phone END,
      updated_at=statement_timestamp() WHERE id=o.customer_id;
    -- Klien lama tanpa paperWidth mempertahankan lebar yang tersimpan.
    UPDATE public.orders SET production_type=p_data->>'productionType',meter=(p_data->>'meter')::numeric,
      paper_width=CASE WHEN p_data->>'productionType'='DTF' THEN 0.6
        WHEN p_data ? 'paperWidth' THEN (p_data->>'paperWidth')::numeric
        WHEN o.paper_width=0.6 THEN NULL ELSE o.paper_width END,
      customer_type=p_data->>'customerType',order_date=(p_data->>'orderDate')::date,due_at=(p_data->>'dueDate')::date,
      notes=coalesce(p_data->>'notes',''),fabric_type=CASE WHEN p_data ? 'fabricType' THEN nullif(p_data->>'fabricType','') ELSE o.fabric_type END,
      file_title=CASE WHEN p_data ? 'fileTitle' THEN title ELSE o.file_title END WHERE id=o.id;
  WHEN 'move' THEN
    IF p_data->>'code'='ARCHIVE' THEN RAISE EXCEPTION 'Konfirmasi penyerahan sebelum arsip'; END IF;
    SELECT id INTO STRICT stage_uuid FROM public.production_steps WHERE code=p_data->>'code';
    UPDATE public.orders SET current_step_id=stage_uuid WHERE id=o.id;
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

-- 4. Riwayat aktivitas mencatat perubahan judul file.
CREATE OR REPLACE FUNCTION public.printex_log_order_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  actor_label text;
  o public.orders;
  kind text;
  diff jsonb := '{}';
BEGIN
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
      WHEN diff ? 'stage' THEN 'move'
      WHEN diff - 'photo' = '{}' THEN 'photo'
      WHEN diff - 'machine' = '{}' THEN 'machine'
      ELSE 'edit' END;
  END IF;
  INSERT INTO public.order_activity(order_identity, spk_code, action, changes, actor_id, actor_name)
  VALUES (o.id::text, o.spk_code, kind, diff, actor, coalesce(actor_label, CASE WHEN actor IS NULL THEN 'Sistem' END));
  RETURN NULL;
END $$;

-- 5. Laporan Arsip dapat dicari dengan judul file.
CREATE OR REPLACE FUNCTION public.printex_report_details(p_start date, p_end date, p_metric text, p_dimension text DEFAULT '',
  p_offset integer DEFAULT 0, p_limit integer DEFAULT 50, p_search text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; total bigint;
BEGIN
  IF NOT public.printex_staff() THEN RAISE EXCEPTION 'Akun belum aktif' USING ERRCODE='42501'; END IF;
  -- Operator hanya membuka Laporan Arsip; semua role lain lolos printex_admin().
  IF p_metric IS DISTINCT FROM 'archive' AND NOT public.printex_admin() THEN RAISE EXCEPTION 'Role Anda hanya dapat membuka laporan arsip' USING ERRCODE='42501'; END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end<p_start OR p_end-p_start>365 OR p_metric IS NULL
     OR p_metric NOT IN ('archive','process','timing','production') OR p_offset IS NULL OR p_offset<0 THEN
    RAISE EXCEPTION 'Filter laporan tidak valid';
  END IF;
  SELECT count(*) INTO total FROM public.printex_report_expanded r LEFT JOIN public.orders x ON x.id=r.order_id
  WHERE r.report_date BETWEEN p_start AND p_end AND r.metric=p_metric AND r.dimension=p_dimension
    AND (p_search='' OR position(lower(p_search) IN lower(coalesce(x.file_title,'')||' '||coalesce(r.data->'order'->>'spk_code',r.data->'event'->>'spkCode','')
      ||' '||coalesce(r.data->'order'->'customer'->>'name',r.data->'event'->>'customerName','')))>0);
  SELECT coalesce(jsonb_agg(t.data),'[]') INTO result FROM (
    SELECT CASE WHEN r.data ? 'order' THEN jsonb_set(r.data,'{order,file_title}',coalesce(to_jsonb(x.file_title),'null')) ELSE r.data END
      ||jsonb_build_object('milliseconds',r.milliseconds,'day',r.report_date) AS data FROM public.printex_report_expanded r LEFT JOIN public.orders x ON x.id=r.order_id
    WHERE r.report_date BETWEEN p_start AND p_end AND r.metric=p_metric AND r.dimension=p_dimension
      AND (p_search='' OR position(lower(p_search) IN lower(coalesce(x.file_title,'')||' '||coalesce(r.data->'order'->>'spk_code',r.data->'event'->>'spkCode','')
        ||' '||coalesce(r.data->'order'->'customer'->>'name',r.data->'event'->>'customerName','')))>0)
    ORDER BY r.report_date DESC,r.order_id LIMIT least(greatest(p_limit,1),200) OFFSET p_offset) t;
  RETURN jsonb_build_object('items',result,'total',total);
END $$;

NOTIFY pgrst, 'reload schema';
