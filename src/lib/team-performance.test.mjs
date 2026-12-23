import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function compile(file, dependencies = {}) {
  const exports = {}
  new Function('exports', 'require', ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, name => dependencies[name])
  return exports
}
const { createTeamPerformance, performanceBars } = compile('src/lib/team-performance.ts', { './process-metrics': compile('src/lib/process-metrics.ts'), './pending-orders': compile('src/lib/pending-orders.ts') })
const teamPerformance = (orders, history, start, end) => createTeamPerformance(orders, history)({ start, end })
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

test('the chart shows a week for one day, days up to a month and weeks beyond; the bars add up to the period', () => {
  const today = performanceBars('2026-12-23', '2026-12-23')
  assert.deepEqual([today.unit, today.bars.length, today.bars[0].start, today.bars[6].end], ['recent', 7, '2026-12-17', '2026-12-23'])
  const month = performanceBars('2026-12-01', '2026-12-31')
  assert.deepEqual([month.unit, month.bars.length, month.bars[30].end], ['day', 31, '2026-12-31'])
  const quarter = performanceBars('2026-10-01', '2027-01-01')
  assert.deepEqual([quarter.unit, quarter.bars.length, quarter.bars[0], quarter.bars.at(-1)], ['week', 14, { start: '2026-10-01', end: '2026-10-07' }, { start: '2026-12-31', end: '2027-01-01' }])
  const work = createTeamPerformance(orders, history)
  assert.equal(quarter.bars.reduce((sum, bar) => sum + work(bar).customerService.count, 0), work({ start: '2026-10-01', end: '2027-01-01' }).customerService.count)
})
