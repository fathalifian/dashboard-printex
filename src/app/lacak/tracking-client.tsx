'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import Image from 'next/image'
import {
  AlertTriangle, CheckCircle2, ClipboardList, Clock, CreditCard, Layers, MessageCircle, Moon, PackageCheck, Palette, Printer,
  Search, Sun, type LucideIcon,
} from 'lucide-react'
import {
  formatTrackingDate, formatTrackingDateTime, isTrackingQueryValid, normalizeTrackingQuery, trackingOverdue,
  trackingProgress, trackingStageDescription, trackingStageLabel, type TrackedOrder, type TrackedStage,
} from '@/lib/order-tracking'
import { cn } from '@/lib/utils'

const STAGE_ICONS: Record<string, LucideIcon> = {
  DESIGN: Palette,
  DESIGN_DONE: CreditCard,
  SPK: ClipboardList,
  PRINTING: Printer,
  PRESS: Layers,
  DONE: PackageCheck,
  ARCHIVE: CheckCircle2,
}

type LookupState =
  | { kind: 'idle' }
  | { kind: 'loading'; query: string }
  | { kind: 'error'; message: string }
  | { kind: 'done'; query: string; orders: TrackedOrder[] }

function subscribeToTheme(onChange: () => void) {
  window.addEventListener('theme-change', onChange)
  return () => window.removeEventListener('theme-change', onChange)
}

function getTheme() {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeToTheme, getTheme, () => 'light')
  const isDark = theme === 'dark'

  function toggleTheme() {
    const nextTheme = isDark ? 'light' : 'dark'
    document.documentElement.classList.toggle('dark', nextTheme === 'dark')
    document.documentElement.dataset.theme = nextTheme
    try { localStorage.setItem('printex-theme', nextTheme) } catch { /* Theme still works when storage is unavailable. */ }
    window.dispatchEvent(new Event('theme-change'))
  }

  return (
    <button
      suppressHydrationWarning
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
      title={isDark ? 'Mode terang' : 'Mode gelap'}
      className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800"
    >
      {isDark ? <Sun className="h-[18px] w-[18px] text-amber-400" /> : <Moon className="h-[18px] w-[18px]" />}
    </button>
  )
}

function ContactButton({ url, className }: { url: string; className?: string }) {
  return <a href={url} target="_blank" rel="noopener noreferrer" className={cn('inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 transition-colors hover:bg-emerald-100', className)}>
    <MessageCircle aria-hidden="true" className="h-4 w-4" />Chat WhatsApp Printex
  </a>
}

