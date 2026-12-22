import { createClient } from '@/lib/supabase/server'
import { canManageOrders, canManageProduction, normalizeRole } from '@/lib/access-control'

/**
 * Server-side check for settings actions: a signed-in, active account. RLS still applies.
 * 'shared' writes product settings and stock links; 'production' writes machines and working hours.
 */
export async function authorizeSettings(access: 'read' | 'shared' | 'production' = 'read') {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) throw new Error('Silakan login kembali.')
  const { data: profile } = await client.from('profiles').select('role,is_active').eq('id', user.id).single()
  if (!profile?.is_active || !normalizeRole(profile.role)) throw new Error('Akun tidak memiliki akses.')
  if (access === 'shared' && !canManageOrders(profile.role) || access === 'production' && !canManageProduction(profile.role)) {
    throw new Error('Role Anda tidak dapat mengubah pengaturan ini.')
  }
  return { client }
}
