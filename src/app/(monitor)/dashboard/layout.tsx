'use client'

import Link from 'next/link'
import Image from 'next/image'
import { useState } from 'react'
import { Archive, ChartNoAxesCombined, ChevronDown, ClipboardList, Columns3, Palette, PlusCircle, Settings, SlidersHorizontal } from 'lucide-react'
import { useOnlineConnection } from '@/lib/production-board'
import { canAccessPage, canManageOrders } from '@/lib/access-control'
import Header from '@/components/layout/header'
import OnlineStatus from '@/components/layout/online-status'
import CustomerServiceProvider from '@/components/layout/customer-service-provider'
import RoomNavigation from '@/components/layout/room-navigation'
import styles from '@/components/layout/workspace.module.css'
import DateRangeFilter from '@/components/ui/date-range-filter'
import { DashboardProvider, useDashboard } from '@/components/dashboard/dashboard-context'
import type { ProductivityPaperWidth } from '@/lib/productivity'

const PAGES = [
  { name: 'Board Produksi', short: 'Board', href: '/schedule', icon: Columns3 },
  { name: 'Laporan Proses', short: 'Laporan', href: '/reports', icon: ChartNoAxesCombined },
  { name: 'Semua Order', short: 'Order', href: '/orders', icon: ClipboardList },
  { name: 'Laporan Arsip', short: 'Arsip', href: '/archives', icon: Archive },
]

function Brand() {
  const { profile } = useOnlineConnection()
  return <div className="flex min-w-0 items-center gap-2 min-[1440px]:gap-4">
    <Link href="/dashboard" aria-label="Dashboard Printex" className="flex shrink-0 items-center gap-2.5">
      <Image src="/printex-brand.jpeg" alt="Logo Printex" width={36} height={36} sizes="36px" loading="eager" className="rounded-lg" />
      <span className="hidden leading-tight sm:block"><span className="block text-sm font-bold tracking-wide text-slate-900">PRINTEX</span><span className="block text-[11px] font-semibold tracking-wider text-brand-600">DASHBOARD</span></span>
    </Link>
    {/* Short labels next to the icons on wide screens so the pages are recognisable without hovering. */}
    <nav aria-label="Halaman lain" className="flex items-center border-l border-slate-200 pl-2 min-[1440px]:gap-1 min-[1440px]:pl-3">
      {PAGES.filter(page => canAccessPage(profile?.role, page.href)).map(page => <Link key={page.href} href={page.href} title={page.name} aria-label={page.name}
        className="flex h-9 min-w-8 items-center justify-center gap-1.5 rounded-xl px-1.5 min-[1440px]:min-w-9 min-[1440px]:px-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"><page.icon aria-hidden="true" className="h-[18px] w-[18px] shrink-0" /><span className="hidden text-xs font-semibold min-[1800px]:inline">{page.short}</span></Link>)}
    </nav>
  </div>
}

const WIDTH_LABEL = { all: 'Semua lebar', '1.2': '1,2 m', '1.6': '1,6 m', '1.8': '1,8 m' } as const

// On phones the period and paper width fold behind one "Filter" button; the filter stays mounted so the data range keeps applying.
function Toolbar() {
  const { range, setRange, start, end, connection, paperWidth, setPaperWidth } = useDashboard()
  const [open, setOpen] = useState(false)
  const period = range.period === 'today' ? 'Hari ini' : 'Rentang tanggal'
  return <>
    <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-controls="dashboard-filters"
      className="inline-flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 md:hidden">
      <SlidersHorizontal aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500" />
      <span className="truncate">{period} · {WIDTH_LABEL[paperWidth]}</span>
      <ChevronDown aria-hidden="true" className={`ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    <div id="dashboard-filters" className={`${open ? 'flex' : 'hidden'} order-last w-full md:order-none flex-wrap items-end gap-3 rounded-xl border border-slate-200 p-3 md:flex md:w-auto md:border-0 md:p-0`}>
      <DateRangeFilter value={{ ...range, start, end }} onChange={setRange} />
      <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">Lebar
        <select value={paperWidth} onChange={event => setPaperWidth(event.target.value as ProductivityPaperWidth)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-700">
          <option value="all">Semua</option>
          {(['1.2', '1.6', '1.8'] as const).map(width => <option key={width} value={width}>{width.replace('.', ',')} m</option>)}
        </select>
      </label>
    </div>
    {canManageOrders(connection.profile?.role) && <>
      <Link href="/orders/new/desain" title="Tambah Design: order yang belum punya desain" className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50"><Palette aria-hidden="true" className="h-4 w-4" /><span className="sr-only min-[400px]:max-md:not-sr-only min-[1700px]:not-sr-only">Tambah Design</span></Link>
      <Link href="/orders/new" title="Tambah Order: order yang sudah punya desain" className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50"><PlusCircle aria-hidden="true" className="h-4 w-4" /><span><span className="hidden min-[400px]:inline">Tambah </span>Order</span></Link>
    </>}
  </>
}

function AdminButton() {
  const { profile } = useOnlineConnection()
  if (!canAccessPage(profile?.role, '/admin')) return null
  return <Link href="/admin" title="Pusat Admin" aria-label="Pusat Admin" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white transition-colors hover:bg-brand-700"><Settings aria-hidden="true" className="h-[18px] w-[18px]" /></Link>
}

// The dashboard has its own full-screen page (like Pusat Admin) without the workspace sidebar.
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const connection = useOnlineConnection()
  return <><RoomNavigation /><CustomerServiceProvider key={connection.profile?.id}><DashboardProvider>
    <div className={`${styles.shell} flex h-dvh flex-col overflow-hidden bg-[var(--background)]`}>
      <a href="#main-content" className={styles.skipLink}>Langsung ke konten</a>
      <Header leading={<Brand />} toolbar={<Toolbar />} actions={<AdminButton />} />
      {/* One fixed screen from laptop width up; smaller screens scroll vertically. */}
      <main id="main-content" tabIndex={-1} className={`${styles.fit} flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-4 lg:overflow-hidden`}>
        <OnlineStatus className="lg:h-full lg:min-h-0">{children}</OnlineStatus>
      </main>
    </div>
  </DashboardProvider></CustomerServiceProvider></>
}
