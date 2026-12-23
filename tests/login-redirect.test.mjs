import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function compile(file, dependencies = {}) {
  const exports = {}
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  new Function('exports', 'require', code)(exports, key => dependencies[key])
  return exports
}
const access = compile('src/lib/access-control.ts')
async function loginAs({ profile = null, signInError = null, profileError = null }) {
  const client = {
    auth: { signInWithPassword: async () => signInError ? { data: { user: null }, error: signInError } : { data: { user: { id: 'me' } }, error: null } },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: profileError }) }) }) }),
  }
  const { login } = compile('src/app/(auth)/login/actions.ts', {
    'next/cache': { revalidatePath: () => {} },
    'next/navigation': { redirect: path => { throw Object.assign(new Error('redirect'), { path }) } },
    '@/lib/supabase/server': { createClient: async () => client }, '@/lib/access-control': access,
  })
  return login(new FormData()).then(() => null, error => { if (!error.path) throw error; return error.path })
}

test('login opens the first page of the role, never a page closed to it', async () => {
  for (const role of access.ROLES) {
    const path = await loginAs({ profile: { role, is_active: true } })
    assert.equal(path, access.homePath(role))
    assert.ok(access.canAccessPage(role, path), role)
  }
  assert.equal(await loginAs({ profile: { role: 'operator', is_active: true } }), '/schedule')
})

test('login explains a wrong password and an account without access', async () => {
  assert.equal(await loginAs({ signInError: new Error('Invalid login credentials') }), '/login?error=login')
  assert.equal(await loginAs({ profileError: new Error('offline') }), '/login?error=login')
  for (const profile of [null, { role: 'operator', is_active: false }, { role: 'tamu', is_active: true }]) assert.equal(await loginAs({ profile }), '/login?error=access')
})
