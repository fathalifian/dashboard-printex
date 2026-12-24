// Surat Perintah Kerja as a one-page A4 PDF, laid out like the paper form used in production.
// The preview page and the PDF draw the same layout. The PDF is written directly
// (Helvetica, lines and one JPEG), so no PDF library is needed.

export type SpkData = {
  spkCode: string; productionType: string; customer: string; orderDate: string; dueDate: string
  fabric?: string | null; meter: number; paperWidth?: string | null; fileTitle?: string | null; notes?: string | null
}
export type SpkImage = { jpeg: Uint8Array; width: number; height: number }
/** Everything on the page, in points from the top-left corner; a text's y is its baseline. */
export type SpkItem =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'text'; value: string; x: number; y: number; size: number; bold: boolean; width: number }
  | { kind: 'image'; x: number; y: number; width: number; height: number }
  | { kind: 'logo'; x: number; y: number; size: number }

export const LOGO_RED = '#d40000'
// The white mark of public/printex-brand.jpeg on its red square, as a path in a 1932-unit square.
// Drawn as a vector so it prints sharp and needs no download.
const LOGO_MARK: Array<['M' | 'L' | 'C', ...number[]]> = [
  ['M', 475, 417], ['L', 1130, 417], ['C', 1311, 417, 1458, 564.5, 1458, 746.5], ['C', 1458, 928.5, 1311, 1076, 1130, 1076],
  ['L', 1130, 1515], ['L', 475, 1515], ['L', 475, 856], ['L', 693, 856], ['L', 693, 1296], ['L', 912, 1296], ['L', 912, 856], ['L', 1130, 856],
  ['C', 1190.5, 856, 1239.5, 807, 1239.5, 746.5], ['C', 1239.5, 686, 1190.5, 637, 1130, 637], ['L', 475, 637],
]
const logoMark = (item: { x: number; y: number; size: number }) => LOGO_MARK.map(([command, ...points]) =>
  ({ command, points: points.map((value, index) => (index % 2 ? item.y : item.x) + value * item.size / 1932) }))
export const logoSvgPath = (item: { x: number; y: number; size: number }) => `${logoMark(item).map(({ command, points }) => command + points.map(value => value.toFixed(3)).join(' ')).join('')}Z`

// Advance widths of Helvetica for the characters 32–126, per 1000 units of font size.
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
const REPLACEMENTS: Record<string, string> = { '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '•': '·', '…': '...' }

/** The standard PDF fonts cover Latin-1; accents beyond it lose their mark and anything else becomes "?". */
function latin(text: string) {
  return [...text].map(char => {
    const plain = REPLACEMENTS[char] ?? char
    if (/^[\x20-\x7e\xa0-\xff]*$/.test(plain)) return plain
    if (/\s/.test(char)) return ' '
    const base = char.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')
    return base || (/\p{M}|\u200d|\ufe0f/u.test(char) ? '' : '?')
  }).join('')
}
const textWidth = (text: string, size: number) => [...text].reduce((sum, char) => sum + (WIDTHS[char.charCodeAt(0) - 32] ?? 600), 0) * size / 1000

/** Wraps at spaces; a file name longer than the line breaks anywhere. */
export function wrapText(value: string, size: number, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of value.split(/\r?\n/)) {
    let line = ''
    for (const word of latin(paragraph).split(' ')) {
      const joined = line ? `${line} ${word}` : word
      if (textWidth(joined, size) <= maxWidth) { line = joined; continue }
      if (line) lines.push(line)
      line = ''
      for (const char of word) {
        if (textWidth(line + char, size) > maxWidth) { lines.push(line); line = '' }
        line += char
      }
    }
    lines.push(line)
  }
  return lines
}

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
function longDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return MONTHS[month - 1] && day ? `${day} ${MONTHS[month - 1]} ${year}` : '-'
}
const decimal = (value: number | string) => String(Number(value)).replace('.', ',')
export function layoutLength(meter: number, paperWidth?: string | null) {
  return `${decimal(meter)} METER${paperWidth ? ` X ${decimal(paperWidth)}` : ''}`
}

