import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { adminHomePath } from '@/components/admin/admin-sections'

// Pusat Admin has no overview page: open the first menu this role may use.
export default async function AdminIndexPage() {
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await client.from('profiles').select('role').eq('id', user.id).single()
  redirect(adminHomePath(profile?.role))
}
