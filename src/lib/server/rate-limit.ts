import 'server-only'
import { redisCommand } from './report-cache'

// Fixed-window counter. Upstash Redis (when configured) shares the count across server instances;
// otherwise each instance keeps its own bounded in-memory count.
const local = new Map<string, { count: number; reset: number }>()

export async function takeToken(key: string, limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfter: number }> {
  const now = Date.now()
  const shared = await redisCommand(['INCR', `printex:limit:${key}`])
  if (typeof shared === 'number') {
    if (shared === 1) await redisCommand(['PEXPIRE', `printex:limit:${key}`, String(windowMs)])
    return { allowed: shared <= limit, retryAfter: Math.ceil(windowMs / 1000) }
  }
  if (local.size > 5000) for (const [entry, value] of local) if (value.reset <= now) local.delete(entry)
  const current = local.get(key)
  const bucket = current && current.reset > now ? current : { count: 0, reset: now + windowMs }
  bucket.count++
  local.set(key, bucket)
  return { allowed: bucket.count <= limit, retryAfter: Math.max(1, Math.ceil((bucket.reset - now) / 1000)) }
}

/** The visitor's address as Vercel reports it; the first X-Forwarded-For entry is set by the platform. */
export function clientAddress(request: Request) {
  return request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
}
