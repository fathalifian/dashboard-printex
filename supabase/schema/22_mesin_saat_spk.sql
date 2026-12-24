-- Mesin print dipilih saat SPK diterbitkan (atau saat Tambah Order), bukan lagi saat order digeser ke Proses Sublim.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor, sesudah 21_tombol_mulai.sql.
-- Aman dijalankan ulang. Tidak ada order, riwayat, atau catatan waktu yang diubah atau dihapus.

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='customer_type') THEN
    RAISE EXCEPTION 'Jalankan supabase/schema/20_hapus_tipe_customer.sql terlebih dahulu.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.printex_mutate_order(p_action text, p_order_id uuid, p_expected_version bigint, p_data jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders; customer_uuid uuid; stage_uuid uuid; actor_role text; source_code text; new_code text; title text;
  is_design boolean := false; machine_uuid uuid; machine_kind text;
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
       OR nullif(p_data->>'orderDate','') IS NULL OR nullif(p_data->>'dueDate','') IS NULL THEN
      RAISE EXCEPTION 'Data order tidak lengkap atau tidak valid';
    END IF;
    title := nullif(trim(p_data->>'fileTitle'),'');
    IF length(title)>200 THEN RAISE EXCEPTION 'Judul file maksimal 200 karakter'; END IF;
    -- Mesin print. Halaman yang belum dimuat ulang tidak mengirimnya; mesinnya lalu dipilih saat order masuk Proses Sublim.
    machine_uuid := nullif(p_data->>'printMachineId','')::uuid;
    IF machine_uuid IS NOT NULL THEN
      SELECT m.kind INTO machine_kind FROM public.production_machines m WHERE m.id=machine_uuid AND m.removed_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'Mesin tidak tersedia. Pilih mesin lain.'; END IF;
      IF machine_kind<>(CASE WHEN upper(btrim(p_data->>'productionType'))='DTF' THEN 'dtf' ELSE 'fedar' END) THEN
        RAISE EXCEPTION 'Order DTF hanya dapat dicetak di mesin DTF; bahan lain di mesin Fedar';
      END IF;
    END IF;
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
    INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,paper_width,order_date,due_at,notes,fabric_type,file_title,print_machine_id)
    VALUES(p_order_id,new_code,customer_uuid,
      p_data->>'productionType',(p_data->>'meter')::numeric,(p_data->>'paperWidth')::numeric,
      (p_data->>'orderDate')::date,(p_data->>'dueDate')::date,coalesce(p_data->>'notes',''),nullif(p_data->>'fabricType',''),title,machine_uuid);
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
      order_date=(p_data->>'orderDate')::date,due_at=(p_data->>'dueDate')::date,
      notes=coalesce(p_data->>'notes',''),fabric_type=CASE WHEN p_data ? 'fabricType' THEN nullif(p_data->>'fabricType','') ELSE o.fabric_type END,
      file_title=CASE WHEN p_data ? 'fileTitle' THEN title ELSE o.file_title END,
      -- Sejak Proses Sublim mesin diganti lewat printex_set_print_machine, yang juga memindahkan catatan waktunya.
      print_machine_id=CASE WHEN source_code NOT IN ('DESIGN','DESIGN_DONE','SPK') THEN o.print_machine_id
        WHEN p_data ? 'printMachineId' THEN machine_uuid
        WHEN (upper(btrim(o.production_type))='DTF')<>(upper(btrim(p_data->>'productionType'))='DTF') THEN NULL
        ELSE o.print_machine_id END,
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

NOTIFY pgrst, 'reload schema';
