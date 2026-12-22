import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('./access-control.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
const access = {}
new Function('exports', compiled)(access)

test('page access is restricted by role, including direct and nested URLs', () => {
  for (const role of ['operator', 'staff']) {
    for (const path of ['/schedule', '/schedule/', '/archives', '/archives/', '/admin', '/admin/customer-service', '/admin/profil']) assert.equal(access.canAccessPage(role, path), true)
    for (const path of ['/settings/users', '/settings/users/', '/settings/users/new']) assert.equal(access.canAccessPage(role, path), false)
    for (const path of ['/', '/dashboard', '/orders', '/orders/new', '/orders/123', '/orders/123/edit', '/reports', '/history', '/tracking', '/settings', '/dashboard/extra', '/archives/extra', '/admin/profil/extra']) {
      assert.equal(access.canAccessPage(role, path), false, `${role}: ${path}`)
    }
  }
  for (const role of ['owner', 'manager', 'admin', 'customer_service', 'designer']) {
    for (const path of ['/dashboard', '/schedule', '/orders/new', '/orders/123/edit', '/reports', '/archives', '/settings']) assert.equal(access.canAccessPage(role, path), true)
    assert.equal(access.canAccessPage(role, '/settings/users'), ['owner', 'manager'].includes(role))
    assert.equal(access.homePath(role), '/dashboard')
  }
  for (const unknown of [null, undefined, '', 'guest', 'OWNER']) {
    assert.equal(access.canAccessPage(unknown, '/dashboard'), false)
    assert.equal(access.canManageOrders(unknown), false)
    assert.equal(access.canManageUsers(unknown), false)
  }
})

test('Pusat Admin: each role opens only its own menus', () => {
  const pages = ['/admin', '/admin/akun', '/admin/mesin', '/admin/waktu-kerja', '/admin/pengaturan-produk', '/admin/link-stok', '/admin/customer-service', '/admin/profil']
  const allowed = {
    operator: ['/admin', '/admin/customer-service', '/admin/profil'],
    customer_service: ['/admin', '/admin/pengaturan-produk', '/admin/link-stok', '/admin/customer-service', '/admin/profil'],
    designer: ['/admin', '/admin/pengaturan-produk', '/admin/link-stok', '/admin/customer-service', '/admin/profil'],
    manager: pages,
    admin: ['/admin', '/admin/mesin', '/admin/waktu-kerja', '/admin/pengaturan-produk', '/admin/link-stok', '/admin/customer-service', '/admin/profil'],
    owner: ['/admin', '/admin/akun', '/admin/mesin', '/admin/waktu-kerja', '/admin/pengaturan-produk', '/admin/link-stok', '/admin/customer-service', '/admin/profil'],
    central_owner: [],
  }
  for (const [role, paths] of Object.entries(allowed)) for (const path of pages) {
    assert.equal(access.canAccessPage(role, path), paths.includes(path), `${role}: ${path}`)
    assert.equal(access.canAccessPage(role, path + '/'), paths.includes(path), `${role}: ${path}/`)
    if (path !== '/admin' && !paths.includes(path)) assert.equal(access.canAccessPage(role, path + '/detail'), false)
  }
})

test('operators must have both move endpoints inside their four stages', () => {
  const all = ['incoming', 'design', 'design_done', 'printing', 'press', 'done', 'archive']
  const allowed = ['design_done', 'printing', 'press', 'done']
  for (const from of all) {
    assert.equal(access.canDragStage('operator', from), allowed.includes(from))
    for (const to of all) assert.equal(access.canMoveBetweenStages('operator', from, to), allowed.includes(from) && allowed.includes(to), `${from} -> ${to}`)
  }
  assert.equal(access.canManageOrders('operator'), false)
  assert.equal(access.canManageUsers('admin'), false)
  for (const role of ['owner', 'manager']) assert.equal(access.canManageUsers(role), true)
  for (const role of ['customer_service', 'designer', 'operator']) { assert.equal(access.canManageUsers(role), false); assert.equal(access.canManageProduction(role), false) }
  for (const role of ['manager', 'customer_service', 'designer']) for (const from of all) for (const to of all) assert.equal(access.canMoveBetweenStages(role, from, to), true)
  assert.equal(access.homePath('operator'), '/schedule')
  assert.ok(access.canAccessPage('operator', access.homePath('operator')), 'The home page never redirects to itself')
  assert.equal(access.roleLabel('superadmin'), 'Owner')
  assert.equal(access.normalizeRole('central_owner'), null, 'The central owner role no longer exists')
  assert.equal(access.roleLabel('staff'), 'Operator')
  assert.equal(access.roleLabel('manager'), 'Manager Branch')
  assert.equal(access.roleLabel('customer_service'), 'Customer Service')
  assert.deepEqual(access.manageableRoles('owner'), [...access.ROLES])
  assert.deepEqual(access.manageableRoles('manager'), ['manager', 'admin', 'customer_service', 'designer', 'operator'], 'Only an Owner handles Owner accounts')
  for (const role of ['admin', 'customer_service', 'designer', 'operator', 'guest']) assert.deepEqual(access.manageableRoles(role), [])
})
