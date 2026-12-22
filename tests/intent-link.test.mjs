import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function load(intent, changes) {
  const exports = {}
  const source = ts.transpileModule(readFileSync('src/components/ui/intent-link.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText
  const jsx = (type, props) => ({ type, props })
  const modules = { react: { useState: () => [intent, value => changes.push(value)] }, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'Link' } }
  new Function('exports', 'require', source)(exports, name => modules[name])
  return exports.default({ href: '/orders/1', title: 'Detail' }).props
}

test('an order link loads its page only after hover, focus or touch', () => {
  const changes = []
  const idle = load(false, changes)
  assert.equal(idle.prefetch, false)
  assert.equal(idle.href, '/orders/1'); assert.equal(idle.title, 'Detail')
  for (const event of ['onMouseEnter', 'onFocus', 'onTouchStart']) idle[event]()
  assert.deepEqual(changes, [true, true, true])
  assert.equal(load(true, changes).prefetch, null)
})

test('links repeated on every order wait for intent', () => {
  // A full board with normal links sent about 250 requests to Supabase each time it was opened.
  for (const file of ['src/components/production/production-board.tsx', 'src/app/(dashboard)/orders/page.tsx', 'src/app/(dashboard)/archives/page.tsx', 'src/components/dashboard/dashboard-lists.tsx']) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /<Link href=\{`\/orders\/\$\{/, file)
  }
})
