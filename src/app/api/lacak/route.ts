import { createAdminClient } from '@/lib/supabase/admin'
import { isTrackingQueryValid, normalizeTrackingQuery } from '@/lib/order-tracking'
import { clientAddress, takeToken } from '@/lib/server/rate-limit'

// Public order lookup for /lacak. The database function only runs here, after a per-address limit,
// so nobody can walk through sequential SPK numbers at full speed.
export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'no-store' }
const LIMIT = 20
const WINDOW_MS = 10 * 60_000

export async function GET(request: Request) {
  const query = normalizeTrackingQuery(new URL(request.url).searchParams.get('spk') ?? '')
  if (!isTrackingQueryValid(query)) return Response.json({ error: 'Masukkan nomor order (SPK) minimal 4 karakter.' }, { status: 400, headers })
  const { allowed, retryAfter } = await takeToken(`lacak:${clientAddress(request)}`, LIMIT, WINDOW_MS)
  if (!allowed) return Response.json({ error: 'Terlalu banyak pencarian. Tunggu beberapa menit lalu coba lagi.' }, { status: 429, headers: { ...headers, 'Retry-After': String(retryAfter) } })
  try {
    const { data, error } = await createAdminClient().rpc('printex_track_orders', { p_query: query })
    if (error) {
      // Validation messages from the database are already in Indonesian.
      if (error.code === '22023') return Response.json({ error: error.message }, { status: 400, headers })
      throw error
    }
    return Response.json({ orders: data ?? [] }, { headers })
  } catch {
    return Response.json({ error: 'Pencarian gagal. Periksa koneksi lalu coba lagi.' }, { status: 503, headers })
  }
}
