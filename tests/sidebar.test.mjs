import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function compile(file, dependencies = {}) {
  const exports = {}
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', source)(exports, name => dependencies[name])
  return exports
}
const access = compile('src/lib/access-control.ts')
const jsx = (type, props) => ({ type, props })
function links(role, pathname) {
  const { default: Sidebar } = compile('src/components/layout/sidebar.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'Link' }, 'next/image': { default: 'Image' }, 'lucide-react': {},
    'next/navigation': { usePathname: () => pathname }, '@/lib/access-control': access,
    '@/lib/production-board': { useOnlineConnection: () => ({ profile: { role } }) }, './customer-service-link': { default: 'CustomerServiceLink' },
  })
  const nav = Sidebar({ collapsed: false }).props.children.find(child => child.type === 'nav')
  return nav.props.children.map(link => link.props)
}

test('only the Designer has Board Desain in the sidebar, right below Board Produksi', () => {
  assert.deepEqual(links('designer', '/schedule').map(link => link.title), ['Dashboard', 'Board Produksi', 'Board Desain', 'Laporan Proses', 'Laporan Arsip'])
  for (const role of ['manager', 'customer_service', 'operator']) assert.ok(!links(role, '/schedule').some(link => link.href === '/schedule/desain'), role)
  assert.deepEqual(links('operator', '/schedule').map(link => link.href), ['/schedule', '/archives'])
})

test('the sidebar marks one page at a time', () => {
  const current = pathname => links('designer', pathname).filter(link => link['aria-current']).map(link => link.title)
  assert.deepEqual(current('/schedule'), ['Board Produksi'])
  assert.deepEqual(current('/schedule/desain'), ['Board Desain'])
  assert.deepEqual(current('/orders'), [])
})
