'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { ChartColumn, Gauge, Hourglass, Info, Route, Settings2, Target, TrendingUp, type LucideIcon } from 'lucide-react'
import { paperLabel, paperOutput, PAPER_WIDTHS } from '@/lib/paper-output'
import { storedPaper } from '@/lib/report-summaries'
import ReportStatus from '@/components/reports/report-status'
import { useDashboard } from '@/components/dashboard/dashboard-context'
import { EmptyState, Panel, Tabs } from '@/components/dashboard/fit'
import KpiTiles from '@/components/dashboard/kpi-tiles'
import FlowStrip from '@/components/dashboard/flow-strip'
import { Donut, TrendChart } from '@/components/dashboard/fit-charts'
import { CapacityEditor, CapacitySummary } from '@/components/dashboard/capacity'
import MetricDetails from '@/components/dashboard/metric-details'
import { BottleneckView, EfficiencyView, ProductivityView } from '@/components/dashboard/efficiency-views'
import { useProductionMetrics, type ProductionMetrics } from '@/components/dashboard/use-production-metrics'
import TeamPerformance from '@/components/dashboard/team-performance'

const icon = 'h-4 w-4 text-brand-600'
const PRINT = [{ label: 'DTF', color: '#bb2026' }, { label: 'Sublim', color: '#64748b' }]
const PAPER_COLORS = { '0.6': '#8b5cf6', '1.2': '#0ea5e9', '1.6': '#10b981', '1.8': '#f43f5e' }
const PAPER = PAPER_WIDTHS.map(width => ({ label: paperLabel(width), color: PAPER_COLORS[width] }))

function OutputPanel() {
  const { output, trend, orders, history, start, end, saved } = useDashboard()
  const [tab, setTab] = useState<'print' | 'paper'>('print')
  const paper = useMemo(() => tab !== 'paper' ? null : saved.enabled ? storedPaper(saved.rows, start, end) : paperOutput(orders, history, start, end), [tab, saved.enabled, saved.rows, orders, history, start, end])
  const empty = paper ? PAPER_WIDTHS.every(width => !paper.totals[width].meter) : !output.dtf.meter && !output.sublim.meter
  return <Panel title="Output" icon={<ChartColumn aria-hidden="true" className={icon} />} className="sm:col-span-2 lg:col-span-7"
    aside={<Tabs label="Jenis output" value={tab} onChange={setTab} items={[{ id: 'print', label: 'Print' }, { id: 'paper', label: 'Kertas' }]} />}>
    {empty ? <EmptyState title="Belum ada output" text="Output tampil setelah ada order yang selesai print pada periode ini." />
      : <div className="grid h-full min-h-0 gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {paper ? <>
          <TrendChart label="Tren output kertas per lebar, meter per hari" series={PAPER} days={paper.trend.map(day => ({ day: day.day, values: PAPER_WIDTHS.map(width => day.values[width].meter) }))} />
          <Donut label="Komposisi output kertas" segments={PAPER_WIDTHS.map((width, index) => ({ ...PAPER[index], value: paper.totals[width].meter }))} />
        </> : <>
          <TrendChart label="Tren output print, meter per hari" series={PRINT} days={trend.map(day => ({ day: day.day, values: [day.dtf.meter, day.sublim.meter] }))} />
          <Donut label="Komposisi output print" segments={[{ ...PRINT[0], value: output.dtf.meter }, { ...PRINT[1], value: output.sublim.meter }]} />
        </>}
      </div>}
  </Panel>
}

type MetricView = 'capacity' | 'productivity' | 'efficiency' | 'bottleneck'
const button = 'flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200'

/** Capacity, productivity, efficiency and bottleneck side by side, each in its own panel. */
function MetricPanels({ metrics }: { metrics: ProductionMetrics }) {
  const [details, setDetails] = useState<MetricView | null>(null)
  const [editing, setEditing] = useState(false)
  const { capacity } = metrics
  const panel = (view: MetricView, title: string, Icon: LucideIcon, body: ReactNode, action?: ReactNode) =>
    <Panel title={title} icon={<Icon aria-hidden="true" className={icon} />} className="lg:col-span-6 xl:col-span-3" bodyClassName="px-3.5 py-3"
      aside={<div className="flex items-center gap-1.5">
        <button type="button" onClick={() => setDetails(view)} aria-label={`Rincian ${title}`} title="Rincian perhitungan" className={`${button} text-brand-700 hover:bg-brand-50`}><Info aria-hidden="true" className="h-4 w-4" /></button>
        {action}
      </div>}>{body}</Panel>
  return <>
    {panel('capacity', 'Kapasitas', Gauge, <CapacitySummary capacity={capacity} />,
      capacity.canEdit && <button type="button" onClick={() => setEditing(true)} aria-label="Atur mesin dan waktu kerja" title="Atur mesin & waktu kerja" className={`${button} text-slate-600 hover:bg-slate-50`}><Settings2 aria-hidden="true" className="h-3.5 w-3.5" /></button>)}
    {panel('productivity', 'Produktivitas', TrendingUp, <ProductivityView metrics={metrics} />)}
    {panel('efficiency', 'Efisiensi', Target, <EfficiencyView metrics={metrics} />)}
    {panel('bottleneck', 'Bottleneck', Hourglass, <BottleneckView metrics={metrics} />)}
    {details && <MetricDetails metrics={metrics} initialView={details} onClose={() => setDetails(null)} />}
    {editing && <CapacityEditor onClose={() => setEditing(false)} onSaved={() => { capacity.reloadSettings(); metrics.reload() }} />}
  </>
}

export default function DashboardPage() {
  const dashboard = useDashboard()
  const { saved, ready, message, overdue } = dashboard
  const metrics = useProductionMetrics(dashboard.paperWidth)
  if (!ready) return <div className="flex flex-1 flex-col gap-3">
    {saved.enabled && saved.error && <ReportStatus report={saved} />}
    <p role="status" className="flex flex-1 items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">{message}</p>
  </div>
  return <div className="flex flex-1 flex-col gap-3">
    <KpiTiles output={dashboard.output} pending={dashboard.pendingOrders.length} overdue={overdue.length} efficiency={metrics.capacity.result.system.efficiency} labor={metrics.recorded ? metrics.labor?.perManHour ?? null : undefined} laborGrowth={metrics.growth.perManHour} />
    {/* Three rows fill the screen; each keeps the height its content needs, so only a low window scrolls. */}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12 xl:min-h-0 xl:flex-[1_0_42rem] xl:grid-rows-[9.25rem_minmax(17.25rem,1fr)_minmax(14rem,1.25fr)]">
      <Panel title="Alur produksi" icon={<Route aria-hidden="true" className={icon} />} className="sm:col-span-2 lg:col-span-12" bodyClassName="p-1.5">
        <FlowStrip bottleneck={metrics.bottleneckStage} />
      </Panel>
      <MetricPanels metrics={metrics} />
      <OutputPanel />
      <TeamPerformance className="sm:col-span-2 lg:col-span-5" />
    </div>
  </div>
}