export const SPK_PAGE = { width: 595, height: 842 }
const LEFT = 40, RIGHT = 555, TOP = 40, BOTTOM = 802

export function layoutSpk(data: SpkData, image?: { width: number; height: number } | null): SpkItem[] {
  const items: SpkItem[] = []
  const line = (x1: number, y1: number, x2: number, y2: number) => items.push({ kind: 'line', x1, y1, x2, y2 })
  const text = (value: string, x: number, y: number, size = 10, bold = false) =>
    items.push({ kind: 'text', value: latin(value), x, y, size, bold, width: textWidth(latin(value), size) })
  const centered = (value: string, x1: number, x2: number, y: number, size = 10, bold = false) => text(value, (x1 + x2 - textWidth(latin(value), size)) / 2, y, size, bold)

  text('PRINTEX SALATIGA', LEFT + 6, TOP + 16, 12, true)
  // The logo has its own cell in the top-right corner, next to both title rows.
  const logoLeft = RIGHT - 46
  items.push({ kind: 'logo', x: logoLeft + 4, y: TOP + 4, size: 38 })
  line(logoLeft, TOP, logoLeft, TOP + 46)
  line(LEFT, TOP + 24, logoLeft, TOP + 24)
  centered('Surat Perintah Kerja', LEFT, RIGHT, TOP + 39, 12, true)
  line(LEFT, TOP + 46, RIGHT, TOP + 46)

  let y = TOP + 62
  const field = (label: string, value: string, x: number, colon: number, width: number, top: number) => {
    text(label, x, top); text(':', colon, top)
    const lines = wrapText(value || '-', 10, width).slice(0, 3)
    lines.forEach((part, index) => text(part, colon + 9, top + index * 13))
    return lines.length
  }
  field('No Doc', data.spkCode, LEFT + 6, 108, 200, y)
  field('Tanggal', longDate(data.orderDate), 345, 435, 105, y)
  field('Jenis', data.productionType.toUpperCase(), LEFT + 6, 108, 200, y + 15)
  field('Estimasi Selesai', longDate(data.dueDate), 345, 435, 105, y + 15)
  y += 30 + (field('Customer', data.customer, LEFT + 6, 108, 210, y + 30) - 1) * 13 + 8

  // Keterangan | Deskripsi | paraf
  const labelEnd = 170, paraf = 480, tableTop = y
  line(LEFT, y, RIGHT, y)
  centered('Keterangan', LEFT, labelEnd, y + 12); centered('Deskripsi', labelEnd, paraf, y + 12); centered('paraf', paraf, RIGHT, y + 12)
  y += 17
  line(LEFT, y, RIGHT, y)
  const rows: Array<[string, string]> = [
    // DTF prints on film, so its SPK has no fabric rows.
    ...(data.productionType.trim().toUpperCase() === 'DTF' ? [] : [['Jenis Kain', data.fabric ?? ''], ['Lebar Kain', '']] as Array<[string, string]>),
    ['Panjang Layout', layoutLength(data.meter, data.paperWidth)], ['Judul File', data.fileTitle ?? ''],
  ]
  rows.forEach(([label, value], index) => {
    const lines = wrapText(value || '-', 10, paraf - labelEnd - 10)
    text(`${index + 1}. ${label}`, LEFT + 6, y + 12)
    lines.forEach((part, row) => text(part, labelEnd + 5, y + 12 + row * 13))
    y += 17 + (lines.length - 1) * 13
    line(LEFT, y, index === rows.length - 1 ? RIGHT : paraf, y)
  })
  line(labelEnd, tableTop, labelEnd, y); line(paraf, tableTop, paraf, y)

  // Signatures at the bottom; notes sit right above them and the photo takes the space left.
  const signTop = BOTTOM - 85
  line(LEFT, signTop, RIGHT, signTop); line(LEFT, signTop + 17, RIGHT, signTop + 17)
  const column = (RIGHT - LEFT) / 4
  ;['Dibuat Oleh,', 'Diketahui Oleh,', 'Disetujui Oleh,', 'Diterima Oleh,'].forEach((label, index) => {
    centered(label, LEFT + column * index, LEFT + column * (index + 1), signTop + 12, 9)
    if (index) line(LEFT + column * index, signTop, LEFT + column * index, BOTTOM)
  })
  let imageBottom = signTop - 14
  if (data.notes?.trim()) {
    let lines = wrapText(data.notes.trim(), 10, RIGHT - LEFT - 16)
    if (lines.length > 8) lines = [...lines.slice(0, 7), `${lines[7].slice(0, 80)}...`]
    const notesTop = signTop - 12 - lines.length * 13
    text('Catatan:', LEFT + 8, notesTop - 4, 10, true)
    lines.forEach((part, index) => text(part, LEFT + 8, notesTop + 9 + index * 13))
    imageBottom = notesTop - 24
  }
  line(LEFT, TOP, RIGHT, TOP); line(LEFT, BOTTOM, RIGHT, BOTTOM); line(LEFT, TOP, LEFT, BOTTOM); line(RIGHT, TOP, RIGHT, BOTTOM)
  if (image) {
    const top = y + 14, maxWidth = RIGHT - LEFT - 40
    const scale = Math.min(maxWidth / image.width, (imageBottom - top) / image.height)
    const width = image.width * scale, height = image.height * scale
    const offset = top + (imageBottom - top - height) / 2
    items.push({ kind: 'image', x: (SPK_PAGE.width - width) / 2, y: offset, width, height })
  }
  return items
}

