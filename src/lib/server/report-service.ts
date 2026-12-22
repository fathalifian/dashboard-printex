import { createHash } from 'node:crypto'
import { createClient } from '@/lib/supabase/server'
import { normalizeRole, canAccessPage } from '@/lib/access-control'
import type { ReportRequest } from '@/lib/report-request'
import { createReportCache, createQueryGate, redisCommand } from './report-cache'

const cache = createReportCache()
const queryGate = createQueryGate()
export class ReportError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function readReport(request: ReportRequest) {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) throw new ReportError('Silakan login kembali.', 401)
  const { data: profile, error: profileError } = await client.from('profiles').select('role,is_active').eq('id', user.id).single()
  const role = normalizeRole(profile?.role)
  if (profileError || !profile?.is_active || !role) throw new ReportError('Akun tidak memiliki akses.', 403)
  // Archive details belong to Laporan Arsip; every other detail belongs to Laporan Proses.
  if (request.rpc === 'printex_report_details' && !canAccessPage(role, request.args.p_metric === 'archive' ? '/archives' : '/reports')) throw new ReportError('Akun tidak memiliki akses laporan.', 403)
  const { p_start, p_end } = request.args
  const args = request.rpc === 'printex_daily_report' ? { p_start, p_end } : request.args
  const load = () => queryGate(async () => {
    const { data, error: rpcError } = await client.rpc(request.rpc, args).abortSignal(AbortSignal.timeout(25_000))
    if (rpcError) throw new ReportError('Laporan belum dapat dimuat. Coba kembali.', rpcError.code === '42501' ? 403 : 503)
    if (!data || typeof data !== 'object') throw new ReportError('Respons laporan tidak valid.', 503)
    return JSON.stringify(data)
  }, () => new ReportError('Laporan sedang sibuk. Coba kembali beberapa saat lagi.', 429))
  // Details and exports always query PostgreSQL, so personal order data stays out of Redis.
  if (request.rpc !== 'printex_daily_report') return { value: await load(), source: 'database' }
  const key = 'printex:report:v1:' + createHash('sha256').update(JSON.stringify([process.env.NEXT_PUBLIC_SUPABASE_URL, user.id, role, args])).digest('hex')
  const complete = (value: string) => {
    try {
      const data = JSON.parse(value)
      const age = Date.now() - Date.parse(data.asOf)
      return Array.isArray(data.rows) && data.pending === false && age >= -5000 && age < 30_000
    }
    catch { return false }
  }
  let redisHit = false
  const result = await cache.read(key, async () => {
    if (!request.bypassCache) {
      const saved = await redisCommand(['GET', key])
      if (typeof saved === 'string' && complete(saved)) { redisHit = true; return saved }
    }
    const value = await load()
    if (complete(value) && Buffer.byteLength(value) <= 512 * 1024) await redisCommand(['SET', key, value, 'PX', '30000'])
    return value
  }, complete, request.bypassCache)
  return { ...result, source: result.source === 'database' && redisHit ? 'redis' : result.source }
}
