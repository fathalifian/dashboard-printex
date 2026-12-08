'use client'

import { useActionState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { requestPasswordReset, type ResetRequestState } from './actions'

const INITIAL: ResetRequestState = { status: 'idle', message: '' }

export default function ResetRequestForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, INITIAL)
  if (state.status === 'sent') return <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-800">{state.message}</p>
  return <form action={action} className="space-y-5">
    <div>
      <label htmlFor="reset-email" className="mb-2 block text-sm font-medium text-slate-700">Email akun</label>
      <input id="reset-email" name="email" type="email" autoComplete="email" required placeholder="nama@perusahaan.com"
        className="block w-full rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900 placeholder:text-slate-400 sm:text-sm" />
    </div>
    {state.status === 'error' && <p role="alert" className="text-sm text-red-600">{state.message}</p>}
    <button type="submit" disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-70">
      {pending && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}{pending ? 'Mengirim...' : 'Kirim link reset'}
    </button>
  </form>
}
