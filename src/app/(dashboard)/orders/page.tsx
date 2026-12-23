'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import IntentLink from '@/components/ui/intent-link'
import { Palette, Search, PlusCircle, AlertTriangle, Eye, Pencil, Trash2, X } from 'lucide-react'
import { StatusBadge } from '@/components/ui/badges'
import { formatDueDate, isOverdue } from '@/lib/utils'
import { deleteOrder, useBoardOrders, useProcessHistory } from '@/lib/production-board'
import { DESIGN_STATUS_LABEL, jakartaDate } from '@/lib/process-metrics'
import { longestPendingOrders } from '@/lib/pending-orders'

const FILTERS = [
  { label: 'Semua', value: 'all' },
  { label: 'Proses Desain', value: 'DESIGN' },
  { label: 'Menunggu Pembayaran', value: 'DESIGN_DONE' },
  { label: 'Penerbitan SPK', value: 'SPK' },
  { label: 'Proses Sublim', value: 'PRINTING' },
  { label: 'Proses Press', value: 'PRESS' },
  { label: 'Order Selesai', value: 'DONE' },
  { label: 'Terlambat', value: 'overdue' },
  { label: 'Tenggat hari ini', value: 'today' },
  { label: 'Terlama', value: 'longest' },
]

// Fixed widths: the columns stay in place whichever orders a filter shows. The file title takes the rest.
const COLUMNS = [
  { label: 'Kode SPK', width: 'w-40 min-[1600px]:w-[12%]' },
  { label: 'Judul File', width: '' },
  { label: 'Customer', width: 'w-[13%] min-[1600px]:w-[16%]' },
  { label: 'Proses Sekarang', width: 'w-48 min-[1600px]:w-[15%]' },
  { label: 'Jenis', width: 'w-20 min-[1600px]:w-[9%]' },
  { label: 'Meter', width: 'w-22 min-[1600px]:w-[8%]' },
  { label: 'Tenggat', width: 'w-26 min-[1600px]:w-[9%]' },
  { label: 'Aksi', width: 'w-36 min-[1600px]:w-[10%]' },
]

function duration(ms: number) {
  const hours = Math.floor(ms / 3600000)
  if (hours >= 24) return `${Math.floor(hours / 24)} hari ${hours % 24} jam`
  return hours ? `${hours} jam` : `${Math.floor(ms / 60000)} menit`
}

