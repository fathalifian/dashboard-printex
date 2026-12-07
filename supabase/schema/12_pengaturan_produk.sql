-- Pengaturan produk: jenis pesanan (Sublim, DTF, dan jenis tambahan) serta lebar kertas (meter).
-- Penghapusan bersifat lunak (removed_at) agar order lama tetap menunjuk jenis dan kertasnya.
-- Order menyimpan nama jenis dan lebar kertas sebagai nilai biasa, jadi perubahan nama jenis
-- diterapkan ke order yang sudah ada, sedangkan lebar kertas yang sudah dipakai order tidak bisa diubah angkanya.
-- Idempotent: file ini juga dijalankan sebagai migrasi pada database yang sudah berjalan.
-- Fungsi pengatur jenis, kertas, dan kain (printex_mutate_order, printex_manage_product_setting) ada di 13_jenis_kain.sql.

-- ===== Jenis pesanan =====
-- DTF dipakai alur sendiri (mesin DTF, kertas 0,6 m, tidak melalui Press) sehingga namanya dikunci.
CREATE TABLE IF NOT EXISTS public.production_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40 AND name=btrim(name)),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS production_types_active_name ON public.production_types(lower(name)) WHERE removed_at IS NULL;
INSERT INTO public.production_types(name)
  SELECT v FROM (VALUES ('Sublim'),('DTF'),('Umbul-umbul'),('Batik'),('Jersey')) AS s(v)
  WHERE NOT EXISTS (SELECT 1 FROM public.production_types);

-- ===== Lebar kertas (meter) =====
-- 0,6 m khusus DTF dan tidak dapat ditambahkan sebagai lebar biasa.
CREATE TABLE IF NOT EXISTS public.paper_widths (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meters numeric(4,2) NOT NULL CHECK (meters BETWEEN 0.1 AND 10 AND meters<>0.6),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS paper_widths_active_meters ON public.paper_widths(meters) WHERE removed_at IS NULL;
INSERT INTO public.paper_widths(meters)
  SELECT v FROM (VALUES (1.2::numeric),(1.6),(1.8)) AS s(v)
  WHERE NOT EXISTS (SELECT 1 FROM public.paper_widths);

-- Kertas DTF tetap 0,6 m (tidak diatur di sini).
ALTER TABLE public.production_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_widths ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS production_types_read ON public.production_types;
CREATE POLICY production_types_read ON public.production_types FOR SELECT TO authenticated USING (public.printex_staff());
DROP POLICY IF EXISTS paper_widths_read ON public.paper_widths;
CREATE POLICY paper_widths_read ON public.paper_widths FOR SELECT TO authenticated USING (public.printex_staff());
-- Tulis hanya lewat printex_manage_product_setting (Owner/Admin).
REVOKE ALL ON public.production_types, public.paper_widths FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.production_types, public.paper_widths TO authenticated;

-- Aturan lebar kertas di order: DTF 0,6 m; selain DTF harus 0 < lebar, dan lebar aktif diperiksa di printex_mutate_order.
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_paper_width_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_paper_width_check CHECK (paper_width IS NULL
  OR (production_type='DTF' AND paper_width=0.6)
  OR (production_type<>'DTF' AND paper_width>0));


-- Lebar kertas dari teks ("1.2" atau "1,2") menjadi angka yang diterima.
CREATE OR REPLACE FUNCTION public.printex_parse_paper_width(p_value text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE clean text := replace(btrim(coalesce(p_value,'')),',','.'); width numeric;
BEGIN
  IF clean !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'Lebar kertas tidak valid. Isi angka meter, misalnya 1,2 atau 1,6.'; END IF;
  width := clean::numeric;
  IF width < 0.1 OR width > 10 THEN RAISE EXCEPTION 'Lebar kertas harus antara 0,1 dan 10 meter.'; END IF;
  IF width = 0.6 THEN RAISE EXCEPTION 'Lebar 0,6 meter khusus DTF dan tidak dapat ditambahkan.'; END IF;
  RETURN width;
END $$;


REVOKE ALL ON FUNCTION public.printex_parse_paper_width(text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
