import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const require = createRequire(import.meta.url)
const { NextRequest, NextResponse } = require('next/server')
function compile(file, dependencies) {
  const output = ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
  const exports = {}
  new Function('require','exports',output)(name=>dependencies[name],exports)
  return exports
}
const access = compile('src/lib/access-control.ts',{})
function middleware(role, active=true, user=true) {
  return compile('src/lib/supabase/middleware.ts',{
    'next/server':{NextResponse}, '@/lib/access-control':access,
    './config':{supabaseConfig:()=>({url:'https://fixture.example',key:'fixture'})},
    '@supabase/ssr':{createServerClient:(_url,_key,options)=>({
      auth:{getUser:async()=>{
        options.cookies.setAll([{name:'refreshed-session',value:'fixture',options:{httpOnly:true}}])
        return {data:{user:user?{id:'user'}:null}}
      }},
      from:()=>({select:()=>({eq:()=>({single:async()=>({data:{role,is_active:active}})})})}),
    })},
  }).updateSession
}
test('operator direct requests and prefetched RSC payloads cannot open restricted pages',async()=>{
  for(const path of ['/','/schedule/desain','/dashboard','/orders','/orders/new','/orders/new/spk','/orders/123/edit','/orders/123/spk/edit','/reports','/settings','/settings/users','/settings/users/','/settings/users/new','/admin/mesin','/admin/waktu-kerja','/admin/pengaturan-produk','/admin/link-stok','/admin/akun']) {
    const request=new NextRequest('https://printex.example'+path+'?_rsc=fixture',{headers:{rsc:'1','next-router-prefetch':'1'}})
    const response=await middleware('operator')(request)
    assert.equal(response.status,307)
    assert.equal(response.headers.get('location').replace(/\/$/, ''),'https://printex.example/schedule')
    assert.equal(response.cookies.get('refreshed-session')?.value,'fixture')
  }
  for(const path of ['/schedule','/archives','/orders/123','/orders/123/spk','/admin','/admin/customer-service','/admin/profil']) assert.equal((await middleware('operator')(new NextRequest('https://printex.example'+path))).status,200)
})
test('manager, customer service and designer access, inactive accounts, unknown roles and unauthenticated redirects',async()=>{
  const request=path=>new NextRequest('https://printex.example'+path)
  for(const role of ['manager', 'customer_service', 'designer']) assert.equal((await middleware(role)(request('/orders/new'))).status,200)
  assert.equal((await middleware('manager')(request('/settings/users'))).status,200)
  // Pusat Admin: closed menus cannot be opened by URL.
  for (const role of ['customer_service','designer']) {
    for (const path of ['/admin/mesin','/admin/waktu-kerja','/admin/akun','/settings/users']) assert.equal((await middleware(role)(request(path))).headers.get('location'),'https://printex.example/dashboard',`${role}: ${path}`)
    for (const path of ['/admin','/admin/pengaturan-produk','/admin/link-stok','/admin/customer-service','/admin/profil']) assert.equal((await middleware(role)(request(path))).status,200,`${role}: ${path}`)
  }
  assert.equal((await middleware('manager')(request('/admin/akun'))).status,200)
  for (const role of ['manager']) assert.equal((await middleware(role)(request('/admin/mesin'))).status,200)
  // Accounts whose row still says owner or admin work before the migration runs.
  assert.equal((await middleware('owner')(request('/admin/akun'))).status,200)
  assert.equal((await middleware('admin')(request('/admin/akun'))).status,307)
  assert.equal((await middleware('manager')(request('/admin/akun'))).status,200)
  assert.equal((await middleware('central_owner')(request('/admin/mesin'))).headers.get('location'),'https://printex.example/login?error=access','The removed central owner role has no access')
  for(const handler of [middleware('operator',false),middleware('unknown')]) {
    assert.equal((await handler(request('/dashboard'))).headers.get('location'),'https://printex.example/login?error=access')
  }
  assert.equal((await middleware('operator',true,false)(request('/schedule'))).headers.get('location'),'https://printex.example/login')
  assert.equal((await middleware('operator',true,false)(request('/login'))).status,200)
})

test('the public order tracking page is reachable without login, other pages still require it',async()=>{
  const request=path=>new NextRequest('https://printex.example'+path)
  assert.equal((await middleware('operator',true,false)(request('/lacak'))).status,200)
  assert.equal((await middleware('operator',true,false)(request('/lacakan'))).status,307)
  assert.equal((await middleware('operator',true,false)(request('/dashboard'))).headers.get('location'),'https://printex.example/login')
})

test('API requests reach their authentication handler without page redirects and retain refreshed cookies',async()=>{
  for(const handler of [middleware('operator'),middleware('operator',true,false),middleware('manager',false)]) {
    const response=await handler(new NextRequest('https://printex.example/api/reports'))
    assert.equal(response.status,200)
    assert.equal(response.headers.get('location'),null)
    assert.equal(response.cookies.get('refreshed-session')?.value,'fixture')
  }
})
