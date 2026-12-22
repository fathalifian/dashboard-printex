'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { Check, Link2, MessageCircle } from 'lucide-react'
import { normalizeWhatsAppNumber, whatsappUrl } from '@/lib/customer-service'

/** Secondary button on the order detail page. */
export const ACTION = 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50'

/** Message for the customer with a link that opens this order directly on /lacak. */
export function trackingMessage(origin: string, spkCode: string) {
  return `Halo, pesanan Anda di Printex (${spkCode}) dapat dipantau di sini: ${origin}/lacak?spk=${encodeURIComponent(spkCode)}`
}

// With the customer's number WhatsApp opens their chat; without it, WhatsApp asks whom to send it to.
function customerChat(phone: string | null | undefined, message: string) {
  let base: string | null = null
  try { base = whatsappUrl(normalizeWhatsAppNumber(phone ?? '')) } catch { base = null }
  return `${base ?? 'https://wa.me/'}?text=${encodeURIComponent(message)}`
}

const subscribeNever = () => () => {}

// Copies or sends the tracking message. Only the SPK goes into the link, never the customer's phone number.
export default function CopyTrackingLink({ spkCode, phone }: { spkCode: string; phone?: string | null }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const origin = useSyncExternalStore(subscribeNever, () => window.location.origin, () => '')
  useEffect(() => {
    if (!copied && !failed) return
    const timer = window.setTimeout(() => { setCopied(false); setFailed(false) }, 2000)
    return () => window.clearTimeout(timer)
  }, [copied, failed])

  async function copy() {
    try {
      await navigator.clipboard.writeText(trackingMessage(window.location.origin, spkCode))
      setCopied(true)
    } catch {
      setFailed(true)
    }
  }

  const chat = origin ? customerChat(phone, trackingMessage(origin, spkCode)) : null
  return <>
    {chat && <a href={chat} target="_blank" rel="noopener noreferrer" title="Kirim link tracking ke customer lewat WhatsApp" className={ACTION}>
      <MessageCircle aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />Kirim WhatsApp
    </a>}
    <button
      type="button"
      onClick={() => void copy()}
      title="Salin link tracking untuk customer"
      className={ACTION}
      aria-live="polite"
    >
      {copied ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" /> : <Link2 aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />}
      {copied ? 'Tersalin' : failed ? 'Gagal menyalin' : 'Salin link'}
    </button>
  </>
}
