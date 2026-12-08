import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function compile(path, dependencies = {}) {
  const source = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const exports = {}
  new Function('require', 'exports', source)(name => dependencies[name], exports)
  return exports
}
const phone = compile('src/lib/customer-service.ts')
const access = compile('src/lib/access-control.ts')

test('WhatsApp numbers normalize local and international input without accepting links or script content', () => {
  for (const number of ['0812 3456 7890', '+62 (812) 3456-7890', '6281234567890', '81234567890']) assert.equal(phone.normalizeWhatsAppNumber(number), '6281234567890')
  assert.equal(phone.normalizeWhatsAppNumber('  '), '')
  assert.equal(phone.whatsappUrl('6281234567890'), 'https://wa.me/6281234567890')
  for (const value of ['https://wa.me/6281234567890', 'javascript:alert(1)', '+62abc8123456', '081', '012345678', '1234567890123456', '62+8123456']) assert.throws(() => phone.normalizeWhatsAppNumber(value))
  for (const value of ['', 'javascript:alert(1)', '+6281234567890']) assert.equal(phone.whatsappUrl(value), null)
})

function actions(role, active = true, signedIn = true) {
  let writes = 0
  let saved = ''
  let customer = ''
  const revalidated = []
  const client = {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: 'user' } : null } }) },
    from(table) {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { role, is_active: active } }) }) }) }
      assert.equal(table, 'customer_service_settings')
      return {
        select: () => ({ eq: () => ({ single: async () => ({ data: { whatsapp_number: saved, customer_whatsapp_number: customer } }) }) }),
        update(value) { writes++; if ('whatsapp_number' in value) saved = value.whatsapp_number; else customer = value.customer_whatsapp_number; return { eq: () => ({ select: () => ({ single: async () => ({ data: value }) }) }) } },
      }
    },
  }
  const api = compile('src/app/(admin)/admin/_actions/customer-service.ts', {
    '@/lib/supabase/server': { createClient: async () => client }, '@/lib/access-control': access, '@/lib/customer-service': phone,
    'next/cache': { revalidatePath: path => revalidated.push(path) },
  })
  return { ...api, writes: () => writes, revalidated }
}

test('server actions allow Admin/Owner writes and deny operator, inactive and unsigned requests', async () => {
  for (const role of ['owner', 'admin']) {
    const api = actions(role)
    assert.deepEqual(await api.saveCustomerService('081234567890'), { number: '6281234567890', error: '' })
    assert.equal((await api.getCustomerService()).number, '6281234567890')
    assert.equal((await api.saveCustomerService('')).error, '')
    assert.equal(api.writes(), 2)
  }
  for (const api of [actions('operator'), actions('central_owner'), actions('owner', false), actions('admin', true, false), actions('unknown')]) {
    assert.ok((await api.saveCustomerService('081234567890')).error)
    assert.equal(api.writes(), 0)
  }
  const api = actions('admin')
  assert.ok((await api.saveCustomerService('not-a-number')).error)
  assert.equal(api.writes(), 0)
  assert.equal((await actions('operator').getCustomerService()).error, '')
  assert.ok((await actions('operator', false).getCustomerService()).error)
})

test('the customer number for /lacak is separate, Admin/Owner only, and refreshes the public page', async () => {
  const api = actions('admin')
  assert.deepEqual(await api.saveCustomerContact('0812 1111 2222'), { number: '6281211112222', error: '' })
  assert.equal((await api.getCustomerContact()).number, '6281211112222')
  assert.equal((await api.getCustomerService()).number, '', 'The internal help number is unchanged')
  assert.deepEqual(api.revalidated, ['/lacak'])
  const operator = actions('operator')
  assert.ok((await operator.saveCustomerContact('081211112222')).error)
  assert.equal(operator.writes(), 0)
})

test('settings authorization requires an active signed-in account; writes need Owner or Admin', async () => {
 let role='owner', active=true, signedIn=true
 const client={
  auth:{getUser:async()=>({data:{user:signedIn?{id:'user'}:null}})},
  from:()=>({select:()=>({eq:()=>({single:async()=>({data:{role,is_active:active}})})})}),
 }
 const api=compile('src/lib/settings-auth.ts',{'@/lib/supabase/server':{createClient:async()=>client},'@/lib/access-control':access})
 assert.equal((await api.authorizeSettings(true)).client,client)
 role='admin'; assert.equal((await api.authorizeSettings(true)).client,client)
 role='operator'
 assert.equal((await api.authorizeSettings()).client,client,'Operators may read settings')
 await assert.rejects(()=>api.authorizeSettings(true),/Admin dan Owner/)
 role='central_owner'; await assert.rejects(()=>api.authorizeSettings(),/tidak memiliki akses/)
 role='owner'; active=false; await assert.rejects(()=>api.authorizeSettings(),/tidak memiliki akses/)
 active=true; signedIn=false; await assert.rejects(()=>api.authorizeSettings(),/login/)
})