export default function OrdersPage() {
  const [search, setSearch] = useState('')
  // The production flow on the dashboard opens this page on one stage.
  const stage = useSearchParams().get('tahap')
  const [activeFilter, setActiveFilter] = useState(() => FILTERS.find(filter => filter.value === stage)?.value ?? 'all')
  const orders = useBoardOrders(), history = useProcessHistory()
  const [now] = useState(() => new Date())
  // The five orders waiting longest in their current stage, longest first.
  const waiting = useMemo(() => new Map(longestPendingOrders(orders.filter(order => order.order_state !== 'completed' && order.order_state !== 'cancelled'), history, now).map(item => [item.order.id, item.milliseconds])), [orders, history, now])
  const isLate = (order: typeof orders[number]) => isOverdue(order.due_at, order.order_state)
  const isDueToday = (order: typeof orders[number]) => order.order_state !== 'completed' && order.due_at === jakartaDate(now)
  const counts: Record<string, number> = { overdue: orders.filter(isLate).length, today: orders.filter(isDueToday).length }
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const pendingDelete = orders.find((order) => order.id === pendingDeleteId) ?? null

  const filtered = orders.filter(order => {
    const matchesSearch = !search.trim() ||
      order.spk_code.toLowerCase().includes(search.toLowerCase()) ||
      order.customer.name.toLowerCase().includes(search.toLowerCase()) ||
      !!order.file_title?.toLowerCase().includes(search.toLowerCase())

    const matchesFilter =
      activeFilter === 'all' ||
      (activeFilter === 'overdue' && isLate(order)) ||
      (activeFilter === 'today' && isDueToday(order)) ||
      (activeFilter === 'longest' && waiting.has(order.id)) ||
      order.current_step.code === activeFilter

    return matchesSearch && matchesFilter
  })
  if (activeFilter === 'longest') filtered.sort((a, b) => waiting.get(b.id)! - waiting.get(a.id)!)

  async function confirmDelete() {
    if (!pendingDeleteId) return
    try { await deleteOrder(pendingDeleteId); setPendingDeleteId(null) } catch { /* Connection banner displays the error. */ }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-sm text-slate-400 mt-0.5">{orders.length} order belum diarsipkan · <Link href="/archives" className="text-brand-600">Lihat arsip</Link></p>
        </div>
        <div className="flex flex-wrap gap-2">
        <Link href="/orders/new/desain" className="inline-flex items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-700 transition-colors hover:bg-brand-50"><Palette aria-hidden="true" className="h-4 w-4" />Tambah Design</Link>
        <Link
          href="/orders/new"
          className="inline-flex items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-700 transition-colors hover:bg-brand-50"
        >
          <PlusCircle className="h-4 w-4" />
          Tambah Order
        </Link>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4">
          <Search className="h-5 w-5 text-slate-400" />
        </div>
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Cari SPK / Nama Customer / Judul File..."
          className="block w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-11 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
        />
      </div>

      {/* Filter Chips */}
      <div className="flex gap-2 flex-wrap">
        {FILTERS.map(filter => (
          <button
            key={filter.value}
            onClick={() => setActiveFilter(filter.value)}
            aria-pressed={activeFilter === filter.value}
            className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
              activeFilter === filter.value
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {filter.label}
            {counts[filter.value] !== undefined && (
              <span className="ml-1.5 text-xs">({counts[filter.value]})</span>
            )}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[66rem] table-fixed divide-y divide-slate-100">
            <thead className="bg-slate-50">
              <tr>
                {COLUMNS.map(column => <th key={column.label} className={`${column.width} px-3 first:pl-5 last:pr-5 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 ${column.label === 'Aksi' ? 'text-right' : 'text-left'}`}>{column.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length} className="px-4 py-12 text-center text-sm text-slate-400">
                    {search || activeFilter !== 'all' ? 'Order tidak ditemukan dengan filter ini.' : 'Belum ada order.'}
                  </td>
                </tr>
              ) : filtered.map(order => {
                const overdue = isOverdue(order.due_at, order.order_state)
                return (
                  <tr
                    key={order.id}
                    className={`hover:bg-slate-50 transition-colors `}
                  >
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5">
                      <div className="flex items-center gap-2">
                        {overdue && order.order_state !== 'completed' && (
                          <AlertTriangle className="h-3.5 w-3.5 text-red-500 flex-shrink-0" />
                        )}
                        <IntentLink href={`/orders/${order.id}?from=orders`} className="whitespace-nowrap font-mono text-sm font-semibold text-slate-900 hover:underline">{order.spk_code}</IntentLink>
                      </div>
                    </td>
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5">
                      <p title={order.file_title ?? undefined} className="line-clamp-2 break-words text-sm font-medium text-slate-900">{order.file_title || '—'}</p>
                    </td>
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5">
                      <p title={order.customer.name} className="line-clamp-2 break-words text-sm text-slate-700">{order.customer.name}</p>
                      <p className="truncate text-xs text-slate-500">{order.customer.phone}</p>
                    </td>
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5">
                      <StatusBadge
                        stepName={order.board_stage === 'design' ? `Desain · ${DESIGN_STATUS_LABEL[order.design_status]}` : order.current_step.name}
                        size="sm"
                      />
                      {activeFilter === 'longest' && <p className="mt-1 whitespace-nowrap text-xs text-slate-500">Menunggu {duration(waiting.get(order.id)!)}</p>}
                    </td>
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5 break-words text-sm text-slate-700">{order.production_type || '—'}</td>
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5 text-sm text-slate-700 whitespace-nowrap">{order.production_type ? `${order.meter} m` : '—'}</td>
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5">
                      <span className={`text-xs font-medium ${overdue && order.order_state !== 'completed' ? 'text-red-600' : 'text-slate-600'}`}>
                        {formatDueDate(order.due_at, order.order_state)}
                      </span>
                    </td>
                    <td className="px-3 first:pl-5 last:pr-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <IntentLink href={`/orders/${order.id}?from=orders`} aria-label={`Lihat detail ${order.spk_code}`} title="Detail" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100">
                          <Eye className="h-4 w-4" />
                        </IntentLink>
                        <IntentLink href={`/orders/${order.id}/edit`} aria-label={`Edit ${order.spk_code}`} title="Edit" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100">
                          <Pencil className="h-4 w-4" />
                        </IntentLink>
                        <button type="button" onClick={() => setPendingDeleteId(order.id)} aria-label={`Hapus ${order.spk_code}`} title="Hapus" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="delete-list-order-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600"><AlertTriangle className="h-5 w-5" /></div>
              <button type="button" onClick={() => setPendingDeleteId(null)} aria-label="Tutup konfirmasi" className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
            </div>
            <h3 id="delete-list-order-title" className="mt-4 text-lg font-bold text-slate-900">Hapus order ini?</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600"><span className="font-semibold text-slate-900">{pendingDelete.spk_code} — {pendingDelete.customer.name}</span> akan dihapus dari seluruh tampilan dan data order yang terhubung.</p>
            <p className="mt-2 text-xs font-medium text-red-600">Tindakan ini tidak dapat dibatalkan.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setPendingDeleteId(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50">Batal</button>
              <button type="button" onClick={confirmDelete} autoFocus className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700"><Trash2 className="h-4 w-4" /> Hapus Permanen</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
