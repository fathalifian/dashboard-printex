import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const exports = {}
new Function('exports', ts.transpileModule(readFileSync(new URL('./order-activity.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(exports)
const { activityEntries } = exports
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
    { action: 'move', changes: { stage: ['Order Masuk', 'Proses Desain'] }, actor_name: 'Rina', occurred_at: at },
    { action: 'photo', changes: { photo: [false, true] }, actor_name: null, occurred_at: at },
    { action: 'photo', changes: { photo: [true, false] }, actor_name: 'Rina', occurred_at: at },
    { action: 'edit', changes: { notes: ['', ''], version: [1, 2], customer_type: ['regular', 'priority'] }, actor_name: 'Rina', occurred_at: '2026-12-08T04:00:00Z' },
  ])
  assert.deepEqual(entries[0].details, ['Tahap: Order Masuk → Proses Desain'])
  assert.equal(entries[1].title, 'Foto ditambahkan')
  assert.equal(entries[1].actor, 'Sistem')
  assert.equal(entries[2].title, 'Foto dihapus')
  assert.deepEqual(entries[3].details, ['Catatan diubah (dikosongkan)', 'Tipe customer: Reguler → Prioritas'])
})
