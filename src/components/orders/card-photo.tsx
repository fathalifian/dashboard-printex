'use client'

import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { getOrderPhotoThumb } from '@/lib/order-photo-thumb'
import { getOrderPhotoUrl } from '@/lib/order-photo-url'

/** The photo on a board card: a small copy in the shape of the picture. Dragging it drags the card. */
export default function CardPhoto({ spkCode, path }: { spkCode: string; path: string }) {
  const container = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [photo, setPhoto] = useState({ path: '', url: '', failed: false })
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (near || !container.current) return
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setNear(true) }, { rootMargin: '300px' })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [near])
  useEffect(() => {
    if (!near) return
    let cancelled = false
    getOrderPhotoThumb(path).then(url => { if (!cancelled) setPhoto({ path, url, failed: false }) }, () => { if (!cancelled) setPhoto({ path, url: '', failed: true }) })
    return () => { cancelled = true }
  }, [near, path, retry])

  async function openFull() {
    // Opened before the link is requested; browsers block a window that opens later.
    const page = window.open('', '_blank')
    if (!page) return
    page.opener = null
    try { page.location.replace((await getOrderPhotoUrl(path)).url) } catch { page.close() }
  }
  const { url, failed } = photo.path === path ? photo : { url: '', failed: false }
  return <div ref={container}>
    {failed ? <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
      <p role="status">Foto belum dapat dimuat.</p>
      <button type="button" onClick={() => { setPhoto({ path: '', url: '', failed: false }); setRetry(value => value + 1) }} className="mt-2 inline-flex items-center gap-1 text-brand-600"><RefreshCw size={12} />Coba lagi</button>
    </div> : url ? <div role="button" tabIndex={0} aria-label={`Lihat foto ${spkCode} ukuran penuh`} onClick={() => void openFull()} onKeyDown={event => { if (event.key === 'Enter') void openFull() }} className="block cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
      <Image unoptimized src={url} alt={`Foto order ${spkCode}`} width={480} height={360} decoding="async" draggable={false} className="h-auto max-h-[32rem] w-full object-contain" />
    </div> : <p role="status" className="flex aspect-[4/3] items-center justify-center rounded-lg bg-slate-50 text-center text-xs text-slate-500">Memuat foto...</p>}
  </div>
}
