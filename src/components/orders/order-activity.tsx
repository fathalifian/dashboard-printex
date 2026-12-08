'use client'

import { useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { activityEntries, type ActivityEntry, type ActivityRow } from '@/lib/order-activity'

type State = { loading: true } | { loading: false; entries: ActivityEntry[]; error: string }

const time = (value: string) => new Date(value).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' })

/** Who changed this order and when. Reloads whenever the order's version changes. */
export default function OrderActivity({ orderId, version }: { orderId: string; version: number }) {
  const [state, setState] = useState<State>({ loading: true })
  useEffect(() => {
    let cancelled = false
    createClient().from('order_activity').select('action,changes,actor_name,occurred_at').eq('order_identity', orderId)
      .order('occurred_at', { ascending: false }).limit(50)
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setState({ loading: false, entries: [], error: /order_activity|does not exist|schema cache/i.test(error.message) ? 'Riwayat aktivitas belum aktif. Jalankan supabase/schema/14_riwayat_dan_lacak.sql di Supabase.' : 'Riwayat belum dapat dimuat.' })
        else setState({ loading: false, entries: activityEntries((data ?? []) as ActivityRow[]), error: '' })
      })
    return () => { cancelled = true }
  }, [orderId, version])

  return <section aria-labelledby="order-activity-title" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
    <h3 id="order-activity-title" className="flex items-center gap-2 text-sm font-semibold text-slate-900"><History aria-hidden="true" className="h-4 w-4 text-slate-400" />Riwayat aktivitas</h3>
    {state.loading ? <p role="status" className="mt-3 text-sm text-slate-500">Memuat riwayat...</p>
      : state.error ? <p className="mt-3 text-sm text-slate-500">{state.error}</p>
      : state.entries.length === 0 ? <p className="mt-3 text-sm text-slate-500">Belum ada aktivitas tercatat. Perubahan baru akan muncul di sini.</p>
      : <ol className="mt-4 space-y-4 border-l border-slate-200 pl-4">
        {state.entries.map((entry, index) => <li key={`${entry.occurredAt}-${index}`} className="relative">
          <span aria-hidden="true" className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-brand-500" />
          <p className="text-sm font-medium text-slate-900">{entry.title}</p>
          <p className="text-xs text-slate-500">{entry.actor} · {time(entry.occurredAt)}</p>
          {entry.details.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-slate-600">{entry.details.map(detail => <li key={detail} className="break-words">{detail}</li>)}</ul>}
        </li>)}
      </ol>}
  </section>
}
