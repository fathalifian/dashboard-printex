import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function compile(file, dependencies = {}) {
  const exports = {}
  new Function('exports', 'require', ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, name => dependencies[name])
  return exports
}
const { teamPerformance } = compile('src/lib/team-performance.ts', { './process-metrics': compile('src/lib/process-metrics.ts') })
const orders = [{ id: 'design', production_type: 'Jersey', meter: 20 }, { id: 'direct', production_type: 'Sublim', meter: 30.5 }, { id: 'dtf', production_type: ' dtf ', meter: 9 }]
const at = (orderId, stage, kind, occurredAt) => ({ id: orderId + stage + kind + occurredAt, orderId, stage, kind, occurredAt, spkCode: '', customerName: '', actorName: null })
const history = [
  at('design', 'design', 'entered', '2026-12-22T02:00:00Z'), at('design', 'design', 'completed', '2026-12-23T02:00:00Z'), at('design', 'design_done', 'entered', '2026-12-23T02:00:00Z'),
  at('design', 'design_done', 'completed', '2026-12-23T03:00:00Z'), at('design', 'spk', 'entered', '2026-12-23T03:00:00Z'),
  at('direct', 'spk', 'entered', '2026-12-23T04:00:00Z'), at('direct', 'printing', 'completed', '2026-12-23T05:00:00Z'), at('direct', 'press', 'completed', '2026-12-23T06:00:00Z'),
  at('dtf', 'printing', 'completed', '2026-12-23T07:00:00Z'),
]

test('performance counts finished designs, issued SPK, sublim and press per day', () => {
  assert.deepEqual(teamPerformance(orders, history, '2026-12-23', '2026-12-23'), {
    designer: { count: 1, meter: 20 }, customerService: { count: 2, meter: 50.5 }, sublim: { count: 1, meter: 30.5 }, dtf: { count: 1, meter: 9 }, press: { count: 1, meter: 30.5 },
  })
  const before = teamPerformance(orders, history, '2026-12-22', '2026-12-22')
  assert.deepEqual(Object.values(before).map(work => work.count), [0, 0, 0, 0, 0], 'Entering Proses Desain is not a finished design')
})

test('finishing a stage again counts only the first time; days follow Jakarta; deleted orders do not count', () => {
  const again = [...history, at('direct', 'press', 'returned', '2026-12-24T01:00:00Z'), at('direct', 'press', 'completed', '2026-12-24T02:00:00Z'), at('gone', 'press', 'completed', '2026-12-24T02:00:00Z'), at('dtf', 'press', 'completed', 'rusak')]
  assert.equal(teamPerformance(orders, again, '2026-12-24', '2026-12-24').press.count, 0)
  assert.equal(teamPerformance(orders, again, '2026-12-23', '2026-12-24').press.count, 1)
  const night = [at('direct', 'press', 'completed', '2026-12-23T17:30:00Z')]
  assert.deepEqual(['2026-12-23', '2026-12-24'].map(day => teamPerformance(orders, night, day, day).press.count), [0, 1])
})
