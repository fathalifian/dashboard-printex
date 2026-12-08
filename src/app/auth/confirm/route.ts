import { NextResponse, type NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'

// Landing point of the password email. Accepts both Supabase link styles:
// ?code= (default email template) and ?token_hash=&type= (custom template, works on any device).
const SAFE_NEXT = new Set(['/auth/kata-sandi-baru', '/dashboard'])

export async function GET(request: NextRequest) {
  const url = request.nextUrl
  const next = SAFE_NEXT.has(url.searchParams.get('next') ?? '') ? url.searchParams.get('next')! : '/auth/kata-sandi-baru'
  const code = url.searchParams.get('code')
  const tokenHash = url.searchParams.get('token_hash')
  const type = url.searchParams.get('type') as EmailOtpType | null
  const supabase = await createClient()
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : { error: new Error('missing token') }
  return NextResponse.redirect(new URL(error ? '/auth/lupa-kata-sandi?error=link' : next, url.origin))
}
