import type ExcelJS from 'exceljs'
import { ENTRY_STAGES, STAGE_LABEL, TIMED_STAGES, type ArchiveSummary, type ArchiveVisit } from './archive-export'

type Excel = typeof ExcelJS
type Cell = string | number | Date | null

// Excel tidak menyimpan zona waktu: tulis jam dinding Asia/Jakarta (UTC+7).
const JAKARTA = 7 * 3600000
const moment = (iso: string | null) => iso ? new Date(Date.parse(iso) + JAKARTA) : null
const day = (date: string | null) => date ? new Date(`${date}T00:00:00Z`) : null
const span = (milliseconds: number | null) => milliseconds === null ? null : milliseconds / 86400000
const label = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

const BRAND = 'FFBB2026', HEADER = 'FFF1F5F9', ZEBRA = 'FFF8FAFC', LINE = 'FFE2E8F0', MUTED = 'FF64748B'
const DATE = 'dd/mm/yyyy', TIME = 'dd/mm/yyyy hh:mm', DURATION = '[h]:mm', METER = '#,##0.00'

type Column = { header: string; width: number; format?: string; align?: 'left' | 'center' | 'right' }
type Group = { title: string; span: number }

function sheet(workbook: InstanceType<Excel['Workbook']>, name: string, title: string, subtitle: string, groups: Group[], columns: Column[], rows: Cell[][], shade: (index: number) => boolean) {
  const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }], properties: { defaultRowHeight: 18 } })
  ws.columns = columns.map(column => ({ width: column.width }))
  const last = columns.length
  ws.mergeCells(1, 1, 1, last); ws.mergeCells(2, 1, 2, last)
  Object.assign(ws.getCell(1, 1), { value: title, font: { bold: true, size: 14, color: { argb: BRAND } } })
  Object.assign(ws.getCell(2, 1), { value: subtitle, font: { size: 10, color: { argb: MUTED } } })
  ws.getRow(1).height = 24
  const border = { style: 'thin' as const, color: { argb: LINE } }
  const borders = { top: border, left: border, bottom: border, right: border }
  // Baris 3: kelompok kolom; baris 4: judul kolom.
  let start = 1
  for (const group of groups) {
    if (group.span > 1) ws.mergeCells(3, start, 3, start + group.span - 1)
    const cell = ws.getCell(3, start)
    cell.value = group.title
    for (let col = start; col < start + group.span; col++) Object.assign(ws.getCell(3, col), {
      font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } },
      alignment: { horizontal: 'center', vertical: 'middle' }, border: borders })
    start += group.span
  }
  const header = ws.getRow(4)
  header.values = columns.map(column => column.header)
  header.height = 32
  header.eachCell(cell => Object.assign(cell, { font: { bold: true }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER } },
    alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }, border: borders }))
  rows.forEach((values, index) => {
    const row = ws.addRow(values)
    columns.forEach((column, col) => {
      const cell = row.getCell(col + 1)
      cell.border = borders
      cell.alignment = { vertical: 'middle', horizontal: column.align ?? (column.format ? 'center' : 'left') }
      if (column.format) cell.numFmt = column.format
      if (shade(index)) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } }
    })
  })
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + rows.length, column: last } }
  return ws
}

