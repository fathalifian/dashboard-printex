-- Menghapus tipe customer (Prioritas dan Biasa) dari order, laporan, dan riwayat aktivitas.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor, sesudah 19_alur_pra_produksi.sql.
-- Aman dijalankan ulang. Order, customer, foto, dan laporan tetap; hanya tanda Prioritas/Biasa yang hilang permanen.

DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.production_steps WHERE code='SPK') THEN
    RAISE EXCEPTION 'Jalankan supabase/schema/19_alur_pra_produksi.sql terlebih dahulu.';
  END IF;
END $$;

-- 1. Riwayat aktivitas, simpan order, dan laporan tanpa tipe customer.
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

-- Kiriman customerType dari halaman yang belum dimuat ulang diabaikan.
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
    INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,paper_width,order_date,due_at,notes,fabric_type,file_title)
    VALUES(p_order_id,new_code,customer_uuid,
      p_data->>'productionType',(p_data->>'meter')::numeric,(p_data->>'paperWidth')::numeric,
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
      order_date=(p_data->>'orderDate')::date,due_at=(p_data->>'dueDate')::date,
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
    'production_type',o.production_type,'meter',coalesce(o.meter,0),'paper_width',o.paper_width,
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

-- 2. Hapus data yang tersimpan.
ALTER TABLE public.orders DROP COLUMN IF EXISTS customer_type;
UPDATE public.report_order_payloads SET data=data-'customer_type' WHERE data ? 'customer_type';
DELETE FROM public.order_activity WHERE action='edit' AND changes ? 'customer_type' AND changes-'customer_type'='{}';
UPDATE public.order_activity SET changes=changes-'customer_type' WHERE changes ? 'customer_type';
