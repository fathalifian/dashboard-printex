'use client'

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import IntentLink from '@/components/ui/intent-link'
import { WorkTimer } from '@/components/production/production-timers'
import { AlertTriangle, Archive, CalendarClock, Columns3, Eye, FileText, Lock, Palette, Pencil, PlusCircle, Printer, Search, Trash2, X } from 'lucide-react'
import OrderPhoto from '@/components/orders/order-photo'
import StockShortcuts from '@/components/production/stock-shortcuts'
import { formatDueDate, isOverdue, cn } from '@/lib/utils'
import { canAccessPage, canDragStage, canManageOrders, canMoveBetweenStages, showsLocks, usesDesignBoard } from '@/lib/access-control'
import { archiveOrder, deleteOrder, moveOrderToStage, saveOrderPhoto, setDesignStatus, setPrintMachine, errorMessage, useProductionOrders, useOnlineConnection, canMoveOrder, type BoardStageId, type DeliveryMethod } from '@/lib/production-board'
import { droppedOrderPhoto, isFileDrop } from '@/lib/order-photo-drop'
import { useBoardMachine, useMachines } from '@/lib/machines-store'
import { MACHINE_KIND_LABEL, inMachineList, isDtf, printMachineKind, printMachines, printMachinesFor } from '@/lib/production-machines'
import { reloadRecentRuns, useRecentRuns } from '@/lib/production-records'
import type { WorkRun } from '@/lib/process-timing'
import { DESIGN_STATUSES, DESIGN_STATUS_LABEL, type DesignStatus } from '@/lib/process-metrics'

type StageId = BoardStageId
type BoardOrder = { id: string; spkCode: string; fileTitle: string; customer: string; productionType: string; meter: number; customerType: string; dueAt: string; stage: StageId; archived?: boolean; deliveryMethod?: DeliveryMethod; printMachineId?: string | null; designStatus: DesignStatus; photoPath: string | null }
type ColumnId = StageId | DesignStatus
/** `column` names a design board column: the part of Proses Desain with that design status. */
type Stage = { id: StageId; column?: DesignStatus; label: string; note?: string }
const columnId = (stage: Stage): ColumnId => stage.column ?? stage.id
const designStatusOf = (column: ColumnId) => DESIGN_STATUSES.find(status => status === column)
/** A design order has no production type until its SPK is issued. */
const needsSpk = (order: BoardOrder) => !order.productionType

const STAGES: Stage[] = [
  { id: 'design', label: 'Proses Desain' },
  { id: 'design_done', label: 'Menunggu Pembayaran' },
  { id: 'spk', label: 'Penerbitan SPK' },
  { id: 'printing', label: 'Proses Sublim' },
  { id: 'press', label: 'Proses Press' },
  { id: 'done', label: 'Order Selesai' },
]
// The design board splits Proses Desain by design status.
// A finished design is an order in Menunggu Pembayaran on the main board.
const DESIGN_STAGES: Stage[] = [
  ...DESIGN_STATUSES.map(status => ({ id: 'design' as const, column: status, label: DESIGN_STATUS_LABEL[status] })),
  { id: 'design_done', label: 'Selesai', note: 'Menunggu Pembayaran' },
]

function MoveSelect({ stages, disabled, onMove, spkCode }: { stages: Stage[]; disabled: boolean; onMove: (column: ColumnId) => void; spkCode: string }) {
  if (!stages.length) return null
  return <label className="mt-3 flex items-center gap-2 text-xs font-semibold text-slate-600 md:hidden">Pindahkan
    <select value="" disabled={disabled} aria-label={`Pindahkan ${spkCode} ke tahap`} onChange={event => { if (event.target.value) onMove(event.target.value as ColumnId) }}
      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm font-normal text-slate-700">
      <option value="">Pilih tahap...</option>
      {stages.map(item => <option key={columnId(item)} value={columnId(item)}>{item.label}</option>)}
    </select>
  </label>
}

/** Whether a card may be dropped on a column. A design moves freely between the design statuses. */
function canDrop(order: BoardOrder | undefined, column: ColumnId, role: string | undefined) {
  if (!order || order.archived) return false
  const status = designStatusOf(column)
  if (status && order.stage === 'design') return order.designStatus !== status && canDragStage(role, 'design')
  const stage = status ? 'design' : column as StageId
  // Dropping a paid design on Penerbitan SPK opens the SPK form, which is closed to Operator.
  if (stage === 'spk' && needsSpk(order) && !canManageOrders(role)) return false
  return canMoveBetweenStages(role, order.stage, stage) && canMoveOrder(order.stage, stage, order.productionType)
}

