'use client'

import { useMemo } from 'react'
import { FileText, Layers, PenTool, Printer, Trophy, type LucideIcon } from 'lucide-react'
import { createTeamPerformance, performanceBars } from '@/lib/team-performance'
import { useDashboard } from './dashboard-context'
import { Panel, Tip } from './fit'

const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
const date = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('id-ID', { weekday: 'short', timeZone: 'UTC' })
const noon = (day: string) => new Date(day + 'T12:00:00Z')
type Bar = { label: string; count: number; muted: boolean }
const CAPTION = { recent: '7 hari terakhir', day: 'Per hari', week: 'Per minggu' }
// Text, chart and total line up in every row and in the axis below them; on phones the chart takes its own line.
const ROW = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-3.5 sm:grid-cols-[minmax(0,12.5rem)_minmax(0,1fr)_6.75rem]'

function Team({ icon: Icon, name, detail, unit, count, bars, peak }: { icon: LucideIcon; name: string; detail: string; unit: string; count: number; bars: Bar[]; peak: number }) {
  return <li className={`${ROW} min-h-0 flex-1 items-center gap-y-2 py-2.5 lg:py-0`}>
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><Icon aria-hidden="true" className="h-4 w-4" /></span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold leading-tight text-slate-900">{name}</p>
        <p className="truncate text-xs leading-tight text-slate-500">{detail}</p>
      </div>
    </div>
    <div role="img" aria-label={`${name}: ${bars.map(bar => `${bar.label} ${bar.count} ${unit}`).join(', ')}`} className="order-last col-span-2 flex h-12 min-h-0 border-b border-slate-200 sm:order-none sm:col-span-1 lg:h-[calc(100%-0.375rem)] lg:max-h-24 lg:self-end">
      {bars.map(bar => <span key={bar.label} className="group relative flex min-w-0 flex-1 items-end justify-center px-px hover:bg-slate-100">
        {bar.count > 0 && <span className={`w-full max-w-6 rounded-t ${bar.muted ? 'bg-slate-400' : 'bg-brand-600'}`} style={{ height: `${Math.max(4, bar.count / peak * 92)}%` }} />}
        <Tip><span className="block whitespace-nowrap font-semibold text-slate-900">{bar.label}</span><span className="block whitespace-nowrap">{number.format(bar.count)} {unit}</span></Tip>
      </span>)}
    </div>
    <p className="flex items-baseline gap-1.5 justify-self-end"><strong className="text-[clamp(1.25rem,3.6vh,1.875rem)] font-semibold leading-none tracking-tight tabular-nums text-slate-900">{number.format(count)}</strong><span className="w-11 text-sm text-slate-500">{unit}</span></p>
  </li>
}

/** Finished work per team in the chosen period, with the course of it per day or week. All rows share one scale. */
export default function TeamPerformance({ className }: { className: string }) {
  const { orders, history, start, end, connection } = useDashboard()
  const { total, unit, bars, parts, peak } = useMemo(() => {
    const work = createTeamPerformance(orders, history), { unit, bars } = performanceBars(start, end)
    const parts = bars.map(work)
    return { total: work({ start, end }), unit, bars, parts, peak: Math.max(1, ...parts.flatMap(part => [part.designer.count, part.customerService.count, part.sublim.count, part.press.count])) }
  }, [orders, history, start, end])
  // A longer period arrives after the page itself; until then its totals would be too low.
  const loading = !connection.dataRange || connection.dataRange.start > bars[0].start
  const labels = bars.map(bar => bar.start === bar.end ? date.format(noon(bar.start)) : `${date.format(noon(bar.start))} – ${date.format(noon(bar.end))}`)
  const row = (team: 'designer' | 'customerService' | 'sublim' | 'press') => ({ peak, count: total[team].count, bars: parts.map((part, index) => ({ label: labels[index], count: part[team].count, muted: bars[index].end < start })) })
  const { sublim, dtf, press } = total
  return <Panel title="Performa" icon={<Trophy aria-hidden="true" className="h-4 w-4 text-brand-600" />} className={className} bodyClassName="flex flex-col"
    aside={<span role="status" className="text-xs text-slate-500">{loading ? 'Menghitung...' : CAPTION[unit]}</span>}>
    <ul aria-busy={loading} className={`flex min-h-0 flex-1 flex-col divide-y divide-slate-100 ${loading ? 'invisible' : ''}`}>
      <Team icon={PenTool} name="Designer" detail="Desain selesai" unit="desain" {...row('designer')} />
      <Team icon={FileText} name="Customer Service" detail="SPK diterbitkan" unit="SPK" {...row('customerService')} />
      <Team icon={Printer} name="Operator Sublim" detail={`${number.format(sublim.meter)} m selesai${dtf.count ? ` · DTF ${dtf.count}` : ''}`} unit="order" {...row('sublim')} />
      <Team icon={Layers} name="Operator Press" detail={`${number.format(press.meter)} m selesai`} unit="order" {...row('press')} />
    </ul>
    <div aria-hidden="true" className={`${ROW} shrink-0 pb-1.5 pt-0.5 text-[10px] leading-tight text-slate-500`}>
      <div className="col-span-2 flex sm:col-span-1 sm:col-start-2">
        {unit === 'recent' ? bars.map(bar => <span key={bar.start} className={`flex-1 text-center ${bar.end < start ? '' : 'font-semibold text-slate-900'}`}>{weekday.format(noon(bar.start))}</span>)
          : <><span>{date.format(noon(start))}</span><span className="ml-auto">{date.format(noon(end))}</span></>}
      </div>
    </div>
  </Panel>
}
