import { orderTiming } from './process-timing'
import type { ProcessEvent, ProcessStage } from './process-metrics'

// Order arsip seperti tersimpan di laporan (payload) maupun di board.
export type ArchiveOrder = {
  id: string; spk_code: string; customer: { name: string }; production_type: string; meter: number
  paper_width?: string | number | null; customer_type: string; order_date: string; due_at: string | null
  archive: { archivedAt: string; deliveryMethod: string; finalizedAt?: string } | null
}

export const STAGE_LABEL: Record<ProcessStage, string> = {
  design: 'Desain', design_done: 'Menunggu Pembayaran', spk: 'Penerbitan SPK', printing: 'Cetak',
  press: 'Press', done: 'Order Selesai', archive: 'Diterima Customer',
}
export const ENTRY_STAGES = ['design', 'design_done', 'spk', 'printing', 'press', 'done'] as const
export const TIMED_STAGES = ['design', 'design_done', 'spk', 'printing', 'press'] as const
const DELIVERY_LABEL: Record<string, string> = { pickup: 'Diambil', delivery: 'Dikirim', received: 'Diterima' }

export type ArchiveSummary = {
  spk: string; customer: string; productionType: string; meter: number; paperWidth: number | null; priority: boolean
  orderDate: string; dueDate: string | null
  entries: Record<typeof ENTRY_STAGES[number], string | null>
  archivedAt: string | null; finalizedAt: string | null; delivery: string
  durations: Record<typeof TIMED_STAGES[number], number | null>
  productionMilliseconds: number | null; totalMilliseconds: number | null; returns: number
}
export type ArchiveVisit = {
  spk: string; customer: string; step: number; stage: string; enteredAt: string; leftAt: string | null
  milliseconds: number | null; returned: boolean
}

// Ringkasan per order (kapan pertama masuk tiap tahap, lama di tiap tahap termasuk kunjungan ulang)
// dan jejak per kunjungan tahap (masuk, keluar, lama, apakah tahap itu ditinggalkan karena dikembalikan).
export function archiveRecords(orders: ArchiveOrder[], history: ProcessEvent[]) {
  const byOrder = new Map<string, ProcessEvent[]>()
  for (const event of history) {
    const list = byOrder.get(event.orderId) ?? []
    list.push(event); byOrder.set(event.orderId, list)
  }
  const summaries: ArchiveSummary[] = []
  const visits: ArchiveVisit[] = []
  for (const order of orders) {
    const events = (byOrder.get(order.id) ?? []).slice().sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
    const firstEntry = (stage: ProcessStage) => events.find(event => event.kind === 'entered' && event.stage === stage)?.occurredAt ?? null
    const timing = orderTiming({ id: order.id, created_at: order.order_date, board_stage: 'archive', archive: order.archive }, events, Date.now())
    const entered = events.filter(event => event.kind === 'entered')
    const created = entered[0]?.occurredAt // Proses Desain, or Penerbitan SPK for an order that already had its design.
    summaries.push({
      spk: order.spk_code, customer: order.customer.name, productionType: order.production_type, meter: Number(order.meter),
      paperWidth: order.paper_width == null ? null : Number(order.paper_width), priority: order.customer_type === 'priority',
      orderDate: order.order_date, dueDate: order.due_at || null,
      entries: Object.fromEntries(ENTRY_STAGES.map(stage => [stage, firstEntry(stage)])) as ArchiveSummary['entries'],
      archivedAt: order.archive?.archivedAt ?? null, finalizedAt: order.archive?.finalizedAt ?? null,
      delivery: DELIVERY_LABEL[order.archive?.deliveryMethod ?? ''] ?? '',
      durations: Object.fromEntries(TIMED_STAGES.map(stage => [stage, timing.stages[stage].visited ? timing.stages[stage].milliseconds : null])) as ArchiveSummary['durations'],
      productionMilliseconds: timing.totalMilliseconds,
      totalMilliseconds: created && order.archive ? Math.max(0, Date.parse(order.archive.archivedAt) - Date.parse(created)) : null,
      returns: events.filter(event => event.kind === 'returned').length,
    })
    entered.forEach((event, index) => {
      const leftAt = entered[index + 1]?.occurredAt ?? order.archive?.archivedAt ?? null
      visits.push({
        spk: order.spk_code, customer: order.customer.name, step: index + 1, stage: STAGE_LABEL[event.stage],
        enteredAt: event.occurredAt, leftAt, milliseconds: leftAt ? Math.max(0, Date.parse(leftAt) - Date.parse(event.occurredAt)) : null,
        returned: events.some(other => other.kind === 'returned' && other.stage === event.stage && other.occurredAt === leftAt),
      })
    })
    if (order.archive) visits.push({ spk: order.spk_code, customer: order.customer.name, step: entered.length + 1,
      stage: STAGE_LABEL.archive, enteredAt: order.archive.archivedAt, leftAt: null, milliseconds: null, returned: false })
  }
  return { summaries, visits }
}
