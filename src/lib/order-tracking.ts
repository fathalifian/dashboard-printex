// Logika halaman pelacakan customer (/lacak). Hanya membaca data yang dikembalikan printex_track_orders.

export type TrackingStatus = 'done' | 'current' | 'pending' | 'skipped'

export type TrackedStage = {
  code: string
  sequence: number
  status: TrackingStatus
  enteredAt: string | null
}

export type TrackedOrder = {
  spkCode: string
  productionType: string
  meter: number
  paperWidth: number | null
  orderDate: string
  dueAt: string | null
  orderState: string
  currentStep: string
  archived: boolean
  finalized: boolean
  updatedAt: string
  stages: TrackedStage[]
}

const STAGE_TEXT: Record<string, { label: string; description: string }> = {
  DESIGN: { label: 'Proses Desain', description: 'Pesanan sudah tercatat dan desain sedang dikerjakan.' },
  DESIGN_DONE: { label: 'Menunggu Pembayaran', description: 'Desain siap. Menunggu pelunasan atau konfirmasi pembayaran.' },
  SPK: { label: 'Penerbitan SPK', description: 'Pesanan sudah masuk antrean produksi.' },
  PRINTING: { label: 'Proses Sublim', description: 'Pesanan sedang dicetak.' },
  PRESS: { label: 'Proses Press', description: 'Hasil cetak sedang dipress.' },
  DONE: { label: 'Order Selesai', description: 'Pesanan sudah selesai dan siap diambil atau dikirim.' },
  ARCHIVE: { label: 'Diterima Customer', description: 'Pesanan sudah diserahkan kepada customer.' },
}

/** Nama tahap yang ramah customer. Tahap cetak memakai nama DTF bila jenis produksinya DTF. */
export function trackingStageLabel(code: string, productionType: string) {
  if (code === 'PRINTING' && productionType === 'DTF') return 'Proses DTF'
  return STAGE_TEXT[code]?.label ?? code
}

export function trackingStageDescription(code: string, productionType: string) {
  if (code === 'PRINTING' && productionType === 'DTF') return 'Pesanan sedang dicetak dengan mesin DTF.'
  return STAGE_TEXT[code]?.description ?? ''
}

/** Input customer: nomor order (SPK). Spasi di ujung dibuang dan spasi ganda dirapikan. */
export function normalizeTrackingQuery(input: string) {
  return input.trim().replace(/\s+/g, ' ')
}

/** Server menolak input di luar 4-40 karakter; validasi ini hanya mencegah permintaan yang jelas salah. */
export function isTrackingQueryValid(input: string) {
  const query = normalizeTrackingQuery(input)
  return query.length >= 4 && query.length <= 40
}

/** Persentase progres berdasarkan tahap yang tidak dilewati (DTF boleh tanpa press). */
export function trackingProgress(order: Pick<TrackedOrder, 'stages' | 'archived'>) {
  if (order.archived) return 100
  const visible = order.stages.filter(stage => stage.status !== 'skipped')
  const index = visible.findIndex(stage => stage.status === 'current')
  if (index < 0 || visible.length === 0) return 0
  return Math.round(((index + 0.5) / visible.length) * 100)
}

/** Order aktif yang melewati tanggal estimasi (sama dengan aturan dashboard admin). */
export function trackingOverdue(order: Pick<TrackedOrder, 'dueAt' | 'orderState'>, now: Date = new Date()) {
  if (!order.dueAt || order.orderState !== 'active') return false
  const due = jakartaDayStart(order.dueAt)
  return due !== null && due < jakartaDayStart(now)!
}

// Kolom date dikirim sebagai "YYYY-MM-DD" (tengah malam Jakarta); timestamp dibaca apa adanya.
function jakartaDayStart(value: string | Date): number | null {
  if (value instanceof Date) return Date.parse(`${jakartaDayKey(value)}T00:00:00+07:00`)
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return Date.parse(`${value}T00:00:00+07:00`)
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : Date.parse(`${jakartaDayKey(date)}T00:00:00+07:00`)
}

function jakartaDayKey(date: Date) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Jakarta' }).format(date)
}

const dateFormatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' })
const dateTimeFormatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' })

export function formatTrackingDate(value: string | null | undefined) {
  if (!value) return '-'
  const start = jakartaDayStart(value)
  return start === null ? '-' : dateFormatter.format(new Date(start))
}

export function formatTrackingDateTime(value: string | null | undefined) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateTimeFormatter.format(date)
}
