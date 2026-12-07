-- Jenis kain pada order: daftar kain (Pusat Admin → Pengaturan produk) dan fungsi pengatur order serta pengaturan.
-- Idempotent: aman dijalankan pada database yang sudah memakai 12_pengaturan_produk.sql.
-- Menaikkan versi skema ke 11.

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS fabric_type text;

CREATE TABLE IF NOT EXISTS public.fabric_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40 AND name=btrim(name)),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS fabric_types_active_name ON public.fabric_types(lower(name)) WHERE removed_at IS NULL;
INSERT INTO public.fabric_types(name)
  SELECT v FROM (VALUES ('Nike Deluxe'),('Nike Premium'),('Milano Deluxe'),('Milanopremium'),('Embos Topo'),('Jacquard Hexa'),('Adidas Deluxe')) AS s(v)
  WHERE NOT EXISTS (SELECT 1 FROM public.fabric_types);
ALTER TABLE public.fabric_types ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fabric_types_read ON public.fabric_types;
CREATE POLICY fabric_types_read ON public.fabric_types FOR SELECT TO authenticated USING (public.printex_staff());
REVOKE ALL ON public.fabric_types FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.fabric_types TO authenticated;

-- Salinan printex_mutate_order dari 12 dengan jenis kain. Dipindah ke sini agar database yang sudah berjalan ikut diperbarui.
-- Salinan printex_mutate_order dari 03_order.sql dengan validasi jenis dan kertas dari tabel.
-- Jaga agar kedua salinan tetap sama.
CREATE OR REPLACE FUNCTION public.printex_mutate_order(p_action text, p_order_id uuid, p_expected_version bigint, p_data jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; customer_uuid uuid; stage_uuid uuid; actor_role text; source_code text;
BEGIN
  -- Profil dikunci sampai commit, termasuk terhadap perubahan peran bersamaan.
  SELECT p.role INTO actor_role FROM public.profiles p
    WHERE p.id=auth.uid() AND p.is_active AND p.role IN ('owner','admin','operator') FOR SHARE;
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


-- Tambah, ganti nama, nonaktifkan jenis produksi, kertas, dan kain. Hanya Owner/Admin.
-- Tambah, ganti nama, nonaktifkan jenis, dan kelola lebar kertas. Hanya Owner/Admin.
-- p_action: add_type, rename_type, remove_type (p_id diabaikan), add_paper, change_paper, remove_paper.
CREATE OR REPLACE FUNCTION public.printex_manage_product_setting(p_action text, p_id uuid, p_value text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE type_name text; old_width numeric; new_width numeric; clean text;
BEGIN
  IF NOT public.printex_admin() THEN RAISE EXCEPTION 'Hanya Admin dan Owner yang dapat mengubah pengaturan produk' USING ERRCODE='42501'; END IF;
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


-- Status aplikasi: versi skema 11.
-- Status aplikasi: versi skema naik ke 11 karena ada jenis kain.
CREATE OR REPLACE FUNCTION public.printex_online_status() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.printex_staff() THEN RAISE EXCEPTION 'Akun belum aktif. Hubungi admin.' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('schema_version',11,'daily_summaries_enabled',true,'production_capacity_enabled',true,
    'realtime_tables',(SELECT jsonb_agg(tablename) FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public'));
END $$;


REVOKE ALL ON FUNCTION public.printex_online_status(), public.printex_mutate_order(text,uuid,bigint,jsonb), public.printex_manage_product_setting(text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printex_online_status(), public.printex_mutate_order(text,uuid,bigint,jsonb), public.printex_manage_product_setting(text,uuid,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
