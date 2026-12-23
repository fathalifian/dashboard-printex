'use client'

import Image from 'next/image'
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { ImagePlus, RefreshCw, Trash2 } from 'lucide-react'
import { errorMessage, saveOrderPhoto } from '@/lib/production-board'
import { orderPhotoExtension } from '@/lib/order-photo'
import { getOrderPhotoUrl, invalidateOrderPhotoUrl } from '@/lib/order-photo-url'
import DeleteConfirmation from '@/components/ui/delete-confirmation'

/** With `card`, the photo sits on a board card: it takes the shape of the picture, and dragging it drags the card. */
export default function OrderPhoto({ orderId, spkCode, path, editable, card = false }: {
  orderId: string; spkCode: string; path: string | null; editable: boolean; card?: boolean
}) {
  const inputId = useId()
  const input = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [photo, setPhoto] = useState({ path: '', url: '', error: '' })
  const [retry, setRetry] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [dragging, setDragging] = useState(false)
  const uploadPending = useRef(false)
  useEffect(() => {
    if (!container.current) return
    if (typeof IntersectionObserver === 'undefined') {
      const timer = window.setTimeout(() => setVisible(true), 0)
      return () => window.clearTimeout(timer)
    }
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [path, editable])
  useEffect(() => {
    if (!path || !visible) return
    let cancelled = false
    let refreshing = false
    let timer: number | undefined
    async function refresh() {
      if (timer !== undefined) window.clearTimeout(timer)
      if (cancelled || refreshing || document.visibilityState !== 'visible') return
      refreshing = true
      try {
        const result = await getOrderPhotoUrl(path!)
        if (!cancelled) {
          setPhoto({ path: path!, url: result.url, error: '' })
          if (document.visibilityState === 'visible') timer = window.setTimeout(() => { void refresh() }, Math.max(1000, result.expiresAt - Date.now()))
        }
      } catch {
        if (!cancelled) setPhoto({ path: path!, url: '', error: 'Foto belum dapat dimuat.' })
      } finally { refreshing = false }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => { cancelled = true; window.clearTimeout(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [path, retry, visible])

  async function save(file: File | null) {
    if (uploadPending.current) return
    uploadPending.current = true
    setSaving(true); setError('')
    try {
      if (file) orderPhotoExtension(file)
      await saveOrderPhoto(orderId, file)
      setConfirmRemove(false)
    } catch (error) { setError(errorMessage(error)) }
    finally { uploadPending.current = false; setSaving(false) }
  }
  function select(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void save(file)
  }
  const url = photo.path === path ? photo.url : ''
  const loadError = photo.path === path ? photo.error : ''

  if (!path && !editable) return null
  return <div ref={container} className={card ? '' : `${editable ? 'mt-3 rounded-xl border-2 border-dashed border-slate-100 p-4' : 'mt-4'} ${dragging ? 'border-brand-500 bg-brand-50' : ''}`} draggable={card ? undefined : false} onDragStart={card ? undefined : event => { event.preventDefault(); event.stopPropagation() }} onPointerDown={card ? undefined : event => event.stopPropagation()}
    onDragOver={event => {
      if (!editable || !Array.from(event.dataTransfer.types).includes('Files')) return
      event.preventDefault(); event.stopPropagation()
      event.dataTransfer.dropEffect = saving || container.current?.closest('fieldset')?.disabled ? 'none' : 'copy'
      setDragging(!saving)
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
    onDrop={event => {
      if (!editable || !Array.from(event.dataTransfer.types).includes('Files')) return
      event.preventDefault(); event.stopPropagation(); setDragging(false)
      if (saving || container.current?.closest('fieldset')?.disabled) return
      if (event.dataTransfer.files.length !== 1) { setError('Pilih satu foto order.'); return }
      void save(event.dataTransfer.files[0])
    }}>
    {editable && <p className="mb-2 text-xs font-medium text-slate-500">Foto order (opsional)</p>}
    {path && (loadError ? <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
      <p role="status">{loadError}</p>
      <button type="button" onClick={() => { invalidateOrderPhotoUrl(path); setRetry(value => value + 1) }} className="mt-2 inline-flex items-center gap-1 text-brand-600"><RefreshCw size={12} />Coba lagi</button>
    </div> : url ? <a href={url} target="_blank" rel="noreferrer" draggable={false} aria-label={`Lihat foto ${spkCode} ukuran penuh`} className="block overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
      <Image unoptimized loading="lazy" src={url} alt={`Foto order ${spkCode}`} width={640} height={480} draggable={false} className={card ? 'h-auto max-h-[32rem] w-full object-contain' : 'max-h-96 w-full object-contain'} onError={() => { invalidateOrderPhotoUrl(path); setPhoto({ path, url: '', error: 'Foto belum dapat dimuat.' }) }} />
    </a> : <p role="status" className={`text-center text-xs text-slate-500 ${card ? 'flex aspect-[4/3] items-center justify-center rounded-lg bg-slate-50' : 'py-4'}`}>Memuat foto...</p>)}
    {editable && <>
      <input ref={input} id={inputId} type="file" accept="image/jpeg,image/png,image/webp" onChange={select} disabled={saving} className="sr-only" tabIndex={-1} aria-label={`Pilih foto ${spkCode}`} />
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={saving} onClick={() => input.current?.click()} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-2 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"><ImagePlus size={14} />{saving ? 'Menyimpan...' : path ? 'Ganti foto' : 'Tambah foto'}</button>
        {path && <button type="button" disabled={saving} onClick={() => setConfirmRemove(true)} aria-label={`Hapus foto ${spkCode}`} title="Hapus foto" className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 disabled:opacity-50"><Trash2 size={14} /></button>}
      </div>
      {!path && <p className="mt-1 text-[10px] text-slate-400">JPG, PNG, WebP · Maks. 5 MB</p>}
      <p className="mt-2 text-center text-xs text-slate-500">Seret foto ke kotak ini atau klik {path ? 'Ganti foto' : 'Tambah foto'}.</p>
      {confirmRemove && <DeleteConfirmation title="Hapus foto order?" message={`Foto ${spkCode} akan dihapus. Data order tetap tersimpan.`} busy={saving} error={error} onCancel={() => setConfirmRemove(false)} onConfirm={() => void save(null)} />}
    </>}
    {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
  </div>
}
