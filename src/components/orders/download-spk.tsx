'use client'

import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { ORDER_PHOTO_BUCKET } from '@/lib/order-photo'
import { errorMessage, type BoardOrder } from '@/lib/production-board'
import { buildSpkPdf, type SpkImage } from '@/lib/spk-pdf'

/** Order photos are stored as WebP; PDF needs JPEG. */
async function loadPhoto(path: string): Promise<SpkImage> {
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
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height }
  } finally { bitmap.close(); canvas.width = 0; canvas.height = 0 }
}

export default function DownloadSpk({ order }: { order: BoardOrder }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function download() {
    if (busy) return
    setBusy(true); setMessage('')
    try {
      let image: SpkImage | null = null
      if (order.photo_path) {
        try { image = await loadPhoto(order.photo_path) }
        catch { setMessage('Foto belum dapat dimuat, SPK dibuat tanpa foto.') }
      }
      const pdf = buildSpkPdf({
        spkCode: order.spk_code, productionType: order.production_type, customer: order.customer.name, orderDate: order.order_date, dueDate: order.due_at,
        fabric: order.fabric_type, meter: order.meter, paperWidth: order.paper_width, fileTitle: order.file_title, notes: order.notes,
      }, image)
      const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${order.spk_code.replace(/[^\w.-]+/g, '-')}.pdf`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (error) { setMessage(errorMessage(error)) } finally { setBusy(false) }
  }
  return <>
    <button type="button" disabled={busy} onClick={() => void download()} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"><FileDown aria-hidden="true" className="h-3.5 w-3.5" /> {busy ? 'Membuat PDF...' : 'Unduh SPK (PDF)'}</button>
    {message && <span role="status" className="text-xs text-red-600">{message}</span>}
  </>
}