// The store keeps the same object for an unchanged order, so its card keeps the same object too and is not drawn again.
type SharedOrder = ReturnType<typeof useProductionOrders>[number]
const boardOrders = new WeakMap<SharedOrder, BoardOrder>()
function toBoardOrder(order: SharedOrder): BoardOrder {
  let item = boardOrders.get(order)
  if (!item) {
    item = { id: order.id, spkCode: order.spk_code, fileTitle: order.file_title ?? '', customer: order.customer.name, productionType: order.production_type, meter: order.meter, customerType: order.customer_type, dueAt: order.due_at, stage: order.board_stage === 'archive' ? 'done' : order.board_stage, archived: order.board_stage === 'archive' || !!order.archive, deliveryMethod: order.archive?.deliveryMethod, printMachineId: order.print_machine_id ?? null, designStatus: order.design_status, photoPath: order.photo_path ?? null }
    boardOrders.set(order, item)
  }
  return item
}

type CardActions = {
  canUploadPhoto: (order: BoardOrder) => boolean
  dropPhoto: (event: DragEvent<HTMLElement>, order: BoardOrder) => Promise<void>
  choosePrintMachine: (order: BoardOrder, move: boolean) => Promise<void>
  moveToColumn: (orderId: string, column: ColumnId) => Promise<void>
  setPhotoDropTarget: (value: string | null | ((current: string | null) => string | null)) => void
  setDraggedId: (id: string | null) => void
  setDragOverStage: (column: ColumnId | null) => void
  setPendingDelete: (order: BoardOrder) => void
  setPendingArchive: (order: BoardOrder) => void
  setArchiveError: (message: string) => void
  setNotice: (message: string) => void
}

