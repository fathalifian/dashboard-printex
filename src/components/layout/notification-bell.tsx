'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Bell } from 'lucide-react'
import { useBoardOrders, useOnlineConnection, BOARD_STAGE_META } from '@/lib/production-board'
import { canAccessPage } from '@/lib/access-control'
import { dueAlerts, type DueAlert } from '@/lib/due-alerts'
import { jakartaDate } from '@/lib/process-metrics'

const TONE: Record<DueAlert['level'], string> = {
  overdue: 'bg-red-50 text-red-700',
  today: 'bg-amber-100 text-amber-700',
  tomorrow: 'bg-slate-100 text-slate-600',
}
const LEVEL_LABEL: Record<DueAlert['level'], string> = { overdue: 'Terlambat', today: 'Tenggat hari ini', tomorrow: 'Tenggat besok' }

/** Orders that are late or due today/tomorrow. A status list, not an inbox: it empties as orders finish. */
export default function NotificationBell() {
  const orders = useBoardOrders()
  const { profile } = useOnlineConnection()
  const [open, setOpen] = useState(false)
  const [today, setToday] = useState('')
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const tick = () => setToday(jakartaDate(new Date()))
    tick()
    const timer = window.setInterval(tick, 60000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!wrapper.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])

  const alerts = useMemo(() => today ? dueAlerts(orders, today) : [], [orders, today])
  const urgent = alerts.filter(alert => alert.level !== 'tomorrow').length
  const openDetail = canAccessPage(profile?.role, '/orders/detail')
  const label = urgent ? `Pengingat tenggat: ${urgent} order perlu perhatian` : 'Pengingat tenggat'

  return <div ref={wrapper} className="relative">
    <button ref={trigger} type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-controls="due-alerts" aria-label={label} title="Pengingat tenggat"
      className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800">
      <Bell aria-hidden="true" className="h-[18px] w-[18px]" />
      {urgent > 0 && <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white">{urgent > 99 ? '99+' : urgent}</span>}
    </button>
    {open && <div id="due-alerts" className="fixed inset-x-4 top-16 z-40 overflow-hidden sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[22rem] rounded-xl border border-slate-200 bg-white shadow-lg">
      <div className="border-b border-slate-100 px-4 py-3">
        <p className="text-sm font-semibold text-slate-900">Pengingat tenggat</p>
        <p className="text-xs text-slate-500">Order terlambat, serta tenggat hari ini dan besok.</p>
      </div>
      {alerts.length === 0
        ? <p className="px-4 py-6 text-center text-sm text-slate-500">Tidak ada order yang mendekati tenggat.</p>
        : <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
          {alerts.slice(0, 30).map(alert => <li key={alert.order.id}>
            <Link href={openDetail ? `/orders/${alert.order.id}` : '/schedule'} onClick={() => setOpen(false)} className="flex items-start justify-between gap-3 px-4 py-2.5 hover:bg-slate-50">
              <span className="min-w-0">
                <span className="block font-mono text-xs font-bold text-brand-700">{alert.order.spk_code}</span>
                <span className="block truncate text-sm text-slate-800">{alert.order.customer.name}</span>
                <span className="block text-xs text-slate-500">{BOARD_STAGE_META[alert.order.board_stage].name}</span>
              </span>
              <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${TONE[alert.level]}`}>{alert.level === 'overdue' ? `${LEVEL_LABEL.overdue} ${alert.days} hari` : LEVEL_LABEL[alert.level]}</span>
            </Link>
          </li>)}
        </ul>}
      {alerts.length > 30 && <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">Menampilkan 30 dari {alerts.length} order.</p>}
    </div>}
  </div>
}
