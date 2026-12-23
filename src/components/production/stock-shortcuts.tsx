'use client'

import { useEffect, useRef, useState } from 'react'
import { Sheet } from 'lucide-react'
import { useOnlineConnection } from '@/lib/production-board'
import { DEFAULT_STOCK_SHORTCUTS, validateStockShortcut, type StockShortcut } from '@/lib/stock-shortcuts'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

/** The two stock spreadsheets as toolbar buttons. Their names and links are edited in Pusat Admin → Link spreadsheet stok. */
export default function StockShortcuts({ className }: { className?: string }) {
  const { profile } = useOnlineConnection()
  const [shortcuts, setShortcuts] = useState<StockShortcut[]>(DEFAULT_STOCK_SHORTCUTS.map(item => ({ ...item, url: '' })))
  const [loaded, setLoaded] = useState(false)
  const request = useRef(0)
  useEffect(() => {
    if (!profile?.id) return
    let cancelled = false
    let refreshing = false
    async function refresh() {
      if (refreshing) return
      refreshing = true
      const current = ++request.current
      try {
        // RLS authenticates the session; one direct read avoids a Server Action round trip.
        const { data, error } = await createClient().from('stock_shortcuts').select('id,label,url,version').order('id')
        if (error || data?.length !== 2) throw new Error('Shortcut belum dapat dimuat.')
        const shortcuts = data.map(row => validateStockShortcut(row as StockShortcut))
        if (cancelled || current !== request.current) return
        setShortcuts(shortcuts); setLoaded(true)
      } catch { /* Keeps the last known links; the next refresh tries again. */ }
      finally { refreshing = false }
    }
    void refresh()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 30000)
    window.addEventListener('focus', refresh)
    return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [profile?.id, profile?.role])

  return <div aria-busy={!loaded} role="group" aria-label="Spreadsheet stok produksi" className="contents">
    {shortcuts.map(shortcut => <a key={shortcut.id} href={shortcut.url || undefined} aria-disabled={!shortcut.url} target="_blank" rel="noopener noreferrer" title={!loaded ? 'Memuat link stok...' : shortcut.url ? `Buka ${shortcut.label} di tab baru` : 'Link belum diatur'} className={cn(className, '@min-[56rem]:min-w-0')}>
      <Sheet aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500 @min-[56rem]:@max-[60rem]:hidden" /><span className="line-clamp-2 min-w-0 whitespace-normal text-center leading-4">{shortcut.label}</span>
    </a>)}
  </div>
}
