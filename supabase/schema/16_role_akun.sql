-- Role akun: Owner, Manager Branch, Admin, Customer Service, Designer, dan Operator.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor. Aman dijalankan ulang.
-- Akun yang sudah ada tidak berubah: Owner tetap Owner, Admin tetap Admin, Operator tetap Operator.
--
--   owner             semua fitur; satu-satunya yang dapat mengubah akun Owner
--   manager           semua fitur, termasuk mesin, waktu kerja, dan akun pengguna
--   admin             semua fitur, kecuali akun pengguna (role lama, haknya tetap)
--   customer_service  semua fitur, kecuali mesin, waktu kerja, dan akun pengguna
--   designer          sama dengan customer_service
--   operator          board produksi (tahap produksi), laporan arsip, akun sendiri, dan melihat nomor WhatsApp CS

-- 1. Role yang diizinkan.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('owner','manager','admin','customer_service','designer','operator'));

-- 2. Pemeriksa hak akses yang dipakai RLS dan RPC.
-- Karyawan aktif, semua role.
CREATE OR REPLACE FUNCTION public.printex_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active
    AND role IN ('owner','manager','admin','customer_service','designer','operator'));
$$;
-- Pengelola order, foto, pengaturan produk, dan link stok: semua role selain Operator.
CREATE OR REPLACE FUNCTION public.printex_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active
    AND role IN ('owner','manager','admin','customer_service','designer'));
$$;
-- Pengelola mesin dan waktu kerja.
CREATE OR REPLACE FUNCTION public.printex_production_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active
    AND role IN ('owner','manager','admin'));
$$;
-- Pengelola akun pengguna.
CREATE OR REPLACE FUNCTION public.printex_account_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active
    AND role IN ('owner','manager'));
$$;

-- 3. Aturan baris (RLS).
-- Profil orang lain tidak terbaca oleh Customer Service, Designer, dan Operator.
DROP POLICY IF EXISTS profiles_read ON public.profiles;
CREATE POLICY profiles_read ON public.profiles FOR SELECT TO authenticated
  USING (id=auth.uid() OR public.printex_production_admin());
DROP POLICY IF EXISTS production_machines_insert ON public.production_machines;
CREATE POLICY production_machines_insert ON public.production_machines FOR INSERT TO authenticated
  WITH CHECK (public.printex_production_admin());
DROP POLICY IF EXISTS production_machines_update ON public.production_machines;
CREATE POLICY production_machines_update ON public.production_machines FOR UPDATE TO authenticated
  USING (public.printex_production_admin()) WITH CHECK (public.printex_production_admin());
DROP POLICY IF EXISTS production_settings_write ON public.production_settings;
CREATE POLICY production_settings_write ON public.production_settings FOR UPDATE TO authenticated
  USING (public.printex_production_admin()) WITH CHECK (public.printex_production_admin());
-- Nomor WhatsApp CS: semua role dapat melihat, Operator tidak dapat mengubah.
DROP POLICY IF EXISTS customer_service_update ON public.customer_service_settings;
CREATE POLICY customer_service_update ON public.customer_service_settings FOR UPDATE TO authenticated
  USING (public.printex_admin()) WITH CHECK (public.printex_admin());

