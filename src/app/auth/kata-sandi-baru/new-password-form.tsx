'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { LoaderCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

// Runs in the browser with the session the email link created (see /auth/confirm).
export default function NewPasswordForm() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    if (password.length < 8) { setError('Kata sandi minimal 8 karakter.'); return }
    if (password !== String(form.get('confirm') ?? '')) { setError('Kedua kata sandi belum sama.'); return }
    setBusy(true); setError('')
    try {
      const supabase = createClient()
      const { data } = await supabase.auth.getUser()
      if (!data.user) { setExpired(true); return }
      const { error: updateError } = await supabase.auth.updateUser({ password })
      if (updateError) { setError(/different|same/i.test(updateError.message) ? 'Gunakan kata sandi yang berbeda dari sebelumnya.' : 'Kata sandi belum tersimpan. Coba lagi.'); return }
      // A full navigation reloads the app with the refreshed session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/dashboard')
    } catch { setError('Kata sandi belum tersimpan. Periksa koneksi lalu coba lagi.') }
    finally { setBusy(false) }
  }

  if (expired) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">Sesi reset sudah berakhir. <Link href="/auth/lupa-kata-sandi" className="font-semibold underline">Minta link baru</Link>.</p>
  return <form onSubmit={submit} className="space-y-5">
    <div>
      <label htmlFor="new-password" className="mb-2 block text-sm font-medium text-slate-700">Kata sandi baru</label>
      <input id="new-password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} className="block w-full rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900 sm:text-sm" />
    </div>
    <div>
      <label htmlFor="confirm-password" className="mb-2 block text-sm font-medium text-slate-700">Ulangi kata sandi baru</label>
      <input id="confirm-password" name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={128} className="block w-full rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900 sm:text-sm" />
    </div>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-70">
      {busy && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}{busy ? 'Menyimpan...' : 'Simpan kata sandi'}
    </button>
  </form>
}