export default function TrackingClient({ contactUrl = null }: { contactUrl?: string | null }) {
  const [input, setInput] = useState('')
  const [state, setState] = useState<LookupState>({ kind: 'idle' })
  const latestRequest = useRef(0)

  const search = useCallback(async (raw: string) => {
    const query = normalizeTrackingQuery(raw)
    setInput(query)
    if (!isTrackingQueryValid(query)) {
      setState({ kind: 'error', message: 'Masukkan nomor order (SPK) minimal 4 karakter.' })
      return
    }
    // The address bar keeps the SPK so the page can be shared or reopened as a direct link.
    const url = new URL(window.location.href)
    url.searchParams.set('spk', query)
    window.history.replaceState(null, '', url)
    const request = ++latestRequest.current
    setState({ kind: 'loading', query })
    try {
      const response = await fetch(`/api/lacak?spk=${encodeURIComponent(query)}`, { cache: 'no-store' })
      const body = await response.json().catch(() => ({})) as { orders?: TrackedOrder[]; error?: string }
      if (request !== latestRequest.current) return
      if (!response.ok) {
        setState({ kind: 'error', message: body.error || 'Pencarian gagal. Periksa koneksi lalu coba lagi.' })
        return
      }
      setState({ kind: 'done', query, orders: body.orders ?? [] })
    } catch {
      if (request === latestRequest.current) setState({ kind: 'error', message: 'Pencarian gagal. Periksa koneksi lalu coba lagi.' })
    }
  }, [])

  // A link such as /lacak?spk=SPK-1100 (sent from the order page) opens the result directly.
  useEffect(() => {
    const spk = new URLSearchParams(window.location.search).get('spk')
    if (!spk) return
    // Started from a timer callback so the effect itself never sets state synchronously.
    const timer = window.setTimeout(() => void search(spk), 0)
    return () => window.clearTimeout(timer)
  }, [search])

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void search(input)
  }

  return (
    <div className="min-h-dvh bg-[var(--background)]">
      <header className="sticky top-0 z-10 border-b border-[var(--line)] bg-[var(--panel)]/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <Image src="/printex-brand.jpeg" alt="Logo Printex" width={36} height={36} sizes="36px" loading="eager" className="h-9 w-9 shrink-0 rounded-[10px] object-contain" />
            <div className="min-w-0 leading-tight">
              <p className="text-[15px] font-bold tracking-[0.13em] text-[var(--accent)]">PRINTEX</p>
              <p className="truncate text-[10px] font-semibold tracking-[0.075em] text-[var(--muted)]">LACAK ORDER</p>
            </div>
          </div>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:py-10">
        <section aria-labelledby="lacak-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h1 id="lacak-title" className="text-2xl font-semibold tracking-tight text-slate-900">Lacak Pesanan Anda</h1>
          <p className="mt-1 text-sm text-slate-500">Lihat tahap produksi pesanan Anda tanpa perlu menghubungi Printex. Masukkan nomor order (SPK) yang tertera pada pesanan Anda.</p>

          <form onSubmit={lookup} role="search" className="mt-5 flex flex-col gap-3 sm:flex-row">
            <label htmlFor="track-query" className="sr-only">Nomor order (SPK)</label>
            <div className="relative min-w-0 flex-1">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4">
                <Search className="h-5 w-5 text-slate-400" aria-hidden="true" />
              </div>
              <input
                id="track-query"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                value={input}
                onChange={event => setInput(event.target.value)}
                placeholder="Contoh: SPK-1100"
                maxLength={40}
                className="block w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-11 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
            <button
              type="submit"
              disabled={state.kind === 'loading'}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-60"
            >
              {state.kind === 'loading' ? 'Mencari...' : 'Lacak Order'}
            </button>
          </form>
          <p className="mt-3 text-xs text-slate-400">Nomor order tidak membedakan huruf besar dan kecil.</p>
          {contactUrl && <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-4 text-sm text-slate-500">Butuh bantuan?<ContactButton url={contactUrl} className="px-3 py-1.5" /></p>}
        </section>

        <div aria-live="polite" className="space-y-5">
          {state.kind === 'loading' && <LoadingCard />}

          {state.kind === 'error' && (
            <div role="alert" className="flex items-start gap-3 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm text-brand-700">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <p>{state.message}</p>
            </div>
          )}

          {state.kind === 'done' && state.orders.length === 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
              <Search className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold text-slate-900">Pesanan tidak ditemukan</h2>
              <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">
                Periksa kembali nomor order (SPK) pada pesanan Anda. Jika masih belum muncul, hubungi customer service Printex.
              </p>
              {contactUrl && <ContactButton url={contactUrl} className="mt-4" />}
            </section>
          )}

          {state.kind === 'done' && state.orders.length > 0 && (
            <>
              <p className="text-sm text-slate-500">{state.orders.length} pesanan ditemukan untuk <span className="font-medium text-slate-800">{state.query}</span></p>
              {state.orders.map(order => <OrderCard key={order.spkCode} order={order} />)}
            </>
          )}
        </div>
      </main>
    </div>
  )
}

function LoadingCard() {
  return (
    <section className="animate-pulse rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-label="Memuat pesanan">
      <div className="h-6 w-40 rounded bg-slate-200" />
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map(item => <div key={item} className="h-16 rounded-xl bg-slate-100" />)}
      </div>
      <div className="mt-6 space-y-4">
        {[0, 1, 2].map(item => <div key={item} className="h-10 rounded bg-slate-100" />)}
      </div>
    </section>
  )
}

