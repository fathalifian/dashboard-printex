import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const exports = {}
new Function('exports', ts.transpileModule(readFileSync('src/lib/spk-pdf.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports)
const { buildSpkPdf, wrapText, layoutLength, layoutSpk, SPK_PAGE } = exports
const order = { spkCode: 'SPK-0000000410', productionType: 'Sublim', customer: 'Kak Yusuf (Good News)', orderDate: '2026-09-18', dueDate: '2026-09-19', fabric: 'POLIMICRO', meter: 6.5, paperWidth: '1.8', fileTitle: 'SUB.180926.710.flag.cdr', notes: 'Kirim ✨ besok' }
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0x80, 0xff, 0xd9])
const latin = bytes => Buffer.from(bytes).toString('latin1')

test('the SPK PDF is structurally valid and carries every order field', () => {
  for (const image of [null, { jpeg, width: 1200, height: 1600 }]) {
    const file = latin(buildSpkPdf(order, image))
    assert.ok(file.startsWith('%PDF-1.4') && file.endsWith('%%EOF\n'))
    const xref = Number(/startxref\n(\d+)/.exec(file)[1])
    assert.equal(file.slice(xref, xref + 4), 'xref')
    const offsets = [...file.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map(match => Number(match[1]))
    assert.equal(offsets.length, image ? 7 : 6)
    offsets.forEach((offset, index) => assert.ok(file.startsWith(`${index + 1} 0 obj`, offset)))
    const content = /\/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/.exec(file)
    assert.equal(content[2].length, Number(content[1]))
    for (const text of ['SPK-0000000410', 'SUBLIM', 'Kak Yusuf \\(Good News\\)', '18 September 2026', '19 September 2026', 'POLIMICRO', '6,5 METER X 1,8', 'SUB.180926.710.flag.cdr', 'Kirim ? besok', 'Diterima Oleh,']) assert.ok(file.includes(`(${text}) Tj`), text)
    assert.equal(file.includes('/Im1 Do'), !!image)
    for (const row of ['1. Jenis Kain', '2. Lebar Kain', '3. Panjang Layout', '4. Judul File']) assert.ok(file.includes(`(${row}) Tj`), row)
    assert.doesNotMatch(file, /Aplikasi Produk|Jumlah Produksi/)
    assert.match(file, /0\.831 0\.000 0\.000 rg 513 760\.00 38 38 re f 1 g [\d. mlc]+ h f Q/, 'Red logo square with the white mark, top right')
  }
})

test('long names wrap inside their column and empty fields print a dash', () => {
  const lines = wrapText('SUB.180926.' + 'PANJANG_SEKALI_'.repeat(10) + '.cdr', 10, 300)
  assert.ok(lines.length > 1)
  assert.equal(lines.join(''), 'SUB.180926.' + 'PANJANG_SEKALI_'.repeat(10) + '.cdr')
  assert.deepEqual(wrapText('a b', 10, 300), ['a b'])
  assert.equal(layoutLength(12, null), '12 METER')
  assert.ok(latin(buildSpkPdf({ ...order, fabric: null, fileTitle: null, notes: null, paperWidth: null })).includes('(-) Tj'))
})

test('the preview layout holds the same text as the PDF and stays inside the page', () => {
  const photo = { width: 4000, height: 500 }
  const items = layoutSpk({ ...order, notes: 'catatan panjang '.repeat(80) }, photo)
  const file = latin(buildSpkPdf({ ...order, notes: 'catatan panjang '.repeat(80) }, { jpeg, ...photo }))
  for (const item of items) {
    if (item.kind === 'text') {
      assert.ok(file.includes(`(${item.value.replace(/[\\()]/g, '\\$&')}) Tj`), item.value)
      assert.ok(item.x >= 40 && item.x + item.width <= SPK_PAGE.width - 40 && item.y < SPK_PAGE.height - 40, item.value)
    }
  }
  const image = items.find(item => item.kind === 'image')
  assert.ok(Math.abs(image.width / image.height - 8) < 0.001, 'The photo keeps its proportions')
})

test('a DTF SPK has no fabric rows', () => {
  const file = latin(buildSpkPdf({ ...order, productionType: 'DTF', paperWidth: '0.6' }))
  assert.doesNotMatch(file, /Jenis Kain|Lebar Kain|POLIMICRO/)
  for (const row of ['1. Panjang Layout', '2. Judul File']) assert.ok(file.includes(`(${row}) Tj`), row)
})
