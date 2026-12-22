'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Lock } from 'lucide-react'
import { useCustomerService } from '@/components/layout/customer-service-provider'
import { getCustomerContact, saveCustomerContact, saveCustomerService } from '@/app/(admin)/admin/_actions/customer-service'
import { whatsappUrl } from '@/lib/customer-service'
import { useOnlineConnection } from '@/lib/production-board'
import { canManageOrders } from '@/lib/access-control'

export default function CustomerServiceSettings() {
  const canEdit = canManageOrders(useOnlineConnection().profile?.role)
  return <div className="space-y-5">
    {!canEdit && <p className="flex items-center gap-2 text-sm text-slate-600"><Lock aria-hidden="true" className="h-4 w-4 shrink-0" />Terkunci. Role Anda hanya dapat melihat nomor ini.</p>}
    <InternalHelpNumber canEdit={canEdit} /><CustomerTrackingNumber canEdit={canEdit} />
  </div>
}

function InternalHelpNumber({ canEdit }: { canEdit: boolean }) {
  const contact = useCustomerService()
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const url = whatsappUrl(contact.number)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true); setMessage(''); setError('')
    try {
      const result = await saveCustomerService(draft ?? contact.number)
      if (result.error) { setError(result.error); return }
      contact.update(result.number); setDraft(null)
      setMessage(result.number ? 'Nomor Customer Service berhasil disimpan.' : 'Nomor dihapus. Tautan WhatsApp dinonaktifkan.')
    } catch { setError('Nomor belum tersimpan. Periksa koneksi lalu coba lagi.') }
    finally { setSaving(false) }
  }
  return <section id="customer-service" className="scroll-mt-20 rounded-xl border border-slate-200 bg-white p-5">
    <h2 className="text-sm font-semibold text-slate-900">Nomor bantuan untuk pengguna</h2>
    <p className="mt-1 text-xs text-slate-500">Dipakai tombol &quot;Hubungi Kami&quot; di dalam website (semua role).</p>
    <form onSubmit={submit} className="mt-5 space-y-3">
      <label htmlFor="customer-service-phone" className="block text-sm font-medium text-slate-700">Nomor WhatsApp</label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input id="customer-service-phone" name="whatsapp" type="tel" autoComplete="tel" inputMode="tel" maxLength={40} value={draft ?? contact.number} disabled={!canEdit || contact.loading || saving || !!contact.error} onChange={event => { setDraft(event.target.value); setMessage(''); setError('') }} placeholder="Contoh: 081234567890" aria-describedby="customer-service-help" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-900 disabled:opacity-50" />
        {canEdit && <button type="submit" disabled={contact.loading || saving || !!contact.error} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{saving ? 'Menyimpan...' : 'Simpan nomor'}</button>}
      </div>
      <p id="customer-service-help" className="text-xs text-slate-500">Awalan 08 atau +62. Kosongkan untuk menonaktifkan.</p>
      {(error || contact.error) && <p role="alert" className="text-sm text-red-600">{error || contact.error}</p>}
      {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
      {url && !contact.error && <a href={url} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-medium text-brand-600 hover:underline">Buka WhatsApp: +{contact.number}</a>}
    </form>
  </section>
}

// Shown to customers on the public /lacak page; separate from the internal help number above.
function CustomerTrackingNumber({ canEdit }: { canEdit: boolean }) {
  const [saved, setSaved] = useState<{ number: string; error: string } | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    getCustomerContact().then(result => { if (!cancelled) setSaved(result) }).catch(() => { if (!cancelled) setSaved({ number: '', error: 'Nomor belum dapat dimuat.' }) })
    return () => { cancelled = true }
  }, [])
  const loading = saved === null
  const number = saved?.number ?? ''
  const url = whatsappUrl(number)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true); setMessage(''); setError('')
    try {
      const result = await saveCustomerContact(draft ?? number)
      if (result.error) { setError(result.error); return }
      setSaved(result); setDraft(null)
      setMessage(result.number ? 'Nomor tersimpan. Tombol WhatsApp tampil di halaman Lacak.' : 'Nomor dihapus. Tombol WhatsApp di halaman Lacak disembunyikan.')
    } catch { setError('Nomor belum tersimpan. Periksa koneksi lalu coba lagi.') }
    finally { setSaving(false) }
  }
  const unavailable = !canEdit || loading || saving || !!saved?.error
  return <section className="rounded-xl border border-slate-200 bg-white p-5">
    <h2 className="text-sm font-semibold text-slate-900">Nomor WhatsApp untuk pelanggan</h2>
    <p className="mt-1 text-xs text-slate-500">Tampil sebagai tombol &quot;Chat WhatsApp Printex&quot; di halaman Lacak Order (/lacak).</p>
    <form onSubmit={submit} className="mt-5 space-y-3">
      <label htmlFor="customer-contact-phone" className="block text-sm font-medium text-slate-700">Nomor WhatsApp</label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input id="customer-contact-phone" name="customer-whatsapp" type="tel" inputMode="tel" maxLength={40} value={draft ?? number} disabled={unavailable} onChange={event => { setDraft(event.target.value); setMessage(''); setError('') }} placeholder="Contoh: 081234567890" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-900 disabled:opacity-50" />
        {canEdit && <button type="submit" disabled={unavailable} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{saving ? 'Menyimpan...' : 'Simpan nomor'}</button>}
      </div>
      <p className="text-xs text-slate-500">Awalan 08 atau +62. Kosongkan untuk menyembunyikan tombol.</p>
      {(error || saved?.error) && <p role="alert" className="text-sm text-red-600">{error || saved?.error}</p>}
      {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
      {url && !saved?.error && <a href={url} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-medium text-brand-600 hover:underline">Buka WhatsApp: +{number}</a>}
    </form>
  </section>
}