function OrderCard({ order }: { order: TrackedOrder }) {
  const overdue = trackingOverdue(order)
  const progress = trackingProgress(order)
  const current = order.stages.find(stage => stage.status === 'current')
  const finished = order.archived || order.finalized
  const currentLabel = trackingStageLabel(order.currentStep, order.productionType)
  const visibleStages = order.stages.filter(stage => stage.status !== 'skipped')

  return (
    <article aria-labelledby={`order-${order.spkCode}`} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Kode SPK</p>
          <h2 id={`order-${order.spkCode}`} className="mt-1 break-all text-xl font-semibold tracking-tight text-slate-900">{order.spkCode}</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {/* Known once the SPK is issued. */}
            {order.productionType && <Chip>{order.productionType === 'DTF' ? 'DTF' : 'Sublim'}</Chip>}
            {order.paperWidth ? <Chip>Lebar {String(order.paperWidth).replace('.', ',')} m</Chip> : null}
          </div>
        </div>
        <StatusPill order={order} overdue={overdue} finished={finished} currentLabel={currentLabel} />
      </div>

      <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-4 sm:p-6">
        <Metric label="Tahap sekarang" value={finished ? 'Selesai' : currentLabel} />
        <Metric label="Meter" value={order.productionType ? `${Number(order.meter).toLocaleString('id-ID', { maximumFractionDigits: 2 })} m` : 'Belum ditentukan'} />
        <Metric label="Tanggal order" value={formatTrackingDate(order.orderDate)} />
        <Metric label="Estimasi selesai" value={formatTrackingDate(order.dueAt)} tone={overdue ? 'alert' : 'default'} />
      </div>

      <div className="px-5 sm:px-6">
        <div className="flex items-center justify-between text-xs font-medium text-slate-500">
          <span>Progres produksi</span>
          <span className="tabular-nums text-slate-700">{progress}%</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Progres produksi" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div className={cn('h-full rounded-full transition-[width] duration-500', finished ? 'bg-emerald-500' : 'bg-brand-600')} style={{ width: `${progress}%` }} />
        </div>
      </div>

      <ol className="space-y-0 p-5 sm:p-6" aria-label="Riwayat tahap produksi">
        {visibleStages.map((stage, index) => (
          <StageRow
            key={stage.code}
            stage={stage}
            productionType={order.productionType}
            isLast={index === visibleStages.length - 1}
          />
        ))}
      </ol>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-500 sm:px-6">
        {current && <span>Tahap aktif sejak {formatTrackingDateTime(current.enteredAt) || '-'}</span>}
        <span>Diperbarui {formatTrackingDateTime(order.updatedAt) || '-'}</span>
      </div>
    </article>
  )
}

function StageRow({ stage, productionType, isLast }: { stage: TrackedStage; productionType: string; isLast: boolean }) {
  const Icon = STAGE_ICONS[stage.code] ?? ClipboardList
  const done = stage.status === 'done'
  const isCurrent = stage.status === 'current'
  const finishedStage = stage.code === 'ARCHIVE' && isCurrent
  const label = trackingStageLabel(stage.code, productionType)
  const description = trackingStageDescription(stage.code, productionType)
  const pending = stage.status === 'pending'

  return (
    <li className="relative flex gap-4 pb-6 last:pb-0" aria-current={isCurrent ? 'step' : undefined}>
      {!isLast && <span aria-hidden="true" className={cn('absolute left-[17px] top-9 bottom-0 w-0.5 rounded-full', done ? 'bg-emerald-300' : 'bg-slate-200')} />}
      <span className={cn(
        'relative z-[1] flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2',
        done && 'border-emerald-500 bg-emerald-500 text-white',
        isCurrent && 'border-brand-600 bg-brand-600 text-white shadow-[0_0_0_4px_rgba(187,32,38,0.15)]',
        pending && 'border-slate-200 bg-white text-slate-400',
      )}>
        {done ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <Icon className="h-4 w-4" aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className={cn('text-sm font-semibold', isCurrent ? 'text-brand-700' : done ? 'text-slate-900' : 'text-slate-400')}>{label}</p>
          {isCurrent && <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700">{finishedStage ? 'Selesai' : 'Sedang berjalan'}</span>}
        </div>
        <p className={cn('mt-0.5 text-xs', pending ? 'text-slate-400' : 'text-slate-500')}>{description}</p>
        {stage.enteredAt && !pending && (
          <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-400"><Clock className="h-3 w-3" aria-hidden="true" />{formatTrackingDateTime(stage.enteredAt)}</p>
        )}
      </div>
    </li>
  )
}

function StatusPill({ order, overdue, finished, currentLabel }: { order: TrackedOrder; overdue: boolean; finished: boolean; currentLabel: string }) {
  if (finished) return <Pill tone="success" icon={<PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />}>Sudah diterima customer</Pill>
  if (order.orderState === 'completed') return <Pill tone="success" icon={<CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}>Pesanan selesai</Pill>
  if (overdue) return <Pill tone="alert" icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}>Melewati estimasi</Pill>
  return <Pill tone="info">{currentLabel}</Pill>
}

function Pill({ tone, icon, children }: { tone: 'success' | 'alert' | 'info'; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cn(
      'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold',
      tone === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-700',
      tone === 'alert' && 'border-brand-600 bg-brand-600 text-white',
      tone === 'info' && 'border-slate-200 bg-slate-50 text-slate-700',
    )}>
      {icon}
      {children}
    </span>
  )
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-600">{children}</span>
}

function Metric({ label, value, tone = 'default' }: { label: string; value: string; tone?: 'default' | 'alert' }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
      <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className={cn('mt-1 truncate text-sm font-semibold', tone === 'alert' ? 'text-brand-600' : 'text-slate-900')}>{value}</p>
    </div>
  )
}
