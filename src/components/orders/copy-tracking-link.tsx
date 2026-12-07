'use client'

import { useEffect, useState } from 'react'
import { Check, Link2 } from 'lucide-react'

// Copies a ready-to-send message with the SPK and the public tracking page. The phone number never goes into the link.
export default function CopyTrackingLink({ spkCode }: { spkCode: string }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!copied && !failed) return
    const timer = window.setTimeout(() => { setCopied(false); setFailed(false) }, 2000)
    return () => window.clearTimeout(timer)
  }, [copied, failed])

  async function copy() {
    const message = `Pantau progres pesanan Anda (${spkCode}) di ${window.location.origin}/lacak. Masukkan nomor order di atas untuk melihat progres.`
    try {
      await navigator.clipboard.writeText(message)
      setCopied(true)
    } catch {
      setFailed(true)
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      aria-live="polite"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5" />}
      {copied ? 'Tersalin' : failed ? 'Gagal menyalin' : 'Salin link tracking'}
    </button>
  )
}
