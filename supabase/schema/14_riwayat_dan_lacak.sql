-- Riwayat aktivitas order, nomor WhatsApp untuk pelanggan, dan pembatasan halaman /lacak.
-- Database yang sudah berjalan: jalankan seluruh isi file ini sekali di Supabase SQL Editor. Aman dijalankan ulang.

-- 1. Nomor WhatsApp untuk pelanggan di halaman /lacak. Terpisah dari nomor "Hubungi Kami" untuk pengguna internal.
ALTER TABLE public.customer_service_settings ADD COLUMN IF NOT EXISTS customer_whatsapp_number text NOT NULL DEFAULT '';
ALTER TABLE public.customer_service_settings DROP CONSTRAINT IF EXISTS customer_whatsapp_number_format;
ALTER TABLE public.customer_service_settings ADD CONSTRAINT customer_whatsapp_number_format
  CHECK (customer_whatsapp_number='' OR customer_whatsapp_number ~ '^[1-9][0-9]{7,14}$');
GRANT UPDATE (customer_whatsapp_number) ON public.customer_service_settings TO authenticated;

-- 2. /lacak memanggil printex_track_orders hanya lewat server (/api/lacak), yang membatasi jumlah pencarian per
--    alamat IP. Pengunjung tidak lagi dapat memanggil fungsi ini langsung untuk menebak nomor SPK beruntun.
REVOKE EXECUTE ON FUNCTION public.printex_track_orders(text) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    GRANT EXECUTE ON FUNCTION public.printex_track_orders(text) TO service_role;
  END IF;
END $$;

-- 3. Riwayat aktivitas: siapa membuat, mengubah, memindahkan, mengarsipkan, atau menghapus order, dan kapan.
--    Dicatat oleh trigger, jadi semua jalur perubahan (aplikasi, fungsi database) ikut tercatat. Tetap ada bila order dihapus.
CREATE TABLE IF NOT EXISTS public.order_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_identity text NOT NULL,
  spk_code text NOT NULL,
  action text NOT NULL CHECK (action IN ('create','edit','move','machine','photo','archive','finish','delete')),
  changes jsonb NOT NULL DEFAULT '{}',
  actor_id uuid,
  actor_name text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_activity_order ON public.order_activity(order_identity, occurred_at DESC);
ALTER TABLE public.order_activity ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS order_activity_read ON public.order_activity;
CREATE POLICY order_activity_read ON public.order_activity FOR SELECT TO authenticated USING (public.printex_admin());
REVOKE ALL ON public.order_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.order_activity TO authenticated;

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
REVOKE ALL ON FUNCTION public.printex_log_order_activity() FROM PUBLIC, anon, authenticated;

-- Nama customer disimpan di tabel customers, jadi perubahannya dicatat dari sana untuk order milik customer tersebut.
CREATE OR REPLACE FUNCTION public.printex_log_customer_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := auth.uid(); actor_label text;
BEGIN
  IF NEW.name IS NOT DISTINCT FROM OLD.name AND NEW.phone IS NOT DISTINCT FROM OLD.phone THEN RETURN NULL; END IF;
  SELECT p.full_name INTO actor_label FROM public.profiles p WHERE p.id=actor;
  INSERT INTO public.order_activity(order_identity, spk_code, action, changes, actor_id, actor_name)
  SELECT o.id::text, o.spk_code, 'edit',
    CASE WHEN NEW.name IS DISTINCT FROM OLD.name THEN jsonb_build_object('customer', jsonb_build_array(OLD.name, NEW.name)) ELSE '{}' END
    || CASE WHEN NEW.phone IS DISTINCT FROM OLD.phone THEN jsonb_build_object('phone', jsonb_build_array(OLD.phone IS NOT NULL AND OLD.phone<>'', NEW.phone IS NOT NULL AND NEW.phone<>'')) ELSE '{}' END,
    actor, coalesce(actor_label, CASE WHEN actor IS NULL THEN 'Sistem' END)
  FROM public.orders o WHERE o.customer_id=NEW.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.printex_log_customer_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_activity ON public.orders;
CREATE TRIGGER orders_activity AFTER INSERT OR UPDATE OR DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.printex_log_order_activity();
DROP TRIGGER IF EXISTS customers_activity ON public.customers;
CREATE TRIGGER customers_activity AFTER UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.printex_log_customer_activity();