export async function buildArchiveWorkbook(Excel: Excel, records: { summaries: ArchiveSummary[]; visits: ArchiveVisit[] }, period: { start: string; end: string }) {
  const workbook = new Excel.Workbook()
  workbook.creator = 'Printex Dashboard'
  workbook.created = new Date()
  const periodText = period.start === period.end ? label(period.start) : `${label(period.start)} – ${label(period.end)}`
  const made = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })
  const { summaries, visits } = records

  const dataColumns: Column[] = [
    { header: 'No', width: 5, align: 'center' }, { header: 'SPK', width: 16 }, { header: 'Customer', width: 24 },
    { header: 'Jenis Produksi', width: 14 }, { header: 'Meter', width: 10, format: METER, align: 'right' },
    { header: 'Lebar Kertas (m)', width: 10, format: '0.0' }, { header: 'Prioritas', width: 10, align: 'center' },
    { header: 'Tanggal Order', width: 13, format: DATE }, { header: 'Tenggat', width: 13, format: DATE },
    { header: 'Penyerahan', width: 12, align: 'center' },
  ]
  const entryColumns: Column[] = [...ENTRY_STAGES.map(stage => STAGE_LABEL[stage]), 'Diterima Customer', 'Masuk Laporan Arsip']
    .map(header => ({ header, width: 17, format: TIME }))
  const durationColumns: Column[] = [...TIMED_STAGES.map(stage => STAGE_LABEL[stage]), 'Total Produksi (s/d Order Selesai)', 'Order Dibuat s/d Diterima']
    .map(header => ({ header: `${header} (jam:mnt)`, width: 15, format: DURATION }))
  const summarySheet = sheet(workbook, 'Ringkasan Order', 'Riwayat Order Arsip — Printex',
    `Masuk laporan arsip ${periodText} · ${summaries.length} order · dibuat ${made}`,
    [{ title: 'Data Order', span: dataColumns.length }, { title: 'Waktu Masuk Tiap Tahap', span: entryColumns.length },
      { title: 'Lama di Tiap Tahap', span: durationColumns.length + 1 }],
    [...dataColumns, ...entryColumns, ...durationColumns, { header: 'Dikembalikan (kali)', width: 12, align: 'center' }],
    summaries.map((order, index) => [
      index + 1, order.spk, order.customer, order.productionType, order.meter, order.paperWidth, order.priority ? 'Ya' : 'Tidak',
      day(order.orderDate), day(order.dueDate), order.delivery,
      ...ENTRY_STAGES.map(stage => moment(order.entries[stage])), moment(order.archivedAt), moment(order.finalizedAt),
      ...TIMED_STAGES.map(stage => span(order.durations[stage])), span(order.productionMilliseconds), span(order.totalMilliseconds),
      order.returns,
    ]),
    index => index % 2 === 1)
  // Baris total meter dan rata-rata lama tiap tahap (sel kosong tidak ikut dirata-rata).
  if (summaries.length) {
    const first = 5, lastRow = 4 + summaries.length
    const row = summarySheet.addRow([])
    const letter = (col: number) => summarySheet.getColumn(col).letter
    row.getCell(3).value = 'Total / rata-rata'
    row.getCell(5).value = { formula: `SUM(${letter(5)}${first}:${letter(5)}${lastRow})`, result: summaries.reduce((sum, order) => sum + order.meter, 0) }
    row.getCell(5).numFmt = METER
    const from = dataColumns.length + entryColumns.length + 1
    durationColumns.forEach((_, offset) => {
      const cell = row.getCell(from + offset)
      cell.value = { formula: `IFERROR(AVERAGE(${letter(from + offset)}${first}:${letter(from + offset)}${lastRow}),"")` }
      cell.numFmt = DURATION
      cell.alignment = { horizontal: 'center' }
    })
    row.eachCell({ includeEmpty: true }, cell => { cell.font = { bold: true }; cell.border = { top: { style: 'medium', color: { argb: BRAND } } } })
  }

  let group = 0, previous = ''
  const shading = visits.map(visit => { if (visit.spk !== previous) { group++; previous = visit.spk } return group % 2 === 0 })
  sheet(workbook, 'Jejak Proses', 'Jejak Proses per Order — Printex',
    `Setiap baris = satu kunjungan tahap (kunjungan ulang setelah dikembalikan tercatat terpisah) · ${periodText}`,
    [{ title: 'Order', span: 3 }, { title: 'Perjalanan Tahap', span: 5 }],
    [{ header: 'SPK', width: 16 }, { header: 'Customer', width: 24 }, { header: 'Urutan', width: 8, align: 'center' },
      { header: 'Tahap', width: 22 }, { header: 'Masuk', width: 17, format: TIME }, { header: 'Keluar', width: 17, format: TIME },
      { header: 'Lama (jam:mnt)', width: 13, format: DURATION }, { header: 'Keterangan', width: 30 }],
    visits.map(visit => [visit.spk, visit.customer, visit.step, visit.stage, moment(visit.enteredAt), moment(visit.leftAt),
      span(visit.milliseconds), visit.returned ? 'Dikembalikan ke tahap sebelumnya' : visit.leftAt ? '' : 'Tahap akhir']),
    index => shading[index])

  const notes = workbook.addWorksheet('Keterangan')
  notes.columns = [{ width: 30 }, { width: 90 }]
  const lines: [string, string][] = [
    ['Periode', `Order yang masuk laporan arsip ${periodText}.`],
    ['Waktu', 'Semua jam memakai waktu Indonesia Barat (WIB).'],
    ['Waktu Masuk Tiap Tahap', 'Saat order pertama kali masuk tahap tersebut. Kosong = tahap dilewati (order langsung Penerbitan SPK, atau Press untuk DTF).'],
    ['Lama di Tiap Tahap', 'Total waktu order berada di tahap itu, termasuk kunjungan ulang setelah dikembalikan. Format jam:menit.'],
    ['Total Produksi', 'Dari masuk Desain (atau Penerbitan SPK bila order sudah punya desain) sampai Order Selesai.'],
    ['Order Dibuat s/d Diterima', 'Dari order dibuat sampai dikonfirmasi diterima customer.'],
    ['Jejak Proses', 'Urutan lengkap perpindahan tahap tiap order, termasuk saat dikembalikan ke tahap sebelumnya.'],
  ]
  Object.assign(notes.getCell('A1'), { value: 'Keterangan', font: { bold: true, size: 14, color: { argb: BRAND } } })
  lines.forEach(([name, text], index) => {
    const row = notes.getRow(index + 3)
    row.values = [name, text]
    row.getCell(1).font = { bold: true }
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' }
  })
  return workbook.xlsx.writeBuffer()
}
