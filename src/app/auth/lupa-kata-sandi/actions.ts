'use server'

import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'

export type ResetRequestState = { status: 'idle' | 'sent' | 'error'; message: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The site address for the email link. NEXT_PUBLIC_SITE_URL wins; otherwise the address this request came to. */
async function siteOrigin() {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '')
  if (configured) return configured
  const list = await headers()
  const host = list.get('x-forwarded-host') ?? list.get('host')
  const protocol = list.get('x-forwarded-proto') ?? (host?.startsWith('localhost') ? 'http' : 'https')
  return `${protocol}://${host}`
}

// The same answer for known and unknown addresses, so this form cannot reveal which emails have an account.
export async function requestPasswordReset(_: ResetRequestState, formData: FormData): Promise<ResetRequestState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  if (!EMAIL.test(email) || email.length > 254) return { status: 'error', message: 'Masukkan alamat email yang valid.' }
  const supabase = await createClient()
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${await siteOrigin()}/auth/confirm?next=/auth/kata-sandi-baru` })
  if (error?.status === 429) return { status: 'error', message: 'Terlalu banyak permintaan. Tunggu beberapa menit lalu coba lagi.' }
  return { status: 'sent', message: 'Jika email tersebut terdaftar, link untuk membuat kata sandi baru sudah dikirim. Periksa kotak masuk dan folder spam.' }
}
