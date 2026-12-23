'use client'

import { Suspense, useRef, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { OrderWorkTimes } from '@/components/production/production-timers'
import OrderPhoto from '@/components/orders/order-photo'
import CopyTrackingLink, { ACTION } from '@/components/orders/copy-tracking-link'
import OrderActivity from '@/components/orders/order-activity'
import DeleteConfirmation from '@/components/ui/delete-confirmation'
import { AlertTriangle, ArrowLeft, FileText, Pencil, Trash2 } from 'lucide-react'
import { canManageOrders, homePath } from '@/lib/access-control'
import { deleteOrder, errorMessage, useAllOrders, useOnlineConnection } from '@/lib/production-board'
import { DESIGN_STATUS_LABEL } from '@/lib/process-metrics'
import { cn, formatDate, formatDueDate, isOverdue } from '@/lib/utils'

const BADGE = 'inline-flex items-center rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700'
const PRIMARY = 'col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl border border-brand-600 bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-700'

export default function OrderDetailPage() {
  return <Suspense fallback={<p className="text-sm text-slate-500">Memuat detail order...</p>}><OrderDetail /></Suspense>
}

function OrderDetail() {
  const { id } = useParams()
  const router = useRouter()
  const role = useOnlineConnection().profile?.role
  const from = useSearchParams().get('from')
  const backHref = from && ['dashboard', 'schedule', 'schedule/desain', 'archives', 'orders', 'reports'].includes(from)
    ? `/${from}`
    : homePath(role)
  const order = useAllOrders().find(o => o.id === id)
  const manageOrders = canManageOrders(role)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const deletePending = useRef(false)

  if (!order) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <p className="text-slate-500 text-lg font-medium">Order tidak ditemukan</p>
        <Link href={backHref} className="mt-4 text-brand-600 text-sm hover:underline">Kembali</Link>
      </div>
    )
  }

  const overdue = isOverdue(order.due_at, order.order_state)

  async function handleDelete() {
    if (deletePending.current) return
    deletePending.current = true
    setDeleting(true); setDeleteError('')
    try { await deleteOrder(String(id)); router.replace(backHref) }
    catch (error) { setDeleteError(errorMessage(error)) }
    finally { deletePending.current = false; setDeleting(false) }
  }

  // A design order has no production data until its SPK is issued.
  const designOrder = !order.production_type
  const facts: Array<[label: string, value: string | null | undefined, late?: boolean]> = designOrder ? [
    ['Customer', order.customer.name],
    ['Kode SPK', order.spk_code],
    ['Tanggal Order', formatDate(order.order_date)],
    ['Estimasi Selesai', formatDueDate(order.due_at, order.order_state), overdue],
  ] : [
    ['Jenis Produksi', order.production_type],
    ['Jumlah Meter', `${order.meter} m`],
    ['Jenis Kain', order.fabric_type],
    ['Lebar Kertas', order.production_type === 'DTF' ? 'Kertas DTF 0,6 m' : order.paper_width && order.paper_width.replace('.', ',') + ' m'],
    ['Customer', order.customer.name],
    ['Kode SPK', order.spk_code],
    ['Tanggal Order', formatDate(order.order_date)],
    ['Tenggat', formatDueDate(order.due_at, order.order_state), overdue],
  ]

  // One red button for the main action; red text only for what needs attention. Everything else stays neutral.
  return (
    <div className="flex flex-1 flex-col gap-5">
      <Link href={backHref} className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-slate-500 transition-colors hover:text-slate-700">
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />Kembali
      </Link>

      <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          {/* Like the board cards: the file title leads, an order without one shows its customer. */}
          <h2 className="break-words text-2xl font-bold text-slate-900">{order.file_title || order.customer.name}</h2>
          <p className="mt-1 break-words text-sm text-slate-500">{order.file_title && <>{order.customer.name} · </>}{order.spk_code}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={BADGE}>{order.current_step.name}</span>
            {order.board_stage === 'design' && <span className={BADGE}>{DESIGN_STATUS_LABEL[order.design_status]}</span>}
            <span className={BADGE}>{order.customer_type === 'priority' ? 'Customer Prioritas' : 'Customer Biasa'}</span>
            {overdue && <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700"><AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />Terlambat</span>}
          </div>
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          {manageOrders && <CopyTrackingLink spkCode={order.spk_code} phone={order.customer.phone} />}
          {manageOrders && order.board_stage !== 'archive' && <>
            <Link href={`/orders/${order.id}/edit`} className={ACTION}><Pencil aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />Edit</Link>
            <button type="button" onClick={() => { setDeleteError(''); setConfirmDelete(true) }} className={ACTION}><Trash2 aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />Hapus</button>
          </>}
          {!designOrder ? <Link href={`/orders/${order.id}/spk?from=${backHref.slice(1)}`} className={PRIMARY}><FileText aria-hidden="true" className="h-3.5 w-3.5" />Lihat SPK</Link>
            : manageOrders && order.board_stage === 'design_done' && <Link href={`/orders/${order.id}/terbitkan`} className={PRIMARY}><FileText aria-hidden="true" className="h-3.5 w-3.5" />Terbitkan SPK</Link>}
        </div>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
          <section aria-labelledby="order-info-title" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 id="order-info-title" className="text-sm font-semibold text-slate-900">Informasi Order</h3>
            <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-5 xl:grid-cols-4">
              {facts.map(([label, value, late]) => <div key={label} className="min-w-0">
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className={cn('mt-0.5 break-words text-sm', late ? 'font-medium text-red-600' : value ? 'font-medium text-slate-900' : 'text-slate-400')}>{value || 'Belum diisi'}</dd>
              </div>)}
            </dl>
            {(!designOrder || order.notes) && <dl className="mt-5 space-y-5 border-t border-slate-100 pt-5">
              {!designOrder && <div>
                <dt className="text-xs text-slate-500">Judul File</dt>
                <dd className={cn('mt-0.5 break-words text-sm', order.file_title ? 'font-medium text-slate-900' : 'text-slate-400')}>{order.file_title || 'Belum diisi'}</dd>
              </div>}
              {order.notes && <div>
                <dt className="text-xs text-slate-500">Catatan</dt>
                <dd className="mt-0.5 whitespace-pre-line break-words text-sm font-medium text-slate-900">{order.notes}</dd>
              </div>}
            </dl>}
          </section>
          <OrderWorkTimes id={order.id} />
        </div>
        <div className="min-w-0 space-y-5">
          <section aria-labelledby="order-photo-title" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 id="order-photo-title" className="text-sm font-semibold text-slate-900">Foto Order</h3>
            {order.photo_path ? <OrderPhoto orderId={order.id} spkCode={order.spk_code} path={order.photo_path} editable={false} />
              : <p className="mt-4 flex h-48 items-center justify-center rounded-lg border border-dashed border-slate-200 p-5 text-sm text-slate-400">Belum ada foto order</p>}
          </section>
          {manageOrders && <OrderActivity orderId={order.id} version={order.version} />}
        </div>
      </div>
      {confirmDelete && <DeleteConfirmation title="Hapus order?" message={`Order ${order.spk_code} akan dihapus dari seluruh halaman. Tindakan ini tidak dapat dibatalkan.`} busy={deleting} error={deleteError} onCancel={() => setConfirmDelete(false)} onConfirm={() => void handleDelete()} />}
    </div>
  )
}