export function buildSpkPdf(data: SpkData, image?: SpkImage | null): Uint8Array<ArrayBuffer> {
  // PDF counts from the bottom of the page.
  const up = (y: number) => (SPK_PAGE.height - y).toFixed(2)
  const logo = (item: { x: number; y: number; size: number }) => `q ${[1, 3, 5].map(at => (parseInt(LOGO_RED.slice(at, at + 2), 16) / 255).toFixed(3)).join(' ')} rg ${item.x} ${up(item.y + item.size)} ${item.size} ${item.size} re f 1 g ${logoMark(item)
    .map(({ command, points }) => `${points.map((value, index) => index % 2 ? up(value) : value.toFixed(2)).join(' ')} ${command.toLowerCase()}`).join(' ')} h f Q`
  const content = ['0.8 w', ...layoutSpk(data, image).map(item =>
    item.kind === 'line' ? `${item.x1} ${up(item.y1)} m ${item.x2} ${up(item.y2)} l S`
      : item.kind === 'text' ? `BT /${item.bold ? 'F2' : 'F1'} ${item.size} Tf ${item.x.toFixed(2)} ${up(item.y)} Td (${item.value.replace(/[\\()]/g, '\\$&')}) Tj ET`
        : item.kind === 'logo' ? logo(item)
          : `q ${item.width.toFixed(2)} 0 0 ${item.height.toFixed(2)} ${item.x.toFixed(2)} ${up(item.y + item.height)} cm /Im1 Do Q`)].join('\n')
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`
  const objects: Array<[string, Uint8Array?]> = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${SPK_PAGE.width} ${SPK_PAGE.height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >>${image ? ' /XObject << /Im1 7 0 R >>' : ''} >> >>`],
    [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`],
    [font('Helvetica')], [font('Helvetica-Bold')],
  ]
  if (image) objects.push([`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.jpeg.length} >>`, image.jpeg])

  const chunks: Uint8Array[] = [], offsets: number[] = []
  let size = 0
  // Every string here is Latin-1, so one character is one byte.
  const write = (part: string | Uint8Array) => { const bytes = typeof part === 'string' ? Uint8Array.from(part, char => char.charCodeAt(0)) : part; chunks.push(bytes); size += bytes.length }
  write('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  objects.forEach(([body, stream], index) => {
    offsets.push(size)
    write(`${index + 1} 0 obj\n${body}\n`)
    if (stream) { write('stream\n'); write(stream); write('\nendstream\n') }
    write('endobj\n')
  })
  const xref = size
  write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const file = new Uint8Array(size)
  let position = 0
  for (const chunk of chunks) { file.set(chunk, position); position += chunk.length }
  return file
}
