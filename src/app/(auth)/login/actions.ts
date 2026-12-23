'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { homePath, normalizeRole } from '@/lib/access-control'

export async function login(formData: FormData) {
  const supabase = await createClient()

  // type-casting here for convenience
  // in practice, you should validate your inputs
  const data = {
    email: formData.get('email') as string,
    password: formData.get('password') as string,
  }

  const { data: session, error } = await supabase.auth.signInWithPassword(data)

  if (error) {
    redirect('/login?error=login')
  }

  // Go straight to the role's own first page: after a Server Action the client keeps the address given here,
  // so an Operator sent to /dashboard would stay on a page that is closed to them.
  const { data: profile, error: profileError } = await supabase.from('profiles').select('role,is_active').eq('id', session.user.id).maybeSingle()
  if (profileError) redirect('/login?error=login')
  if (!profile?.is_active || !normalizeRole(profile.role)) redirect('/login?error=access')

  revalidatePath('/', 'layout')
  redirect(homePath(profile.role))
}
