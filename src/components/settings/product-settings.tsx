'use client'

import { useState, type FormEvent } from 'react'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useOnlineConnection } from '@/lib/production-board'
import { canManageOrders } from '@/lib/access-control'
import { reloadProductSettings, useProductSettings } from '@/lib/product-settings-store'
import { PRODUCT_NAME_MAX, isDtfProduct, paperInput, paperLabel, type PaperWidth, type ProductType } from '@/lib/product-settings'
import { addFabricType, addPaperWidth, addProductType, changePaperWidth, removeFabricType, removePaperWidth, removeProductType, renameFabricType, renameProductType } from '@/app/(admin)/admin/_actions/product-settings'

type Kind = 'type' | 'paper' | 'fabric'
type Target = { kind: Kind; id: string; label: string }
type Result = { ok: boolean; error: string }

const rowClass = 'flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2'
const inputClass = 'min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm'
const iconButton = 'rounded-md p-1.5 text-slate-500 hover:bg-white disabled:opacity-40'
const addButton = 'inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-40'
const TITLES: Record<Kind, string> = { type: 'Jenis pesanan', paper: 'Lebar kertas', fabric: 'Jenis kain' }
const HINTS: Record<Kind, string> = {
  type: 'Pilihan Jenis Produksi saat membuat order. Jenis selain DTF dicetak di mesin Fedar.',
  paper: 'Pilihan lebar kertas untuk selain DTF. DTF selalu 0,6 meter. Lebar yang sudah dipakai order tidak bisa diubah angkanya.',
  fabric: 'Pilihan Jenis Kain saat membuat order.',
}
const ADD_LABEL: Record<Kind, string> = { type: 'Tambah jenis', paper: 'Tambah lebar', fabric: 'Tambah kain' }

