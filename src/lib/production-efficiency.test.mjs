import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const exports = {}
new Function('exports', ts.transpileModule(readFileSync(new URL('./production-efficiency.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(exports)
const { ratio, roundTo, stationLoad, findBottleneck, productivity, growth, previousPeriod } = exports
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)

test('bottleneck is the highest load; above 100% is critical', () => {
  assert.deepEqual(stationLoad(600, 560), { load: 600 / 560, critical: true })
  assert.deepEqual(stationLoad(280, 560), { load: 0.5, critical: false })
  assert.deepEqual(stationLoad(100, null), { load: null, critical: false })
  assert.deepEqual(findBottleneck([{ id: 'sublim', load: 0.9 }, { id: 'press', load: 0.6 }, { id: 'dtf', load: null }]), { id: 'sublim', load: 0.9 })
  assert.equal(findBottleneck([{ id: 'press', load: null }]), null)
  assert.equal(findBottleneck([{ id: 'sublim', load: 0.5 }, { id: 'press', load: 0.5 }]).id, 'sublim', 'Ties keep the upstream station')
})

test('productivity, growth and the previous period', () => {
  assert.equal(productivity(420, 12.5), 33.6)
  assert.equal(productivity(0, 5), null)
  assert.equal(productivity(100, 0), null)
  close(growth(12, 10), 0.2)
  close(growth(8, 10), -0.2)
  assert.equal(growth(5, 0), null)
  assert.equal(growth(null, 10), null)
  assert.deepEqual(previousPeriod('2026-10-13', '2026-10-15'), { start: '2026-10-10', end: '2026-10-12' })
  assert.deepEqual(previousPeriod('2026-10-01', '2026-10-01'), { start: '2026-09-30', end: '2026-09-30' })
  assert.equal(previousPeriod('2026-10-05', '2026-10-01'), null)
})

test('safe division, rounding and edge cases', () => {
  assert.equal(ratio(1, 0), null)
  assert.equal(ratio(null, 5), null)
  assert.equal(ratio(Number.NaN, 5), null)
  assert.equal(roundTo(71.25), 71.3)
  assert.equal(roundTo(0.1 + 0.2, 2), 0.3)
})
