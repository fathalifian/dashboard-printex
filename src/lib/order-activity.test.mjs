import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function load(name) {
  const exports = {}
  new Function('exports', 'require', ts.transpileModule(readFileSync(new URL(name + '.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(exports, load)
  return exports
}
const { activityEntries } = load('./order-activity')
const at = '2026-12-08T03:00:00Z'

test('an edit of the order and the customer name in one save becomes one readable entry', () => {
  const [entry] = activityEntries([
    { action: 'edit', changes: { meter: [20, 25], due: ['2026-12-09', '2026-12-10'] }, actor_name: 'Yoko', occurred_at: at },
    { action: 'edit', changes: { customer: ['Budi', 'Budi Santoso'] }, actor_name: 'Yoko', occurred_at: at },
  ])
  assert.equal(entry.title, 'Order diubah')
  assert.equal(entry.actor, 'Yoko')
  assert.deepEqual(entry.details, ['Meter: 20 m → 25 m', 'Tenggat: 9 Des 2026 → 10 Des 2026', 'Customer: Budi → Budi Santoso'])
})

test('moves, photos, system changes and unknown fields', () => {
  const entries = activityEntries([
    { action: 'move', changes: { stage: ['Proses Desain', 'Menunggu Pembayaran'] }, actor_name: 'Rina', occurred_at: at },
    { action: 'photo', changes: { photo: [false, true] }, actor_name: null, occurred_at: at },
    { action: 'photo', changes: { photo: [true, false] }, actor_name: 'Rina', occurred_at: at },
    { action: 'edit', changes: { notes: ['', ''], version: [1, 2], paper: [1.2, 1.6], customer_type: ['regular', 'priority'] }, actor_name: 'Rina', occurred_at: '2026-12-08T04:00:00Z' },
  ])
  assert.deepEqual(entries[0].details, ['Tahap: Proses Desain → Menunggu Pembayaran'])
  const [status, issued] = activityEntries([
    { action: 'design', changes: { design: ['process', 'review'] }, actor_name: 'Rina', occurred_at: at },
    { action: 'issue', changes: { stage: ['Menunggu Pembayaran', 'Penerbitan SPK'], type: ['', 'DTF'] }, actor_name: 'Rina', occurred_at: at },
  ])
  assert.deepEqual([status.title, status.details], ['Status desain diubah', ['Desain: Proses Desain → Review Customer']])
  assert.deepEqual([issued.title, issued.details], ['SPK diterbitkan', ['Tahap: Menunggu Pembayaran → Penerbitan SPK', 'Jenis produksi: — → DTF']])
  assert.equal(entries[1].title, 'Foto ditambahkan')
  assert.equal(entries[1].actor, 'Sistem')
  assert.equal(entries[2].title, 'Foto dihapus')
  assert.deepEqual(entries[3].details, ['Catatan diubah (dikosongkan)', 'Lebar kertas: 1,2 m → 1,6 m'])
})
