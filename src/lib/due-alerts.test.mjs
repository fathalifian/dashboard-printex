import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const exports = {}
new Function('exports', ts.transpileModule(readFileSync(new URL('./due-alerts.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(exports)
const { dueAlerts } = exports
const order = (id, due_at, extra = {}) => ({ id, due_at, order_state: 'active', board_stage: 'design', ...extra })

test('late orders first (longest first), then due today and tomorrow; later, finished and undated orders are left out', () => {
  const alerts = dueAlerts([
    order('tomorrow', '2026-12-09'), order('today', '2026-12-08'), order('late1', '2026-12-07'), order('late5', '2026-12-03'),
    order('later', '2026-12-10'), order('done', '2026-12-01', { board_stage: 'done', order_state: 'completed' }),
    order('archived', '2026-12-01', { board_stage: 'archive' }), order('nodate', ''),
  ], '2026-12-08')
  assert.deepEqual(alerts.map(alert => [alert.order.id, alert.level, alert.days]), [
    ['late5', 'overdue', 5], ['late1', 'overdue', 1], ['today', 'today', 0], ['tomorrow', 'tomorrow', -1],
  ])
})
