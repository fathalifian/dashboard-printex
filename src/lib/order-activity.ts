// Riwayat aktivitas order (tabel order_activity, supabase/schema/14_riwayat_dan_lacak.sql): teks untuk tampilan.

import { DESIGN_STATUS_LABEL, type DesignStatus } from './process-metrics'

export type ActivityRow = { action: string; changes: Record<string, unknown> | null; actor_name: string | null; occurred_at: string }
export type ActivityEntry = { title: string; actor: string; occurredAt: string; details: string[] }

const TITLES: Record<string, string> = {
  create: 'Order dibuat', edit: 'Order diubah', move: 'Tahap dipindah', machine: 'Mesin print diganti',
  photo: 'Foto diperbarui', archive: 'Masuk arsip', finish: 'Arsip diselesaikan', issue: 'SPK diterbitkan', design: 'Status desain diubah', delete: 'Order dihapus',
}
const FIELDS: Record<string, string> = {
  stage: 'Tahap', spk: 'SPK', customer: 'Customer', phone: 'No. WhatsApp', type: 'Jenis produksi', meter: 'Meter',
  paper: 'Lebar kertas', fabric: 'Jenis kain', file_title: 'Judul file', customer_type: 'Tipe customer', order_date: 'Tanggal order', due: 'Tenggat',
  notes: 'Catatan', machine: 'Mesin print', delivery: 'Penyerahan', design: 'Desain',
}
const DELIVERY: Record<string, string> = { pickup: 'Diambil', delivery: 'Dikirim', received: 'Diterima customer' }

function day(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function show(field: string, value: unknown) {
  if (value === null || value === undefined || value === '') return '—'
  if (field === 'phone') return value ? 'ada' : 'kosong'
  if (field === 'customer_type') return value === 'priority' ? 'Prioritas' : 'Reguler'
  if (field === 'order_date' || field === 'due') return day(String(value))
  if (field === 'paper') return `${String(value).replace('.', ',')} m`
  if (field === 'meter') return `${String(value).replace('.', ',')} m`
  if (field === 'design') return DESIGN_STATUS_LABEL[value as DesignStatus] ?? String(value)
  if (field === 'delivery') return DELIVERY[String(value)] ?? String(value)
  return String(value)
}

function photoTitle(change: unknown) {
  const [before, after] = Array.isArray(change) ? change : []
  return !before && after ? 'Foto ditambahkan' : before && !after ? 'Foto dihapus' : 'Foto diganti'
}

/** One entry per change. Rows written in the same transaction by the same person (order + customer name) are merged. */
export function activityEntries(rows: readonly ActivityRow[]): ActivityEntry[] {
  const merged: ActivityRow[] = []
  for (const row of rows) {
    const previous = merged.at(-1)
    if (previous && previous.action === 'edit' && row.action === 'edit' && previous.occurred_at === row.occurred_at && previous.actor_name === row.actor_name) {
      previous.changes = { ...previous.changes, ...row.changes }
    } else merged.push({ ...row, changes: { ...row.changes } })
  }
  return merged.map(row => {
    const changes = row.changes ?? {}
    const details = Object.entries(changes).filter(([field]) => field in FIELDS).map(([field, change]) => {
      const [before, after] = Array.isArray(change) ? change : [null, change]
      return field === 'notes' ? `Catatan diubah${after ? `: "${String(after)}"` : ' (dikosongkan)'}` : `${FIELDS[field]}: ${show(field, before)} → ${show(field, after)}`
    })
    return {
      title: row.action === 'photo' ? photoTitle(changes.photo) : TITLES[row.action] ?? 'Perubahan',
      actor: row.actor_name || 'Sistem',
      occurredAt: row.occurred_at,
      details,
    }
  })
}
