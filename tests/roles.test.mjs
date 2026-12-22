import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test, after } from 'node:test'

// Access limits of every role, checked in the database itself (RLS and RPC), after upgrading a running database.
const db = new PGlite()
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, deleted_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon; CREATE PUBLICATION supabase_realtime; CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,created_at timestamptz DEFAULT now(),UNIQUE(bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO authenticated,anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated; GRANT SELECT ON storage.buckets TO authenticated;`)
const MIGRATION = '16_role_akun.sql'
const schema = file => readFileSync('supabase/schema/' + file, 'utf8')
for (const file of readdirSync('supabase/schema').filter(file => file.endsWith('.sql') && file < MIGRATION).sort()) await db.exec(schema(file))

const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const users = { owner: uid(1), admin: uid(2), operator: uid(3), manager: uid(4), customer_service: uid(5), designer: uid(6) }
const addUser = async role => {
  await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)', [users[role], role + '@example.test'])
  await db.query('UPDATE profiles SET role=$2,is_active=true WHERE id=$1', [users[role], role])
}
for (const role of ['owner', 'admin', 'operator']) await addUser(role)
const roles = async () => (await db.query('SELECT id,role,is_active FROM profiles ORDER BY id')).rows
const before = await roles()
await db.exec(schema(MIGRATION))
await db.exec(schema(MIGRATION))
const upgraded = await roles()
for (const role of ['manager', 'customer_service', 'designer']) await addUser(role)

const as = async role => {
  await db.exec('RESET ROLE')
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [users[role]])
  await db.exec('SET ROLE authenticated')
}
const denied = error => error.code === '42501'
const input = { customerName: 'Uji', productionType: 'DTF', meter: 5, customerType: 'regular', orderDate: '2026-09-07', dueDate: '2026-09-09', notes: '' }
const mutate = (action, id, version, data = {}) => db.query('SELECT printex_mutate_order($1,$2,$3,$4)', [action, id, version, data])
const manage = (id, role, active = true, remove = false) => db.query('SELECT printex_manage_user($1,$2,$3,$4,$5)', [id, 'Nama', role, active, remove])

test('the migration runs twice on a running database without changing existing accounts', () => {
  assert.deepEqual(upgraded, before)
  assert.deepEqual(before.map(row => row.role), ['owner', 'admin', 'operator'])
})

test('all roles except Operator manage orders, photos, product settings and stock links', async () => {
  for (const [index, role] of ['owner', 'manager', 'admin', 'customer_service', 'designer'].entries()) {
    await as(role)
    const id = uid(100 + index)
    await mutate('create', id, null, input)
    await mutate('edit', id, 1, { ...input, spkCode: 'ROLE-' + role })
    const version = async () => (await db.query('SELECT version FROM orders WHERE id=$1', [id])).rows[0].version
    await mutate('move', id, await version(), { code: 'DESIGN' })
    assert.ok((await db.query('SELECT 1 FROM order_activity WHERE order_identity=$1', [id])).rows.length, role)
    await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES('order-photos',$1)", [`${id}/${id}.webp`])
    await db.query('SELECT printex_set_order_photo($1,$2,$3)', [id, await version(), `${id}/${id}.webp`])
    await mutate('delete', id, await version())
    await db.query("SELECT printex_manage_product_setting('add_type',NULL,$1)", ['Jenis ' + role])
    assert.equal((await db.query("UPDATE stock_shortcuts SET label=$1 WHERE id='fabric' RETURNING id", [role])).rows.length, 1, role)
    await db.query("SELECT printex_report_details('2026-09-01','2026-09-30','process','PRINTING')")
  }
  await as('operator')
  for (const action of ['create', 'edit', 'delete', 'archive', 'finish']) await assert.rejects(mutate(action, uid(200), null, input), denied)
  await assert.rejects(db.query("SELECT printex_manage_product_setting('add_type',NULL,'Operator')"), denied)
  assert.equal((await db.query("UPDATE stock_shortcuts SET label='x' WHERE id='fabric' RETURNING id")).rows.length, 0)
})

test('machines and working hours are closed to Customer Service, Designer and Operator', async () => {
  for (const role of Object.keys(users)) {
    await as(role)
    const allowed = ['owner', 'manager', 'admin'].includes(role)
    const insert = db.query("INSERT INTO production_machines(kind,name) VALUES('fedar',$1)", ['Mesin ' + role])
    if (allowed) await insert
    else await assert.rejects(insert, denied, role)
    assert.equal((await db.query("UPDATE production_machines SET name=name WHERE name='Press 1' RETURNING id")).rows.length, allowed ? 1 : 0, role)
    assert.equal((await db.query('UPDATE production_settings SET shift_hours=shift_hours RETURNING version')).rows.length, allowed ? 1 : 0, role)
    const shift = db.query("SELECT printex_set_operator_shift('2026-09-01','press',2,6)")
    if (allowed) await shift
    else await assert.rejects(shift, denied, role)
    assert.ok((await db.query('SELECT 1 FROM production_machines')).rows.length, 'Every role still reads the machines')
  }
})

test('Operator reads the archive report and sees but cannot change the WhatsApp numbers', async () => {
  await as('operator')
  await db.query("SELECT printex_report_details('2026-09-01','2026-09-30','archive')")
  for (const metric of ['process', 'timing', 'production']) await assert.rejects(db.query("SELECT printex_report_details('2026-09-01','2026-09-30',$1)", [metric]), denied)
  assert.equal((await db.query('SELECT whatsapp_number,customer_whatsapp_number FROM customer_service_settings')).rows.length, 1)
  for (const role of Object.keys(users)) {
    await as(role)
    const changed = await db.query("UPDATE customer_service_settings SET whatsapp_number='6281234567890',customer_whatsapp_number='6281234567891' RETURNING singleton")
    assert.equal(changed.rows.length, role === 'operator' ? 0 : 1, role)
  }
})

test('only Owner and Manager Branch manage accounts, and only an Owner handles Owner accounts', async () => {
  for (const role of ['admin', 'customer_service', 'designer', 'operator']) {
    await as(role)
    await assert.rejects(db.query('SELECT * FROM printex_list_users()'), denied, role)
    await assert.rejects(manage(users[role], 'manager'), denied, role)
    assert.equal((await db.query('SELECT id FROM profiles')).rows.length, role === 'admin' ? 6 : 1, role)
  }
  await as('manager')
  assert.equal((await db.query('SELECT * FROM printex_list_users()')).rows.length, 6)
  for (const role of ['manager', 'admin', 'customer_service', 'designer', 'operator']) await manage(users.operator, role)
  await assert.rejects(manage(users.operator, 'owner'), denied)
  await assert.rejects(manage(users.owner, 'operator'), denied)
  await assert.rejects(manage(users.owner, null, false, true), denied)
  await assert.rejects(manage(users.manager, 'owner'), denied)
  await assert.rejects(manage(users.manager, 'designer'), /akun sendiri/)
  await manage(users.manager, 'manager')
  await as('owner')
  await assert.rejects(manage(users.owner, 'manager'), /akun sendiri/)
  await manage(users.manager, 'manager', false)
  await as('manager')
  await assert.rejects(db.query('SELECT * FROM printex_list_users()'), denied, 'An inactive manager has no access')
})

test('anonymous visitors cannot call the new access checks', async () => {
  await db.exec('RESET ROLE; SET ROLE anon')
  for (const name of ['printex_production_admin', 'printex_account_admin']) await assert.rejects(db.query(`SELECT public.${name}()`), /permission denied/)
  await db.exec('RESET ROLE')
})

after(async () => { await db.close() })