/** One order. Memoized: searching, dragging and background refreshes only redraw the cards they change. */
const BoardCard = memo(function BoardCard({ order, stage, column, stages, designBoard, role, movable, locked, overdue, due, searching, firstHit, dragged, photoTarget, disabled, machinesAvailable, machineName, runs, runsAvailable, actions }: {
  order: BoardOrder; stage: Stage; column: ColumnId; stages: Stage[]; designBoard: boolean; role: string | undefined
  movable: boolean; locked: boolean; overdue: boolean; due: string; searching: boolean; firstHit: boolean; dragged: boolean; photoTarget: boolean
  disabled: boolean; machinesAvailable: boolean; machineName: string; runs: WorkRun[]; runsAvailable: boolean; actions: RefObject<CardActions>
}) {
  const manageOrders = canManageOrders(role)
  const viewOrders = canAccessPage(role, '/orders/detail')

  return (
    <article
      data-search-hit={firstHit || undefined}
      title={locked ? `${stage.label} terkunci untuk role Anda` : manageOrders && stage.id !== 'archive' ? `Seret foto ke kartu ${order.spkCode} untuk menambah atau mengganti foto order` : undefined}
      draggable={movable && !order.archived}
      onDragOver={event => {
        if (!isFileDrop(event.dataTransfer)) return
        event.preventDefault(); event.stopPropagation()
        const allowed = actions.current.canUploadPhoto(order)
        event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
        actions.current.setPhotoDropTarget(allowed ? order.id : null)
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) actions.current.setPhotoDropTarget(current => current === order.id ? null : current) }}
      onDrop={event => { void actions.current.dropPhoto(event, order) }}
      onDragStart={(event) => { if (!movable) { event.preventDefault(); return }; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', order.id); actions.current.setDraggedId(order.id) }}
      onDragEnd={() => { actions.current.setDraggedId(null); actions.current.setDragOverStage(null) }}
      className={cn('group relative select-none rounded-2xl border p-2.5 shadow-sm transition-shadow hover:shadow-md', movable ? 'cursor-grab active:cursor-grabbing' : 'cursor-default', 'board-card', overdue && 'board-card-overdue', searching && 'ring-2 ring-brand-400', dragged && 'scale-95 ring-2 ring-brand-500', photoTarget && 'ring-2 ring-brand-500 ring-offset-2')}
    >
      {photoTarget && <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-lg bg-white/90 p-3 text-center text-xs font-semibold text-brand-700">Lepaskan untuk menyimpan foto</div>}
      {designBoard && <div className="mb-2">{order.photoPath ? <OrderPhoto orderId={order.id} spkCode={order.spkCode} path={order.photoPath} editable={false} card />
        : <p className="board-empty flex h-24 items-center justify-center rounded-lg border border-dashed px-3 text-center text-xs text-slate-500"><span>Belum ada foto desain<span className="hidden md:inline">. Seret foto ke kartu ini.</span></span></p>}</div>}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5">
            <span title={order.spkCode} className="board-spk break-all font-mono text-[11px] font-bold leading-4">{order.spkCode}</span>
            {order.customerType === 'priority' && <span title="Customer prioritas" className="rounded-md border border-slate-300 px-1 text-[10px] leading-[14px] font-semibold text-slate-700">Prioritas</span>}
          </div>
          {/* The file title leads; an order without one shows its customer there. */}
          <p title={order.fileTitle ? `Judul file: ${order.fileTitle}` : order.customer} className="mt-0.5 line-clamp-2 break-words text-[13px] font-bold leading-[18px] text-slate-900">{order.fileTitle || order.customer}</p>
          {order.fileTitle && <p title={`Customer: ${order.customer}`} className="truncate text-[11px] leading-4 text-slate-500"><span className="sr-only">Customer: </span>{order.customer}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] leading-4 text-slate-500">
            {!needsSpk(order) && <><span data-production-type={order.productionType.trim().toLowerCase()} className="board-card-tag rounded-md px-1.5 py-px font-semibold">{order.productionType}</span><span title="Output" className="font-bold text-slate-900">{order.meter} m</span></>}
            {/* The main board shows every design in one column, so its card says how far the design is. */}
            {!designBoard && stage.id === 'design' && <span title="Status desain" data-design-status={order.designStatus} className="board-design-status rounded-md px-1.5 py-px font-semibold">{DESIGN_STATUS_LABEL[order.designStatus]}</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] leading-4">
          <span title="Tenggat" className={cn('inline-flex items-center gap-1 whitespace-nowrap font-medium', overdue ? 'board-due-overdue' : 'text-slate-500')}><CalendarClock aria-hidden="true" className="h-3 w-3 shrink-0" /><span className="sr-only">Tenggat: </span>{due}</span>
          {machinesAvailable && (stage.id === 'printing'
            ? <button type="button" draggable={false} disabled={disabled} onPointerDown={event => event.stopPropagation()} onClick={() => void actions.current.choosePrintMachine(order, false)} title={order.printMachineId ? 'Ganti mesin print' : 'Pilih mesin print'} className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-px font-semibold', order.printMachineId ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-brand-50 text-brand-700 hover:bg-brand-100')}><Printer aria-hidden="true" className="h-3 w-3" />{machineName || 'Pilih mesin'}</button>
            : order.printMachineId && (stage.id === 'press' || stage.id === 'done') && <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-px font-medium text-slate-600"><Printer aria-hidden="true" className="h-3 w-3" />{machineName}</span>)}
          </div>
          {/* Touch screens cannot drag cards between columns: phones get a stage picker instead. */}
          {movable && !order.archived && <MoveSelect stages={stages.filter(item => columnId(item) !== column && canDrop(order, columnId(item), role))} disabled={disabled} onMove={target => void actions.current.moveToColumn(order.id, target)} spkCode={order.spkCode} />}
        </div>
        {viewOrders && stage.id !== 'archive' && <div className="flex shrink-0 flex-col items-center gap-1">
          <IntentLink href={`/orders/${order.id}?from=${designBoard ? 'schedule/desain' : 'schedule'}`} draggable={false} onPointerDown={event => event.stopPropagation()} aria-label={`Lihat detail ${order.spkCode}`} title="Lihat detail order" className="board-edit-button"><Eye className="h-3.5 w-3.5" /></IntentLink>
          {manageOrders && !order.archived && <IntentLink href={`/orders/${order.id}/edit${designBoard ? '?from=schedule/desain' : ''}`} draggable={false} onPointerDown={(event) => event.stopPropagation()} aria-label={`Edit ${order.spkCode}`} title="Edit order" className="board-edit-button"><Pencil className="h-3.5 w-3.5" /></IntentLink>}
          {manageOrders && !order.archived && <button type="button" draggable={false} onPointerDown={(event) => event.stopPropagation()} onClick={() => actions.current.setPendingDelete(order)} aria-label={`Hapus ${order.spkCode}`} title="Hapus order" className="board-edit-button"><Trash2 className="h-3.5 w-3.5" /></button>}
          {manageOrders && stage.id === 'done' && <button type="button" draggable={false} onPointerDown={event => event.stopPropagation()} onClick={() => { actions.current.setPendingArchive(order); actions.current.setArchiveError('') }} aria-label={`Konfirmasi diterima ${order.spkCode}`} title="Masukkan ke arsip" className="board-edit-button"><Archive className="h-3.5 w-3.5" /></button>}
        </div>}

      </div>
      {!designBoard && manageOrders && stage.id === 'design_done' && needsSpk(order) && <IntentLink href={`/orders/${order.id}/terbitkan`} draggable={false} onPointerDown={event => event.stopPropagation()} title="Pembayaran sudah diterima: isi data SPK" className="board-issue-button mt-2 flex h-7 items-center justify-center gap-1.5 rounded-lg border text-[11px] font-semibold"><FileText aria-hidden="true" className="h-3 w-3" />Terbitkan SPK</IntentLink>}
      {runsAvailable && !order.archived && (stage.id === 'design' || stage.id === 'printing' || (stage.id === 'press' && !isDtf(order.productionType))) && <WorkTimer id={order.id} stage={stage.id} designStatus={order.designStatus}
        runs={runs} locked={locked} disabled={disabled} onError={message => actions.current.setNotice(message)}
        blockedReason={stage.id === 'printing' && machinesAvailable && !order.printMachineId ? 'Pilih mesin print dulu' : undefined} />}
    </article>
  )
})

/** The main board, or with `designBoard` only the design stages with photos. */
export default function ProductionBoard({ designBoard = false }: { designBoard?: boolean }) {
  const router = useRouter()
  const sharedOrders = useProductionOrders()
  const { profile, busy, state: connectionState } = useOnlineConnection()
  const role = profile?.role
  const machineState = useMachines()
  const machineNames = new Map(machineState.machines.map(machine => [machine.id, machine.name]))
  const stages = designBoard ? DESIGN_STAGES : STAGES
  // Machines are chosen after the design stages.
  const machineOptions = useMemo(() => designBoard ? [] : printMachines(machineState.machines), [designBoard, machineState.machines])
  const [boardMachineId, setBoardMachine] = useBoardMachine()
  // A removed machine falls back to every order.
  const boardMachine = useMemo(() => machineOptions.find(machine => machine.id === boardMachineId), [machineOptions, boardMachineId])
  // Mulai records when work starts in Desain, Sublim and Press; it ends when the card moves on.
  const recentRuns = useRecentRuns(true)
  const manageOrders = canManageOrders(role)
  // The Designer has one button more than the other roles: shorter labels keep the toolbar on one row on a laptop.
  const crowded = !designBoard && manageOrders && usesDesignBoard(role)
  const locks = showsLocks(role)
  const boardViewport = useRef<HTMLDivElement>(null)
  const [viewportWidth, setViewportWidth] = useState(0)
  // The board always fits the screen width: no zoom controls and no sideways scrolling (phones keep 100%).
  // Five design columns leave some room to show everything larger.
  const boardWidth = designBoard ? 1240 : 1380
  const zoom = viewportWidth ? (viewportWidth < 640 ? 1 : Math.min(designBoard ? 1.2 : 1, viewportWidth / boardWidth)) : 1
  useEffect(() => {
    const viewport = boardViewport.current
    if (!viewport) return
    const observer = new ResizeObserver(([entry]) => {
      setViewportWidth(Math.max(0, Math.floor(entry.contentRect.width) - 2))
    })
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [])
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOverStage, setDragOverStage] = useState<ColumnId | null>(null)
  const [photoDropTarget, setPhotoDropTarget] = useState<string | null>(null)
  const photoUploading = useRef(false)
  useEffect(() => {
    const clearDrag = () => { setDraggedId(null); setDragOverStage(null); setPhotoDropTarget(null) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') clearDrag() }
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('drop', clearDrag)
    window.addEventListener('blur', clearDrag)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('drop', clearDrag)
      window.removeEventListener('blur', clearDrag)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  const [pendingDelete, setPendingDelete] = useState<BoardOrder | null>(null)
  const [pendingArchive, setPendingArchive] = useState<BoardOrder | null>(null)
  const [archiveError, setArchiveError] = useState('')
  const [pendingPrint, setPendingPrint] = useState<{ order: BoardOrder; move: boolean; machineId: string } | null>(null)
  const [printError, setPrintError] = useState('')
  const [notice, setNotice] = useState('')
  const [stagePages, setStagePages] = useState<Partial<Record<ColumnId, number>>>({})
  const pageSize = 30
  const orders: BoardOrder[] = useMemo(() => sharedOrders.map(toBoardOrder), [sharedOrders])

  // Search narrows every column to the matching SPK or customer; drag and drop keep working on the results.
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const listed = useMemo(() => designBoard ? orders.filter(order => order.stage === 'design' || order.stage === 'design_done')
    : boardMachine ? orders.filter(order => inMachineList(boardMachine, order)) : orders, [orders, designBoard, boardMachine])
  const matches = useMemo(() => query ? listed.filter(order => order.spkCode.toLowerCase().includes(query) || order.customer.toLowerCase().includes(query) || order.fileTitle.toLowerCase().includes(query)) : listed, [listed, query])
  const ordersByStage = useMemo(() => Object.fromEntries(stages.map((stage) => [columnId(stage), matches.filter((order) => order.stage === stage.id && (!stage.column || order.designStatus === stage.column))])) as Record<ColumnId, BoardOrder[]>, [matches, stages])
  useEffect(() => {
    if (!query) return
    // Bring the first result into view; columns can be wider than the screen.
    const timer = window.setTimeout(() => boardViewport.current?.querySelector('[data-search-hit]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }), 150)
    return () => window.clearTimeout(timer)
  }, [query])
  function changeSearch(value: string) { setSearch(value); setStagePages({}) }

  function stageName(id: StageId) {
    const stage = stages.find(item => item.id === id)
    return stage?.note ? `${stage.label} (${stage.note})` : stage?.label
  }

  /** The database starts the work time in Proses Desain and Revisi and stops it in every other column. */
  async function moveToColumn(orderId: string, column: ColumnId) {
    const order = orders.find(item => item.id === orderId)
    if (!order) return
    const status = designStatusOf(column)
    if (!status) { await moveOrder(orderId, column as StageId); return }
    if (!canDrop(order, column, role)) return
    try {
      if (order.stage === 'design') await setDesignStatus(orderId, status)
      else if (!await moveOrderToStage(orderId, 'design', status)) return
      setNotice(`${order.spkCode} dipindahkan ke ${DESIGN_STATUS_LABEL[status]}. Waktu pengerjaan ${status === 'process' || status === 'revision' ? 'berjalan' : 'berhenti'}.`)
      void reloadRecentRuns()
    } catch (error) { setNotice(`${order.spkCode} belum dipindahkan. ${errorMessage(error)}`) }
  }

  /** Resolves to true once the move is saved. */
  async function moveOrder(orderId: string, stage: StageId) {
    const sourceOrder = orders.find(item => item.id === orderId)
    if (!sourceOrder || sourceOrder.stage === stage) return
    if (!canMoveBetweenStages(role, sourceOrder.stage, stage)) { setNotice('Perpindahan ini tidak tersedia untuk role Anda.'); return }
    if (stage === 'archive') {
      const order = orders.find(item => item.id === orderId)
      if (order?.stage === 'done') { setPendingArchive(order); setArchiveError('') }
      else setNotice('Pindahkan order ke Order Selesai terlebih dahulu sebelum mengonfirmasi penyerahan barang.')
      return
    }
    // A paid design gets its production data first; saving that form moves the order.
    if (stage === 'spk' && sourceOrder.stage === 'design_done' && needsSpk(sourceOrder)) { router.push(`/orders/${orderId}/terbitkan`); return }
    // With machines installed, entering Proses Sublim always records the print machine.
    if (stage === 'printing' && machineState.available) { await choosePrintMachine(sourceOrder, true); return }
    try { if (await moveOrderToStage(orderId, stage)) { setNotice(`${sourceOrder.spkCode} dipindahkan ke ${stageName(stage)}.`); return true }
    else setNotice('Perpindahan ditolak. Gunakan tahap berikutnya/sebelumnya. Pengecualian: Sublim ke Selesai khusus DTF.') } catch (error) { setNotice(`Perubahan belum tersimpan. ${errorMessage(error)}`) }
  }

  async function choosePrintMachine(order: BoardOrder, move: boolean) {
    const candidates = printMachinesFor(machineState.machines, order.productionType)
    if (!candidates.length) { setNotice(`Belum ada mesin ${MACHINE_KIND_LABEL[printMachineKind(order.productionType)]}. Tambahkan di Pusat Admin > Mesin produksi.`); return }
    // A single eligible machine (e.g. one DTF) needs no choice.
    if (move && candidates.length === 1) { await assignPrintMachine(order, candidates[0].id, true); return }
    setPrintError('')
    setPendingPrint({ order, move, machineId: (candidates.find(machine => machine.id === order.printMachineId) ?? candidates.find(machine => machine.id === boardMachine?.id) ?? candidates[0]).id })
  }

  async function assignPrintMachine(order: BoardOrder, machineId: string, move: boolean) {
    try {
      if (!await setPrintMachine(order.id, machineId, move)) { setNotice('Perpindahan ke Proses Sublim tidak tersedia dari tahap ini.'); return false }
      setNotice(`${order.spkCode} ${move ? 'dipindahkan ke Proses Sublim' : 'dicetak'} di mesin ${machineNames.get(machineId) ?? 'terpilih'}.`)
      return true
    } catch (error) { const message = errorMessage(error); setNotice(message); setPrintError(message); return false }
  }

  function allowedDrop(order: BoardOrder | undefined, column: ColumnId) {
    return canDrop(order, column, role)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>, column: ColumnId) {
    event.preventDefault()
    if (isFileDrop(event.dataTransfer)) {
      setPhotoDropTarget(null)
      setNotice('Letakkan foto tepat pada kartu order yang dituju.')
      return
    }
    const orderId = event.dataTransfer.getData('text/plain') || draggedId
    if (orderId) void moveToColumn(orderId, column)
    setDraggedId(null)
    setDragOverStage(null)
  }

  function canUploadPhoto(order: BoardOrder) {
    return manageOrders && !order.archived && order.stage !== 'archive' && connectionState === 'ready' && !busy && !photoUploading.current
  }

  async function dropPhoto(event: DragEvent<HTMLElement>, order: BoardOrder) {
    if (!isFileDrop(event.dataTransfer)) return // Card movement still bubbles to its stage.
    event.preventDefault(); event.stopPropagation(); setPhotoDropTarget(null)
    if (!manageOrders) { setNotice('Role Anda tidak dapat mengunggah foto order.'); return }
    if (order.stage === 'archive') { setNotice('Foto order arsip tidak dapat diubah.'); return }
    if (!canUploadPhoto(order)) { setNotice('Tunggu sinkronisasi selesai sebelum mengunggah foto.'); return }
    try {
      const file = droppedOrderPhoto(event.dataTransfer)
      photoUploading.current = true
      setNotice(`Mengoptimalkan dan menyimpan foto ${order.spkCode}...`)
      await saveOrderPhoto(order.id, file)
      setNotice(`Foto ${order.spkCode} tersimpan.`)
    } catch (error) { setNotice(errorMessage(error)) }
    finally { photoUploading.current = false }
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    try { await deleteOrder(pendingDelete.id); setPendingDelete(null) } catch { setNotice('Order belum dihapus. Periksa pesan koneksi.') }
  }

  // Cards call the newest version of these through one stable ref, so a new render of the board does not redraw them.
  const cardActions: CardActions = { canUploadPhoto, dropPhoto, choosePrintMachine, moveToColumn, setPhotoDropTarget, setDraggedId, setDragOverStage, setPendingDelete, setPendingArchive, setArchiveError, setNotice }
  const actions = useRef(cardActions)
  useLayoutEffect(() => { actions.current = cardActions })

  return (
    <div className="flex flex-1 flex-col gap-4"
      onDragOver={event => { if (isFileDrop(event.dataTransfer)) { event.preventDefault(); event.dataTransfer.dropEffect = 'none' } }}
      onDrop={event => { if (isFileDrop(event.dataTransfer)) { event.preventDefault(); setPhotoDropTarget(null); setNotice('Letakkan foto tepat pada kartu order yang dituju.') } }}>
      {/* One row on desktop: the search box gives way first, then the Laporan Arsip label (also in the sidebar). */}
      <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
        <div role="search" className="flex min-w-0 flex-1 max-md:basis-full md:max-xl:min-w-64 xl:min-w-32">
          <div className="relative min-w-0 flex-1 max-w-sm">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input suppressHydrationWarning type="search" value={search} onChange={event => changeSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') changeSearch('') }}
              aria-label="Cari SPK, nama customer, atau judul file di board" placeholder="Cari SPK / customer / judul file..." className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-16 text-ellipsis text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 [&::-webkit-search-cancel-button]:hidden" />
            {search && <button type="button" onClick={() => changeSearch('')} aria-label="Hapus pencarian" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-3.5 w-3.5" /></button>}
            {query && <span role="status" title={`${matches.length} order ditemukan`} className={cn('absolute right-8 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs font-semibold', matches.length ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-600')}>{matches.length}<span className="sr-only"> order ditemukan</span></span>}
          </div>
        </div>
        {machineOptions.length > 0 && <label className="relative shrink-0">
          <span className="sr-only">Tampilkan order per mesin</span>
          <Printer aria-hidden="true" className={cn('pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2', boardMachine ? 'text-brand-700' : 'text-slate-400')} />
          <select value={boardMachine?.id ?? ''} onChange={event => { setBoardMachine(event.target.value); setStagePages({}) }} className={cn('rounded-xl border py-2.5 pl-9 pr-3 text-sm font-semibold focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500', boardMachine ? 'border-brand-300 bg-brand-50 text-brand-700' : 'border-slate-200 bg-white text-slate-700')}>
            <option value="">Semua mesin</option>
            {machineOptions.map(machine => <option key={machine.id} value={machine.id}>{machine.name}</option>)}
          </select>
        </label>}
        {!designBoard && <StockShortcuts />}
        {manageOrders && <div className="ml-auto flex max-w-full shrink-0 flex-wrap xl:flex-nowrap items-stretch justify-end gap-2 whitespace-nowrap">
          {designBoard ? <Link href="/schedule" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"><Columns3 aria-hidden="true" className="h-4 w-4 text-slate-500" /> Board Utama</Link>
            : usesDesignBoard(role) && <Link href="/schedule/desain" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"><Palette aria-hidden="true" className="h-4 w-4 text-slate-500" /> Board Desain</Link>}
          <Link href="/archives" title="Laporan Arsip" className={cn('inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50', crowded && 'xl:max-[1439px]:hidden')}><Archive aria-hidden="true" className="h-4 w-4 text-slate-500" /><span className="xl:max-[1679px]:sr-only">Laporan Arsip</span></Link>
          <Link href={`/orders/new/desain${designBoard ? '?from=schedule/desain' : ''}`} title="Order yang belum punya desain" className={cn('inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors', designBoard ? 'bg-brand-600 text-white shadow-sm hover:bg-brand-700' : 'border border-brand-200 bg-white text-brand-700 hover:bg-brand-50')}><Palette aria-hidden="true" className="h-4 w-4" /><span><span className={cn(crowded && 'xl:max-[1535px]:sr-only')}>Tambah </span>Design</span></Link>
          {!designBoard && <Link href="/orders/new" title="Order yang sudah punya desain, langsung ke Penerbitan SPK" className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-700"><PlusCircle aria-hidden="true" className="h-4 w-4" /><span><span className={cn(crowded && 'xl:max-[1535px]:sr-only')}>Tambah </span>Order</span></Link>}
        </div>}
      </div>
      {notice && <p role="status" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 shadow-sm">{notice}</p>}
      <div ref={boardViewport} data-board-viewport tabIndex={0} aria-label="Board produksi, geser untuk melihat seluruh tahap" className="min-w-0 overflow-x-auto pb-3">
        <div data-board-canvas className={cn('grid gap-2.5', designBoard ? 'grid-cols-5' : 'grid-cols-6')} style={{ zoom, width: Math.max(boardWidth, viewportWidth / zoom), visibility: viewportWidth ? 'visible' : 'hidden' }}>
          {stages.map((stage) => {
            const column = columnId(stage)
            const stageOrders = ordersByStage[column]
            const totalPages = Math.max(1, Math.ceil(stageOrders.length / pageSize))
            const page = Math.min(stagePages[column] ?? 1, totalPages)
            const visibleOrders = stageOrders.slice((page - 1) * pageSize, page * pageSize)
            const isTarget = dragOverStage === column
            const movable = canDragStage(role, stage.id)
            const locked = locks && !movable
            return (
              <section key={column} data-board-stage={column} data-movable={movable} className={cn('board-column flex min-h-[560px] flex-col overflow-hidden rounded-2xl border shadow-sm transition-all',  isTarget && 'ring-2 ring-brand-400 ring-offset-2')}>
                <header className="board-column-header flex h-10 items-center justify-between border-b px-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <h3 className="truncate text-xs font-bold text-slate-800">{stage.label}</h3>
                    {stage.note && <span className="truncate text-[11px] font-medium text-slate-600">{stage.note}</span>}
                    {locked && <span title={`${stage.label} terkunci untuk role Anda`} className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-slate-600"><Lock aria-hidden="true" className="h-3 w-3" /><span className={cn(stage.label.length > 16 && 'sr-only')}>Terkunci</span></span>}
                  </div>
                  <span className="ml-2 flex h-6 min-w-6 items-center justify-center rounded-full border border-black/5 bg-white px-1.5 text-xs font-semibold text-slate-600 shadow-sm">{stageOrders.length}</span>
                </header>

                <div
                  onDragOver={(event) => { if (isFileDrop(event.dataTransfer)) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; return }; if (!allowedDrop(orders.find(order => order.id === draggedId), column)) { event.dataTransfer.dropEffect = 'none'; return }; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDragOverStage(column) }}
                  onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOverStage(null) }}
                  onDrop={(event) => handleDrop(event, column)}
                  className="flex flex-1 flex-col gap-2 p-2"
                >
                  {visibleOrders.map((order, index) => {
                    const completed = stage.id === 'done' || stage.id === 'archive'
                    return (
                      <BoardCard key={order.id} order={order} stage={stage} column={column} stages={stages} designBoard={designBoard}
                        role={role} movable={movable} locked={locked}
                        overdue={isOverdue(order.dueAt, completed ? 'completed' : 'active')} due={formatDueDate(order.dueAt, completed ? 'completed' : 'active')}
                        searching={!!query} firstHit={!!query && index === 0} dragged={draggedId === order.id} photoTarget={photoDropTarget === order.id}
                        disabled={busy || connectionState !== 'ready'} machinesAvailable={machineState.available}
                        machineName={order.printMachineId ? machineNames.get(order.printMachineId) ?? 'Mesin dihapus' : ''}
                        runs={recentRuns.runs} runsAvailable={recentRuns.available} actions={actions} />
                    )
                  })}
                  {stageOrders.length === 0 && <div className={cn('board-empty flex flex-1 items-center justify-center rounded-xl border-2 border-dashed text-center transition-colors', isTarget ? 'border-brand-300 bg-brand-50' : 'border-slate-200/80 bg-white/25')}><p className="px-3 text-xs text-slate-400">{query ? 'Tidak ada hasil' : manageOrders || movable ? <><span className="md:hidden">Belum ada order</span><span className="hidden md:inline">Seret order ke sini</span></> : 'Belum ada order'}</p></div>}
                </div>
                {totalPages > 1 && <nav aria-label={`Halaman ${stage.label}`} className="mt-auto space-y-2 border-t border-slate-200 bg-white/70 p-3 text-xs text-slate-600">
                  <p>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, stageOrders.length)} dari {stageOrders.length} order</p>
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" disabled={page === 1} onClick={() => setStagePages(pages => ({...pages, [column]: page - 1}))} className="rounded border px-2 py-1 disabled:opacity-40">Sebelumnya</button>
                    <span>{page}/{totalPages}</span>
                    <button type="button" disabled={page === totalPages} onClick={() => setStagePages(pages => ({...pages, [column]: page + 1}))} className="rounded border px-2 py-1 disabled:opacity-40">Berikutnya</button>
                  </div>
                </nav>}
              </section>
            )
          })}
        </div>
      </div>

      {pendingPrint && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="print-machine-title" onKeyDown={event => { if (event.key === 'Escape') setPendingPrint(null) }}>
        <form className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onSubmit={async event => { event.preventDefault(); if (await assignPrintMachine(pendingPrint.order, pendingPrint.machineId, pendingPrint.move)) setPendingPrint(null) }}>
          <h3 id="print-machine-title" className="text-lg font-bold text-slate-900">{pendingPrint.move ? 'Pilih mesin print' : 'Ganti mesin print'}</h3>
          <p className="mt-2 text-sm text-slate-600">{pendingPrint.order.spkCode} · {pendingPrint.order.customer} · {pendingPrint.order.productionType} {pendingPrint.order.meter} m</p>
          <fieldset className="mt-5 space-y-2" disabled={busy}>
            <legend className="mb-2 text-xs text-slate-500">{printMachineKind(pendingPrint.order.productionType) === 'dtf' ? 'Bahan DTF hanya dicetak di mesin DTF.' : 'Bahan non-DTF dicetak di mesin Fedar.'}</legend>
            {printMachinesFor(machineState.machines, pendingPrint.order.productionType).map(machine => <label key={machine.id} className={cn('flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm font-semibold', pendingPrint.machineId === machine.id ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50')}>
              <input type="radio" name="print-machine" value={machine.id} checked={pendingPrint.machineId === machine.id} onChange={() => setPendingPrint({ ...pendingPrint, machineId: machine.id })} className="accent-brand-600" /><Printer aria-hidden="true" className="h-4 w-4" />{machine.name}
            </label>)}
          </fieldset>
          {printError && <p role="alert" className="mt-3 text-sm text-red-600">{printError}</p>}
          <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setPendingPrint(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-slate-600">Batal</button><button type="submit" autoFocus disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{pendingPrint.move ? 'Pindahkan ke Proses Sublim' : 'Simpan mesin'}</button></div>
        </form>
      </div>}

      {pendingArchive && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="archive-order-title" onKeyDown={event => { if (event.key === 'Escape') setPendingArchive(null) }}>
        <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
          <h3 id="archive-order-title" className="text-lg font-bold text-slate-900">Konfirmasi penerimaan order</h3>
          <p className="mt-2 text-sm text-slate-600">{pendingArchive.spkCode} · {pendingArchive.customer}</p>
          <p className="mt-5 font-medium text-emerald-700">Order diterima customer</p>
          <p className="mt-3 text-xs leading-5 text-slate-500">Konfirmasi barang telah diterima pelanggan.</p>
          {archiveError && <p role="alert" className="mt-3 text-sm text-red-600">{archiveError}</p>}
          <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setPendingArchive(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-slate-600">Batal</button><button type="button" disabled={busy} onClick={async () => { try { if (await archiveOrder(pendingArchive.id)) setPendingArchive(null); else setArchiveError('Order harus berada di Order Selesai dan belum diarsipkan. Periksa kembali board.'); } catch { setArchiveError('Arsip belum tersimpan. Periksa koneksi database lalu coba lagi.') } }} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white">Masukkan ke arsip</button></div>
        </div>
      </div>}

      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="delete-order-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <button type="button" onClick={() => setPendingDelete(null)} aria-label="Tutup konfirmasi" className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <h3 id="delete-order-title" className="mt-4 text-lg font-bold text-slate-900">Hapus order ini?</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              <span className="font-semibold text-slate-900">{pendingDelete.spkCode} — {pendingDelete.customer}</span> akan dihapus dari Board Produksi, Dashboard, dan Semua Order.
            </p>
            <p className="mt-2 text-xs font-medium text-red-600">Tindakan ini tidak dapat dibatalkan.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setPendingDelete(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50">Batal</button>
              <button type="button" onClick={confirmDelete} autoFocus className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700">
                <Trash2 className="h-4 w-4" /> Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
