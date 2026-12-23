'use client'

import { useMemo } from 'react'
import { FileText, Layers, PenTool, Printer, Trophy, type LucideIcon } from 'lucide-react'
import { teamPerformance } from '@/lib/team-performance'
import { useDashboard } from './dashboard-context'
import { Panel } from './fit'

const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })

function Team({ icon: Icon, name, work, unit, count, detail }: { icon: LucideIcon; name: string; work: string; unit: string; count: number; detail?: string }) {
  return <li className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3.5 lg:min-h-0">
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><Icon aria-hidden="true" className="h-4 w-4" /></span>
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-semibold leading-tight text-slate-900">{name}</p>
      <p className="truncate text-xs leading-tight text-slate-500">{work}{detail && ` · ${detail}`}</p>
    </div>
    <p className="flex shrink-0 items-baseline gap-1.5"><strong className="text-[clamp(1.25rem,3.6vh,1.875rem)] font-semibold leading-none tracking-tight tabular-nums text-slate-900">{number.format(count)}</strong><span className="w-11 text-sm text-slate-500">{unit}</span></p>
  </li>
}

/** Finished work per team in the chosen period. */
export default function TeamPerformance({ className }: { className: string }) {
  const { orders, history, start, end } = useDashboard()
  const { designer, customerService, sublim, dtf, press } = useMemo(() => teamPerformance(orders, history, start, end), [orders, history, start, end])
  return <Panel title="Performa" icon={<Trophy aria-hidden="true" className="h-4 w-4 text-brand-600" />} className={className} bodyClassName="">
    <ul className="flex h-full flex-col divide-y divide-slate-100">
      <Team icon={PenTool} name="Designer" work="Desain selesai" unit="desain" count={designer.count} />
      <Team icon={FileText} name="Customer Service" work="SPK diterbitkan" unit="SPK" count={customerService.count} />
      <Team icon={Printer} name="Operator Sublim" work="Selesai" unit="order" count={sublim.count} detail={[`${number.format(sublim.meter)} m`, dtf.count && `DTF ${dtf.count} order`].filter(Boolean).join(' · ')} />
      <Team icon={Layers} name="Operator Press" work="Selesai" unit="order" count={press.count} detail={`${number.format(press.meter)} m`} />
    </ul>
  </Panel>
}
