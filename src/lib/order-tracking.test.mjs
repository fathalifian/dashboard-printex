import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function compile(file) {
  const exports = {}
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', compiled)(exports, () => ({}))
  return exports
}
const tracking = compile('./order-tracking.ts')

const stage = (code, sequence, status) => ({ code, sequence, status, enteredAt: null })

test('query is trimmed and must be 4-40 characters', () => {
  assert.equal(tracking.normalizeTrackingQuery('  SPK   1100 '), 'SPK 1100')
  assert.equal(tracking.isTrackingQueryValid('081 804'), true)
  assert.equal(tracking.isTrackingQueryValid('123'), false)
  assert.equal(tracking.isTrackingQueryValid(' '.repeat(10)), false)
  assert.equal(tracking.isTrackingQueryValid('x'.repeat(41)), false)
})

test('progress skips stages the order never visited', () => {
  const order = {
    archived: false,
    stages: [
      stage('ORDER_IN', 1, 'done'), stage('DESIGN', 2, 'skipped'), stage('DESIGN_DONE', 3, 'done'),
      stage('PRINTING', 4, 'current'), stage('PRESS', 5, 'pending'), stage('DONE', 6, 'pending'), stage('ARCHIVE', 7, 'pending'),
    ],
  }
  // Two visible stages come before the current one (design is skipped), so it sits at index 2 of 6 visible stages.
  assert.equal(tracking.trackingProgress(order), Math.round((2.5 / 6) * 100))
  assert.equal(tracking.trackingProgress({ ...order, archived: true }), 100)
})

test('DTF orders use the DTF label for the printing stage', () => {
  assert.equal(tracking.trackingStageLabel('PRINTING', 'DTF'), 'Proses DTF')
  assert.equal(tracking.trackingStageLabel('PRINTING', 'sublim'), 'Proses Sublim')
  assert.equal(tracking.trackingStageLabel('DESIGN', 'DTF'), 'Proses Desain')
})

test('overdue follows the Jakarta calendar day and ignores finished orders', () => {
  const now = new Date('2026-09-10T02:00:00+07:00')
  assert.equal(tracking.trackingOverdue({ dueAt: '2026-09-09', orderState: 'active' }, now), true)
  assert.equal(tracking.trackingOverdue({ dueAt: '2026-09-10', orderState: 'active' }, now), false)
  assert.equal(tracking.trackingOverdue({ dueAt: '2026-09-01', orderState: 'completed' }, now), false)
  assert.equal(tracking.trackingOverdue({ dueAt: null, orderState: 'active' }, now), false)
})

test('dates are shown in Indonesian format for Jakarta time', () => {
  assert.equal(tracking.formatTrackingDate('2026-09-03'), '3 Sep 2026')
  assert.equal(tracking.formatTrackingDate(null), '-')
})
