-- Pelacakan order untuk customer (halaman publik /lacak). Tanpa login.
-- Pencarian hanya dengan nomor order (kode SPK). Yang dikembalikan hanya SPK, jenis produksi,
-- meter, tanggal, dan tahap yang sudah dilalui. Nama, nomor WhatsApp, catatan, harga, dan foto TIDAK pernah dikembalikan.

-- Versi awal sempat mencari dengan nomor WhatsApp; fungsi itu dihapus.
DROP FUNCTION IF EXISTS public.printex_phone_key(text);

-- Mengembalikan jsonb array berisi satu order (kode SPK unik). Kosong bila tidak ditemukan.
CREATE OR REPLACE FUNCTION public.printex_track_orders(p_query text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q text := btrim(coalesce(p_query,'')); result jsonb;
BEGIN
  IF length(q) < 4 OR length(q) > 40 THEN
    RAISE EXCEPTION 'Masukkan nomor order (SPK) dengan benar' USING ERRCODE='22023';
  END IF;

  WITH found AS (
    SELECT o.*
    FROM public.orders o
    WHERE upper(o.spk_code) = upper(q)
    LIMIT 1
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'spkCode', f.spk_code,
      'productionType', f.production_type,
      'meter', f.meter,
      'paperWidth', f.paper_width,
      'orderDate', f.order_date,
      'dueAt', f.due_at,
      'orderState', f.order_state,
      'currentStep', cur.code,
      'archived', f.archived_at IS NOT NULL,
      'finalized', f.archive_finalized_at IS NOT NULL,
      'updatedAt', f.updated_at,
      'stages', (
        SELECT jsonb_agg(jsonb_build_object(
          'code', s.code,
          'sequence', s.sequence,
          'status', CASE
            WHEN s.sequence = cur.sequence THEN 'current'
            WHEN s.sequence > cur.sequence THEN 'pending'
            WHEN EXISTS (SELECT 1 FROM public.process_history h
                         WHERE h.order_id = f.id AND (h.step_id = s.id OR h.next_step_id = s.id)) THEN 'done'
            ELSE 'skipped'
          END,
          'enteredAt', (SELECT min(h.occurred_at) FROM public.process_history h
                        WHERE h.order_id = f.id AND (h.step_id = s.id OR h.next_step_id = s.id))
        ) ORDER BY s.sequence)
        FROM public.production_steps s
      )
    )), '[]'::jsonb)
  INTO result
  FROM found f
  JOIN public.production_steps cur ON cur.id = f.current_step_id;

  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.printex_track_orders(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.printex_track_orders(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
