import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { z } from 'zod'

function compile(file, dependencies = {}) {
  const exports = {}
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  new Function('exports', 'require', code)(exports, key => dependencies[key])
  return exports
}
const access = compile('src/lib/access-control.ts')
function setup(role, { duplicate = false, active = true, rpcError = null } = {}) {
  let lists = 0, created = 0, removed = 0
  const profile = { full_name: 'Saya', role, is_active: active }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'self', email: 'self@example.com' } } }) },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: profile }) }) }) }),
    rpc: async name => {
      if (name === 'printex_online_status') return { data: { schema_version: access.ACCESS_SCHEMA_VERSION } }
      if (name === 'printex_manage_user') return { error: rpcError }
      assert.equal(name, 'printex_list_users')
      lists++
      return { data: [{ id: 'other', role: 'operator' }, ...(duplicate ? [{ id: 'self', ...profile }] : [])] }
    },
  }
  return { ...compile('src/app/(admin)/admin/_actions/users.ts', {
    zod: { z }, '@/lib/access-control': access,
    '@/lib/supabase/server': { createClient: async () => client },
    '@/lib/supabase/admin': { createAdminClient: () => ({ auth: { admin: {
      createUser: async () => { created++; return { data: { user: { id: 'new' } } } }, deleteUser: async () => { removed++; return {} },
    } } }) },
  }), lists: () => lists, created: () => created, removed: () => removed }
}

test('account managers see their own account once, even when the RPC omits or repeats it', async () => {
  for (const role of ['manager']) {
    for (const duplicate of [true, false]) {
      const api = setup(role, { duplicate })
      const result = await api.listManagedUsers()
      assert.equal(result.error, '')
      assert.equal(result.currentId, 'self')
      assert.deepEqual(result.users.map(user => user.id), ['other', 'self'])
      const self = result.users.find(user => user.id === 'self')
      assert.equal(self.role, role)
      assert.equal(self.email, 'self@example.com')
    }
  }
})

test('other roles cannot list managed accounts, including through a direct server action', async () => {
  for (const role of ['customer_service', 'designer', 'operator', 'staff', 'central_owner']) {
    const api = setup(role)
    const result = await api.listManagedUsers()
    assert.ok(result.error)
    assert.deepEqual(result.users, [])
    assert.equal(api.lists(), 0)
  }
})

test('other roles cannot change accounts and inactive accounts cannot list', async () => {
  for (const role of ['customer_service', 'designer', 'operator']) {
    const api = setup(role)
    assert.ok((await api.addManagedUser({})).error)
    assert.ok((await api.updateManagedUser('other', {})).error)
    assert.ok((await api.deleteManagedUser('other')).error)
    assert.equal(api.lists(), 0)
  }
  const result = await setup('manager', { active: false }).listManagedUsers()
  assert.ok(result.error)
  assert.deepEqual(result.users, [])
})

test('every role can be given to a new account; removed roles are refused', async () => {
  const input = role => ({ fullName: 'Baru', email: 'baru@example.com', password: 'contoh-uji-123', role, active: true })
  for (const role of access.ROLES) assert.equal((await setup('manager').addManagedUser(input(role))).error, '', role)
  const manager = setup('manager')
  for (const role of ['owner', 'admin']) assert.ok((await manager.addManagedUser(input(role))).error, role)
  assert.equal(manager.created(), 0, 'Refused before a login is created')
  assert.equal((await manager.addManagedUser(input('designer'))).error, '')
})

test('a database without the new roles gives a clear instruction and leaves no half-made login', async () => {
  const api = setup('manager', { rpcError: { message: 'Nama, role, atau status akun tidak valid' } })
  const result = await api.addManagedUser({ fullName: 'Baru', email: 'baru@example.com', password: 'contoh-uji-123', role: 'designer', active: true })
  assert.match(result.error, /17_hapus_owner_admin\.sql/)
  assert.equal(api.removed(), 1)
})