/** Jenis pesanan, lebar kertas, dan jenis kain: tambah, ganti nama atau angka, dan hapus (nonaktifkan) untuk Owner/Admin. */
export default function ProductSettings() {
  const { profile } = useOnlineConnection()
  const canEdit = canManageOrders(profile?.role)
  const { types, widths, fabrics, loaded, available } = useProductSettings()
  const [adding, setAdding] = useState<{ kind: Kind; value: string } | null>(null)
  const [editing, setEditing] = useState<{ kind: Kind; id: string; value: string } | null>(null)
  const [removing, setRemoving] = useState<Target | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action: () => Promise<Result>) {
    if (busy) return false
    setBusy(true); setError('')
    try {
      const result = await action()
      if (!result.ok) { setError(result.error); return false }
      await reloadProductSettings()
      return true
    } catch { setError('Perubahan belum tersimpan. Periksa koneksi lalu coba lagi.'); return false }
    finally { setBusy(false) }
  }

  async function submitAdd(event: FormEvent) {
    event.preventDefault()
    if (!adding) return
    const { kind, value } = adding
    const action = kind === 'type' ? () => addProductType(value) : kind === 'paper' ? () => addPaperWidth(value.trim()) : () => addFabricType(value)
    if (await run(action)) setAdding(null)
  }
  async function submitEdit(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    const { kind, id, value } = editing
    const action = kind === 'type' ? () => renameProductType(id, value) : kind === 'paper' ? () => changePaperWidth(id, value.trim()) : () => renameFabricType(id, value)
    if (await run(action)) setEditing(null)
  }
  async function confirmRemove() {
    if (!removing) return
    const { kind, id } = removing
    const action = kind === 'type' ? () => removeProductType(id) : kind === 'paper' ? () => removePaperWidth(id) : () => removeFabricType(id)
    if (await run(action)) setRemoving(null)
  }

  if (!loaded) return <p role="status" className="text-sm text-slate-500">Memuat pengaturan produk...</p>
  if (!available) return <p className="text-sm text-slate-500">Pengaturan produk belum tersedia. Jalankan supabase/SETUP.sql di Supabase.</p>

  const addForm = (kind: Kind, placeholder: string) => adding?.kind === kind && <form onSubmit={submitAdd} className="mt-2 flex items-center gap-2">
    <input autoFocus required maxLength={kind === 'paper' ? 5 : PRODUCT_NAME_MAX} aria-label={`${TITLES[kind]} baru`} placeholder={placeholder} value={adding.value} onChange={event => setAdding({ kind, value: event.target.value })} disabled={busy} className={inputClass} />
    <button type="submit" disabled={busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Tambah</button>
    <button type="button" disabled={busy} onClick={() => setAdding(null)} aria-label="Batal menambah" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X aria-hidden="true" className="h-4 w-4" /></button>
  </form>

  const editForm = (id: string, label: string, inputProps: { maxLength: number; inputMode?: 'decimal' }) => <form onSubmit={submitEdit} className="flex items-center gap-2">
    <input autoFocus required maxLength={inputProps.maxLength} inputMode={inputProps.inputMode} aria-label={`Nama baru ${label}`} value={editing?.value ?? ''} onChange={event => editing && setEditing({ ...editing, value: event.target.value })} disabled={busy} className={inputClass} />
    <button type="submit" disabled={busy} aria-label="Simpan perubahan" className="rounded-md p-1.5 text-emerald-700 hover:bg-emerald-50"><Check aria-hidden="true" className="h-4 w-4" /></button>
    <button type="button" disabled={busy} onClick={() => setEditing(null)} aria-label="Batal mengganti" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X aria-hidden="true" className="h-4 w-4" /></button>
  </form>

  // Named products (jenis pesanan and jenis kain): DTF's name is locked because the production flow depends on it.
  const namedRow = (kind: 'type' | 'fabric', item: ProductType) => {
    if (editing?.kind === kind && editing.id === item.id) return <li key={item.id}>{editForm(item.id, item.name, { maxLength: PRODUCT_NAME_MAX })}</li>
    const locked = kind === 'type' && isDtfProduct(item.name)
    return <li key={item.id} className={rowClass}>
      <span className="flex-1 text-sm font-medium text-slate-800">{item.name}</span>
      {locked && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">Alur DTF</span>}
      {canEdit && !locked && <button type="button" disabled={busy} onClick={() => { setEditing({ kind, id: item.id, value: item.name }); setRemoving(null) }} aria-label={`Ganti nama ${item.name}`} className={iconButton}><Pencil aria-hidden="true" className="h-3.5 w-3.5" /></button>}
      {canEdit && !locked && <button type="button" disabled={busy} onClick={() => { setRemoving({ kind, id: item.id, label: item.name }); setEditing(null) }} aria-label={`Hapus ${item.name}`} className={`${iconButton} text-red-600`}><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>}
    </li>
  }

  const paperRow = (paper: PaperWidth) => {
    if (editing?.kind === 'paper' && editing.id === paper.id) return <li key={paper.id}>{editForm(paper.id, paperLabel(paper.meters), { maxLength: 5, inputMode: 'decimal' })}</li>
    return <li key={paper.id} className={rowClass}>
      <span className="flex-1 text-sm font-medium text-slate-800">{paperLabel(paper.meters)}</span>
      {canEdit && <button type="button" disabled={busy} onClick={() => { setEditing({ kind: 'paper', id: paper.id, value: paperInput(paper.meters) }); setRemoving(null) }} aria-label={`Ganti lebar ${paperLabel(paper.meters)}`} className={iconButton}><Pencil aria-hidden="true" className="h-3.5 w-3.5" /></button>}
      {canEdit && <button type="button" disabled={busy} onClick={() => { setRemoving({ kind: 'paper', id: paper.id, label: paperLabel(paper.meters) }); setEditing(null) }} aria-label={`Hapus lebar ${paperLabel(paper.meters)}`} className={`${iconButton} text-red-600`}><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>}
    </li>
  }

  const section = (kind: Kind, id: string, count: number, rows: React.ReactNode, placeholder: string) => <section aria-labelledby={id} className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="mb-3 flex items-center justify-between gap-2">
      <div>
        <h3 id={id} className="text-sm font-semibold text-slate-900">{TITLES[kind]} · {count}</h3>
        <p className="mt-0.5 text-xs leading-5 text-slate-500">{HINTS[kind]}</p>
      </div>
      {canEdit && <button type="button" disabled={busy} onClick={() => { setAdding({ kind, value: '' }); setEditing(null); setError('') }} className={addButton}><Plus aria-hidden="true" className="h-3.5 w-3.5" />{ADD_LABEL[kind]}</button>}
    </div>
    <ul className="space-y-1.5">{rows}</ul>
    {addForm(kind, placeholder)}
  </section>

  return <div className="space-y-5">
    {section('type', 'product-types-title', types.length, types.map(item => namedRow('type', item)), 'Contoh: Kaos Sablon')}
    {section('paper', 'paper-widths-title', widths.length, widths.map(paperRow), 'Contoh: 2,0')}
    {section('fabric', 'fabric-types-title', fabrics.length, fabrics.map(item => namedRow('fabric', item)), 'Contoh: Nike Deluxe')}

    {removing && <div role="alertdialog" aria-labelledby="remove-product-title" className="rounded-xl border border-red-200 bg-red-50 p-4">
      <p id="remove-product-title" className="text-sm font-semibold text-red-700">Hapus {removing.label}?</p>
      <p className="mt-1 text-xs leading-5 text-red-700/80">{removing.kind === 'paper' ? 'Lebar tidak dapat dipilih untuk order baru.' : `${TITLES[removing.kind]} tidak dapat dipilih untuk order baru.`} Order yang sudah ada tetap memakai {removing.kind === 'paper' ? 'lebar' : 'pilihan'} ini.</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={() => setRemoving(null)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700">Batal</button>
        <button type="button" disabled={busy} onClick={() => void confirmRemove()} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Hapus</button>
      </div>
    </div>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {!canEdit && <p className="text-xs text-slate-500">Hanya Admin dan Owner yang dapat mengubah pengaturan produk.</p>}
  </div>
}
