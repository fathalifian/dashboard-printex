'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { ArrowLeft, FileDown, RefreshCw } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { ORDER_PHOTO_BUCKET } from '@/lib/order-photo'
import { errorMessage, useAllOrders, useOnlineConnection, type BoardOrder } from '@/lib/production-board'
import { buildSpkPdf, layoutSpk, logoSvgPath, LOGO_RED, SPK_PAGE, type SpkData, type SpkImage } from '@/lib/spk-pdf'

type Photo = SpkImage & { url: string }

/** Order photos are stored as WebP; PDF needs JPEG. The preview shows that same JPEG. */
async function loadPhoto(path: string): Promise<Photo> {
  const { data, error } = await createClient().storage.from(ORDER_PHOTO_BUCKET).download(path)
  if (error) throw error
  const bitmap = await createImageBitmap(data)
  const canvas = document.createElement('canvas')
  try {
    canvas.width = bitmap.width; canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Browser tidak dapat memproses foto.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('Foto tidak dapat diproses.')), 'image/jpeg', 0.9))
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, url: URL.createObjectURL(blob) }
  } finally { bitmap.close(); canvas.width = 0; canvas.height = 0 }
}

export default function SpkPreviewPage() {
  return <Suspense fallback={<p className="text-sm text-slate-500">Memuat SPK...</p>}><SpkPreview /></Suspense>
}

function SpkPreview() {
  const { id } = useParams<{ id: string }>()
  const from = useSearchParams().get('from')
  const order = useAllOrders().find(item => item.id === id)
  const { dataLoading } = useOnlineConnection()
  const backHref = `/orders/${id}${from ? `?from=${encodeURIComponent(from)}` : ''}`
  if (!order) return <div className="flex flex-col items-center justify-center py-24 text-center">
    <p className="text-lg font-medium text-slate-500">{dataLoading ? 'Memuat SPK...' : 'Order tidak ditemukan'}</p>
    {!dataLoading && <Link href="/dashboard" className="mt-4 text-sm text-brand-600 hover:underline">Kembali</Link>}
  </div>
  if (!order.production_type) return <div className="flex flex-col items-center justify-center py-24 text-center">
    <p className="text-lg font-medium text-slate-500">SPK belum diterbitkan</p>
    <Link href={backHref} className="mt-4 text-sm text-brand-600 hover:underline">Kembali ke order</Link>
  </div>
  return <SpkSheet key={order.photo_path ?? ''} order={order} backHref={backHref} />
}

function SpkSheet({ order, backHref }: { order: BoardOrder; backHref: string }) {
  const path = order.photo_path
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [photoState, setPhotoState] = useState<'loading' | 'ready' | 'error'>(path ? 'loading' : 'ready')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!path) return
    let cancelled = false, url = ''
    loadPhoto(path).then(result => {
      if (cancelled) { URL.revokeObjectURL(result.url); return }
      url = result.url
      setPhoto(result); setPhotoState('ready')
    }).catch(() => { if (!cancelled) setPhotoState('error') })
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url) }
  }, [path, attempt])

  const data: SpkData = {
    spkCode: order.spk_code, productionType: order.production_type, customer: order.customer.name, orderDate: order.order_date, dueDate: order.due_at,
    fabric: order.fabric_type, meter: order.meter, paperWidth: order.paper_width, fileTitle: order.file_title, notes: order.notes,
  }
  function download() {
    setError('')
    try {
      const url = URL.createObjectURL(new Blob([buildSpkPdf(data, photo)], { type: 'application/pdf' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${order.spk_code.replace(/[^\w.-]+/g, '-')}.pdf`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (error) { setError(errorMessage(error)) }
  }

  return (
    <div className="space-y-5">
      <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition-colors hover:text-slate-700"><ArrowLeft aria-hidden="true" className="h-4 w-4" />Kembali</Link>
      <div className="mx-auto w-full max-w-[794px] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words text-2xl font-bold text-slate-900">{order.file_title || order.customer.name}</h2>
            <p className="mt-1 break-words text-sm text-slate-500">{order.file_title && <>{order.customer.name} · </>}{order.spk_code}</p>
          </div>
          <button type="button" disabled={photoState === 'loading'} onClick={download} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"><FileDown aria-hidden="true" className="h-4 w-4" /> Unduh PDF</button>
        </div>
        {photoState === 'loading' && <p role="status" className="text-sm text-slate-500">Memuat foto order...</p>}
        {photoState === 'error' && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-600">
          Foto belum dapat dimuat. Jika diunduh sekarang, SPK tidak memuat foto.
          <button type="button" onClick={() => { setPhotoState('loading'); setAttempt(value => value + 1) }} className="inline-flex items-center gap-1 font-semibold hover:underline"><RefreshCw aria-hidden="true" className="h-3.5 w-3.5" /> Coba lagi</button>
        </div>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {/* Paper stays white with black ink in dark mode, like the PDF. */}
        <svg viewBox={`0 0 ${SPK_PAGE.width} ${SPK_PAGE.height}`} role="img" aria-label={`Preview SPK ${order.spk_code}, ${order.customer.name}`} className="block h-auto w-full rounded-sm shadow-md ring-1 ring-slate-200" style={{ background: '#fff' }} fontFamily="Helvetica, Arial, sans-serif">
          {layoutSpk(data, photo).map((item, index) => item.kind === 'line'
            ? <line key={index} x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} stroke="#000" strokeWidth={0.8} />
            : item.kind === 'text'
              ? <text key={index} x={item.x} y={item.y} fontSize={item.size} fontWeight={item.bold ? 700 : 400} fill="#000" textLength={item.bold || !item.width ? undefined : item.width} lengthAdjust="spacingAndGlyphs">{item.value}</text>
              : item.kind === 'logo'
              ? <g key={index}><rect x={item.x} y={item.y} width={item.size} height={item.size} fill={LOGO_RED} /><path d={logoSvgPath(item)} fill="#fff" /></g>
              : photo && <image key={index} href={photo.url} x={item.x} y={item.y} width={item.width} height={item.height} />)}
        </svg>
      </div>
    </div>
  )
}