-- 4. Akun pengguna: dikelola Owner dan Manager Branch.
CREATE OR REPLACE FUNCTION public.printex_list_users()
RETURNS TABLE(id uuid, email text, full_name text, role text, is_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.printex_account_admin() THEN
    RAISE EXCEPTION 'Hanya Owner dan Manager Branch yang dapat mengelola akun' USING ERRCODE='42501';
  END IF;
  -- Akun yang penghapusannya belum selesai tetap tampil agar bisa dicoba hapus lagi.
  RETURN QUERY SELECT p.id,u.email::text,p.full_name,p.role,p.is_active
    FROM public.profiles p JOIN auth.users u ON u.id=p.id
    WHERE u.deleted_at IS NULL OR p.deletion_requested_at IS NOT NULL
    ORDER BY p.created_at,p.id;
END $$;

-- Ubah nama/role/status, atau tandai untuk dihapus (login dihapus server lewat Auth Admin API).
CREATE OR REPLACE FUNCTION public.printex_manage_user(p_id uuid, p_name text, p_role text, p_active boolean, p_delete boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target public.profiles; actor_role text;
BEGIN
  -- Serialisasi agar dua perubahan bersamaan tidak menghapus Owner terakhir.
  PERFORM pg_advisory_xact_lock(hashtextextended('printex-user-management',0));
  SELECT role INTO actor_role FROM public.profiles WHERE id=auth.uid() AND is_active AND role IN ('owner','manager');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hanya Owner dan Manager Branch yang dapat mengelola akun' USING ERRCODE='42501';
  END IF;
  SELECT * INTO target FROM public.profiles WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun tidak ditemukan'; END IF;
  -- Akun Owner hanya diubah oleh Owner, agar Manager Branch tidak dapat mengunci pemilik atau menaikkan role sendiri.
  IF actor_role<>'owner' AND (target.role='owner' OR p_role='owner') THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah akun Owner atau memberi role Owner' USING ERRCODE='42501';
  END IF;
  IF p_id=auth.uid() AND (p_delete OR p_active IS DISTINCT FROM true OR p_role IS DISTINCT FROM target.role) THEN
    RAISE EXCEPTION 'Tidak dapat menghapus, menonaktifkan, atau menurunkan role akun sendiri';
  END IF;
  IF target.role='owner' AND target.is_active AND (p_delete OR p_active IS DISTINCT FROM true OR p_role IS DISTINCT FROM 'owner')
    AND NOT EXISTS(SELECT 1 FROM public.profiles WHERE role='owner' AND is_active AND id<>p_id) THEN
    RAISE EXCEPTION 'Minimal satu Owner aktif harus tersedia';
  END IF;
  IF p_delete THEN
    UPDATE public.profiles SET is_active=false,deletion_requested_at=now(),updated_at=now() WHERE id=p_id;
    RETURN;
  END IF;
  IF target.deletion_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'Penghapusan akun sedang diproses. Selesaikan penghapusan terlebih dahulu';
  END IF;
  IF nullif(trim(p_name),'') IS NULL OR length(p_name)>100 OR p_role IS NULL
     OR p_role NOT IN ('owner','manager','admin','customer_service','designer','operator') OR p_active IS NULL THEN
    RAISE EXCEPTION 'Nama, role, atau status akun tidak valid';
  END IF;
  IF EXISTS(SELECT 1 FROM auth.users WHERE id=p_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'Akun sudah dihapus'; END IF;
  UPDATE public.profiles SET full_name=trim(p_name),role=p_role,is_active=p_active,updated_at=now() WHERE id=p_id;
END $$;

-- 5. Jam operator per hari termasuk waktu kerja.
CREATE OR REPLACE FUNCTION public.printex_set_operator_shift(p_date date, p_stage text, p_people integer, p_hours numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.printex_production_admin() THEN RAISE EXCEPTION 'Hanya Owner, Manager Branch, dan Admin yang dapat mengisi jam operator' USING ERRCODE='42501'; END IF;
  IF p_date IS NULL OR p_date>(now() AT TIME ZONE 'Asia/Jakarta')::date THEN RAISE EXCEPTION 'Tanggal tidak valid'; END IF;
  IF p_people IS NULL THEN
    DELETE FROM public.operator_shifts WHERE work_date=p_date AND stage=p_stage;
    RETURN;
  END IF;
  INSERT INTO public.operator_shifts(work_date,stage,people,hours) VALUES(p_date,p_stage,p_people,p_hours)
  ON CONFLICT(work_date,stage) DO UPDATE SET people=excluded.people,hours=excluded.hours,updated_at=now();
END $$;

-- 6. Order dan foto: sama dengan 13_jenis_kain.sql dan 05_foto_order.sql, dengan daftar role baru.
CREATE OR REPLACE FUNCTION public.printex_mutate_order(p_action text, p_order_id uuid, p_expected_version bigint, p_data jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; customer_uuid uuid; stage_uuid uuid; actor_role text; source_code text;
BEGIN
  -- Profil dikunci sampai commit, termasuk terhadap perubahan peran bersamaan.
  SELECT p.role INTO actor_role FROM public.profiles p
    WHERE p.id=auth.uid() AND p.is_active AND p.role IN ('owner','manager','admin','customer_service','designer','operator') FOR SHARE;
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
  END IF;

  IF p_action='create' THEN
    IF p_data ? 'spkCode' AND nullif(trim(p_data->>'spkCode'),'') IS NULL THEN RAISE EXCEPTION 'Kode SPK wajib diisi'; END IF;
    -- UUID dari klien membuat pengiriman ulang setelah respons hilang tetap aman.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id::text,0));
    IF EXISTS(SELECT 1 FROM public.orders WHERE id=p_order_id) THEN RETURN p_order_id; END IF;
    INSERT INTO public.customers(name,phone)
      VALUES(trim(p_data->>'customerName'),nullif(trim(p_data->>'customerPhone'),'')) RETURNING id INTO customer_uuid;
    INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,paper_width,customer_type,order_date,due_at,notes,fabric_type)
    VALUES(p_order_id,coalesce(nullif(trim(p_data->>'spkCode'),''),'SPK-'||nextval('public.printex_spk_seq')),customer_uuid,
      p_data->>'productionType',(p_data->>'meter')::numeric,(p_data->>'paperWidth')::numeric,p_data->>'customerType',
      (p_data->>'orderDate')::date,(p_data->>'dueDate')::date,coalesce(p_data->>'notes',''),nullif(p_data->>'fabricType',''));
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
    IF nullif(trim(p_data->>'spkCode'),'') IS NULL THEN RAISE EXCEPTION 'Kode SPK wajib diisi'; END IF;
    UPDATE public.customers SET name=trim(p_data->>'customerName'),
      phone=CASE WHEN p_data ? 'customerPhone' THEN nullif(trim(p_data->>'customerPhone'),'') ELSE phone END,
      updated_at=statement_timestamp() WHERE id=o.customer_id;
    -- Klien lama tanpa paperWidth mempertahankan lebar yang tersimpan.
    UPDATE public.orders SET spk_code=trim(p_data->>'spkCode'),production_type=p_data->>'productionType',meter=(p_data->>'meter')::numeric,
      paper_width=CASE WHEN p_data->>'productionType'='DTF' THEN 0.6
        WHEN p_data ? 'paperWidth' THEN (p_data->>'paperWidth')::numeric
        WHEN o.paper_width=0.6 THEN NULL ELSE o.paper_width END,
      customer_type=p_data->>'customerType',order_date=(p_data->>'orderDate')::date,due_at=(p_data->>'dueDate')::date,
      notes=coalesce(p_data->>'notes',''),fabric_type=CASE WHEN p_data ? 'fabricType' THEN nullif(p_data->>'fabricType','') ELSE o.fabric_type END WHERE id=o.id;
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

CREATE OR REPLACE FUNCTION public.printex_set_order_photo(p_order_id uuid, p_expected_version bigint, p_path text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=auth.uid() AND is_active AND role IN ('owner','manager','admin','customer_service','designer') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Role Anda tidak dapat mengubah foto order' USING ERRCODE='42501'; END IF;
  IF p_path IS NOT NULL THEN
    -- Kunci yang sama dipakai pembersihan: foto yang sudah diklaim tidak bisa ditautkan lagi.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_path,16));
    IF EXISTS(SELECT 1 FROM public.order_photo_cleanup WHERE path=p_path AND claimed) THEN
      RAISE EXCEPTION 'Foto sudah dijadwalkan untuk dibersihkan. Unggah ulang foto.';
    END IF;
  END IF;
  SELECT * INTO o FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order tidak ditemukan'; END IF;
  IF o.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Foto order arsip tidak dapat diubah'; END IF;
  IF o.photo_path IS NOT DISTINCT FROM p_path THEN RETURN; END IF;
  IF o.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Order sudah diubah perangkat lain. Muat ulang dan coba lagi.' USING ERRCODE='40001';
  END IF;
  IF p_path IS NOT NULL THEN
    IF p_path !~ ('^'||p_order_id::text||'/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN RAISE EXCEPTION 'Lokasi foto tidak valid'; END IF;
    PERFORM 1 FROM storage.objects WHERE bucket_id='order-photos' AND name=p_path FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Foto belum diunggah'; END IF;
  END IF;
  UPDATE public.orders SET photo_path=p_path WHERE id=p_order_id;
  DELETE FROM public.order_photo_cleanup WHERE path=p_path AND NOT claimed;
END $$;

-- 7. Pengaturan produk: sama dengan 13_jenis_kain.sql, hanya pesan penolakannya berubah.
CREATE OR REPLACE FUNCTION public.printex_manage_product_setting(p_action text, p_id uuid, p_value text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE type_name text; old_width numeric; new_width numeric; clean text;
BEGIN
  IF NOT public.printex_admin() THEN RAISE EXCEPTION 'Role Anda tidak dapat mengubah pengaturan produk' USING ERRCODE='42501'; END IF;
  CASE p_action
  WHEN 'add_type','rename_type' THEN
    clean := regexp_replace(btrim(coalesce(p_value,'')),'\s+',' ','g');
    IF length(clean) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Nama jenis wajib diisi, maksimal 40 karakter'; END IF;
    IF p_action='rename_type' THEN
      SELECT name INTO type_name FROM public.production_types WHERE id=p_id AND removed_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jenis produksi tidak ditemukan. Muat ulang halaman.'; END IF;
      IF upper(type_name)='DTF' THEN RAISE EXCEPTION 'Jenis DTF dipakai alur produksi dan tidak dapat diganti namanya.'; END IF;
    END IF;
    IF EXISTS(SELECT 1 FROM public.production_types WHERE lower(name)=lower(clean) AND removed_at IS NULL AND id IS DISTINCT FROM p_id) THEN
      RAISE EXCEPTION 'Jenis "%" sudah ada.', clean;
    END IF;
    IF p_action='add_type' THEN
      INSERT INTO public.production_types(name) VALUES(clean);
    ELSE
      UPDATE public.production_types SET name=clean WHERE id=p_id;
      -- Order menyimpan nama jenisnya; order yang sudah ada ikut berganti nama.
      UPDATE public.orders SET production_type=clean,version=version+1,updated_at=now() WHERE production_type=type_name;
    END IF;
  WHEN 'add_fabric','rename_fabric' THEN
    clean := regexp_replace(btrim(coalesce(p_value,'')),'\s+',' ','g');
    IF length(clean) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Nama jenis kain wajib diisi, maksimal 40 karakter'; END IF;
    IF p_action='rename_fabric' THEN
      SELECT name INTO type_name FROM public.fabric_types WHERE id=p_id AND removed_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jenis kain tidak ditemukan. Muat ulang halaman.'; END IF;
    END IF;
    IF EXISTS(SELECT 1 FROM public.fabric_types WHERE lower(name)=lower(clean) AND removed_at IS NULL AND id IS DISTINCT FROM p_id) THEN
      RAISE EXCEPTION 'Jenis kain "%" sudah ada.', clean;
    END IF;
    IF p_action='add_fabric' THEN
      INSERT INTO public.fabric_types(name) VALUES(clean);
    ELSE
      UPDATE public.fabric_types SET name=clean WHERE id=p_id;
      UPDATE public.orders SET fabric_type=clean,version=version+1,updated_at=now() WHERE fabric_type=type_name;
    END IF;
  WHEN 'remove_fabric' THEN
    UPDATE public.fabric_types SET removed_at=now() WHERE id=p_id AND removed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Jenis kain tidak ditemukan. Muat ulang halaman.'; END IF;
  WHEN 'remove_type' THEN
    SELECT name INTO type_name FROM public.production_types WHERE id=p_id AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Jenis produksi tidak ditemukan. Muat ulang halaman.'; END IF;
    IF upper(type_name)='DTF' THEN RAISE EXCEPTION 'Jenis DTF dipakai alur produksi dan tidak dapat dihapus.'; END IF;
    UPDATE public.production_types SET removed_at=now() WHERE id=p_id;
  WHEN 'add_paper' THEN
    new_width := public.printex_parse_paper_width(p_value);
    IF EXISTS(SELECT 1 FROM public.paper_widths WHERE meters=new_width AND removed_at IS NULL) THEN RAISE EXCEPTION 'Lebar kertas % meter sudah ada.', new_width; END IF;
    INSERT INTO public.paper_widths(meters) VALUES(new_width);
  WHEN 'change_paper' THEN
    SELECT meters INTO old_width FROM public.paper_widths WHERE id=p_id AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lebar kertas tidak ditemukan. Muat ulang halaman.'; END IF;
    new_width := public.printex_parse_paper_width(p_value);
    IF new_width = old_width THEN RETURN; END IF;
    -- Riwayat laporan menyimpan lebar per order; lebar yang sudah dipakai tidak diubah angkanya.
    IF EXISTS(SELECT 1 FROM public.orders WHERE paper_width=old_width AND production_type<>'DTF') THEN
      RAISE EXCEPTION 'Lebar % meter sudah dipakai order. Tambahkan lebar baru, lalu hapus yang lama.', old_width;
    END IF;
    IF EXISTS(SELECT 1 FROM public.paper_widths WHERE meters=new_width AND removed_at IS NULL) THEN RAISE EXCEPTION 'Lebar kertas % meter sudah ada.', new_width; END IF;
    UPDATE public.paper_widths SET meters=new_width WHERE id=p_id;
  WHEN 'remove_paper' THEN
    UPDATE public.paper_widths SET removed_at=now() WHERE id=p_id AND removed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lebar kertas tidak ditemukan. Muat ulang halaman.'; END IF;
  ELSE RAISE EXCEPTION 'Aksi tidak valid';
  END CASE;
END $$;

-- 8. Rincian laporan: Operator hanya dapat membuka arsip.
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
  SELECT count(*) INTO total FROM public.printex_report_expanded
  WHERE report_date BETWEEN p_start AND p_end AND metric=p_metric AND dimension=p_dimension
    AND (p_search='' OR position(lower(p_search) IN lower(coalesce(data->'order'->>'spk_code',data->'event'->>'spkCode','')
      ||' '||coalesce(data->'order'->'customer'->>'name',data->'event'->>'customerName','')))>0);
  SELECT coalesce(jsonb_agg(t.data),'[]') INTO result FROM (
    SELECT data||jsonb_build_object('milliseconds',milliseconds,'day',report_date) AS data FROM public.printex_report_expanded
    WHERE report_date BETWEEN p_start AND p_end AND metric=p_metric AND dimension=p_dimension
      AND (p_search='' OR position(lower(p_search) IN lower(coalesce(data->'order'->>'spk_code',data->'event'->>'spkCode','')
        ||' '||coalesce(data->'order'->'customer'->>'name',data->'event'->>'customerName','')))>0)
    ORDER BY report_date DESC,order_id LIMIT least(greatest(p_limit,1),200) OFFSET p_offset) t;
  RETURN jsonb_build_object('items',result,'total',total);
END $$;

-- 9. Hak memanggil fungsi. CREATE OR REPLACE mempertahankan hak fungsi lama; dua fungsi baru diatur di sini.
REVOKE ALL ON FUNCTION public.printex_production_admin(), public.printex_account_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printex_production_admin(), public.printex_account_admin() TO authenticated;

NOTIFY pgrst, 'reload schema';
