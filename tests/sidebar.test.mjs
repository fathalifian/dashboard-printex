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
    '@/lib/production-board': { useOnlineConnection: () => ({ profile: { role } }) }, './customer-service-link': { default: 'CustomerServiceLink' }, './sidebar-toggle': { default: 'SidebarToggle' },
  })
  const nav = Sidebar({ collapsed: false }).props.children.find(child => child.type === 'nav')
  return nav.props.children.map(link => link.props)
}

test('only the Designer has Board Desain in the sidebar, right below Board Produksi', () => {
  assert.deepEqual(links('designer', '/schedule').map(link => link.title), ['Dashboard', 'Board Produksi', 'Board Desain', 'Laporan Proses', 'Semua Order', 'Laporan Arsip'])
  for (const role of ['manager', 'customer_service', 'operator']) assert.ok(!links(role, '/schedule').some(link => link.href === '/schedule/desain'), role)
  assert.deepEqual(links('operator', '/schedule').map(link => link.href), ['/schedule', '/archives'])
})

test('the sidebar marks one page at a time', () => {
  const current = pathname => links('designer', pathname).filter(link => link['aria-current']).map(link => link.title)
  assert.deepEqual(current('/schedule'), ['Board Produksi'])
  assert.deepEqual(current('/schedule/desain'), ['Board Desain'])
  assert.deepEqual(current('/orders'), ['Semua Order'])
})

test('the header leads back to where a page was opened from; menu pages have no back button', () => {
  const { pageBack } = compile('src/lib/page-back.ts', { './access-control': access })
  const back = (path, from = null, role = 'designer') => pageBack(path, from, role)?.href ?? null
  for (const path of ['/schedule', '/schedule/desain', '/orders', '/reports', '/archives', '/dashboard']) assert.equal(back(path), null, path)
  assert.deepEqual(['schedule', 'schedule/desain', 'archives', 'dashboard'].map(from => back('/orders/1', from)), ['/schedule', '/schedule/desain', '/archives', '/dashboard'])
  assert.deepEqual([back('/orders/1'), back('/orders/1', null, 'operator')], ['/dashboard', '/schedule'])
  assert.equal(back('/orders/1', '/evil.example'), '/dashboard', 'An unknown page is never followed')
  assert.deepEqual([back('/orders/1/edit'), back('/orders/1/edit', 'schedule/desain'), back('/orders/1/terbitkan')], ['/schedule', '/schedule/desain', '/schedule'])
  assert.deepEqual([back('/orders/1/spk', 'archives'), back('/orders/1/spk')], ['/orders/1?from=archives', '/orders/1'])
  assert.deepEqual([back('/orders/new'), back('/orders/new/desain'), back('/orders/new/desain', 'schedule/desain')], ['/orders', '/schedule', '/schedule/desain'])
  assert.deepEqual([back('/admin/akun'), back('/admin/profil', null, 'operator')], ['/dashboard', '/schedule'])
})
