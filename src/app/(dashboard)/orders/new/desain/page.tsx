'use client'

import { Suspense, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { addDesignOrder, errorMessage, saveOrderPhoto } from '@/lib/production-board'
import { compressOrderPhoto } from '@/lib/order-photo'
import { OrderPhotoInput } from '@/components/orders/order-photo-input'

export default function NewDesignPage() {
  return <Suspense fallback={<p className="text-sm text-slate-500">Memuat...</p>}><NewDesign /></Suspense>
}

/** An order that still needs a design. The production data follows later, in Penerbitan SPK. */
function NewDesign() {
  const router = useRouter()
  const backHref = useSearchParams().get('from') === 'schedule/desain' ? '/schedule/desain' : '/schedule'
  const requestId = useRef<string | null>(null)
  const submitting = useRef(false)
  const created = useRef(false)
  const [customer, setCustomer] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [orderSaved, setOrderSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setSaving(true); setError('')
    // The same ID on every attempt: a retry never creates a second order.
    requestId.current ??= crypto.randomUUID()
    try {
      if (!customer.trim()) throw new Error('Nama customer wajib diisi.')
      const compressed = photo ? await compressOrderPhoto(photo) : null
      if (!created.current) {
        await addDesignOrder({ customerName: customer.trim(), dueDate }, requestId.current)
        created.current = true
        setOrderSaved(true)
      }
      if (compressed) await saveOrderPhoto(requestId.current, compressed)
      router.replace(backHref)
    } catch (error) {
      setError((created.current ? 'Order desain sudah tersimpan, tetapi foto belum berhasil disimpan. Coba lagi atau lanjutkan tanpa foto. ' : '') + errorMessage(error))
    } finally { submitting.current = false; setSaving(false) }
  }

  const inputClass = 'mt-1.5 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500'
  return (
    <div className="space-y-5">
      <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition-colors hover:text-slate-700"><ArrowLeft aria-hidden="true" className="h-4 w-4" />Kembali</Link>
      <form onSubmit={handleSubmit} className="space-y-5" aria-busy={saving}>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <fieldset disabled={saving || orderSaved} className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">Data Desain</h2>
            <p className="mt-1 text-xs text-slate-500">Order masuk ke Proses Desain. Data produksi diisi nanti saat Penerbitan SPK, dengan kode SPK yang sama.</p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium text-slate-700">Nama Customer <span className="text-red-500">*</span><input name="customer" required value={customer} onChange={event => setCustomer(event.target.value)} placeholder="Contoh: Nanang Sport" className={inputClass} /></label>
              <label className="text-sm font-medium text-slate-700">Estimasi Selesai <span className="text-red-500">*</span><input name="dueDate" type="date" required value={dueDate} onChange={event => setDueDate(event.target.value)} className={inputClass} /></label>
            </div>
          </fieldset>
          <OrderPhotoInput file={photo} onChange={setPhoto} disabled={saving} />
        </div>
        {error && <p role="alert" className="rounded-xl border border-red-200 bg-white p-4 text-sm text-red-600">{error}</p>}
        {orderSaved && !saving && <button type="button" onClick={() => router.replace(backHref)} className="text-sm font-semibold text-brand-600">Lanjutkan tanpa foto</button>}
        <div className="flex justify-end gap-3">
          <Link href={backHref} aria-disabled={saving} onClick={event => { if (saving) event.preventDefault() }} className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50">Batal</Link>
          <button type="submit" disabled={saving} className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-50">{saving ? 'Menyimpan...' : orderSaved ? 'Coba Simpan Foto Lagi' : 'Simpan Design'}</button>
        </div>
      </form>
    </div>
  )
}
