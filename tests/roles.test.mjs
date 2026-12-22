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
const MIGRATION = '17_hapus_owner_admin.sql'
const schema = file => readFileSync('supabase/schema/' + file, 'utf8')
for (const file of readdirSync('supabase/schema').filter(file => file.endsWith('.sql') && file < MIGRATION).sort()) await db.exec(schema(file))

const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// The migration turns the first account (Owner) into Manager Branch and the second (Admin) into Customer Service.
const users = { manager: uid(1), customer_service: uid(2), operator: uid(3), designer: uid(4) }
const otherManager = uid(5)
const addUser = async (id, role) => {
  await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)', [id, id + '@example.test'])
  await db.query('UPDATE profiles SET role=$2,is_active=true WHERE id=$1', [id, role])
}
await addUser(users.manager, 'owner'); await addUser(users.customer_service, 'admin'); await addUser(users.operator, 'operator')
const roles = async () => (await db.query('SELECT id,role,is_active FROM profiles ORDER BY id')).rows
const before = await roles()
await db.exec(schema(MIGRATION))
await db.exec(schema(MIGRATION))
const upgraded = await roles()
// A running database with orders numbered by hand gets automatic SPK codes; the file is safe to run twice.
await db.query("INSERT INTO customers(id,name) VALUES($1,'Lama')", [uid(900)])
for (const [index, code] of ['SPK-0000000007', 'SPK-0000000409', 'MANUAL-9999'].entries()) await db.query(`INSERT INTO orders(id,spk_code,customer_id,production_type,meter,current_step_id,order_date)
  VALUES($1,$2,$3,'DTF',1,(SELECT id FROM production_steps WHERE code='ORDER_IN'),'2026-09-01')`, [uid(901 + index), code, uid(900)])
await db.exec(schema('18_judul_file_spk_otomatis.sql'))
await db.exec(schema('18_judul_file_spk_otomatis.sql'))
await addUser(users.designer, 'designer'); await addUser(otherManager, 'manager')

const as = async role => {
  await db.exec('RESET ROLE')
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [users[role]])
  await db.exec('SET ROLE authenticated')
}
const denied = error => error.code === '42501'
const input = { customerName: 'Uji', productionType: 'DTF', meter: 5, customerType: 'regular', orderDate: '2026-09-07', dueDate: '2026-09-09', notes: '' }
const mutate = (action, id, version, data = {}) => db.query('SELECT printex_mutate_order($1,$2,$3,$4)', [action, id, version, data])
const manage = (id, role, active = true, remove = false) => db.query('SELECT printex_manage_user($1,$2,$3,$4,$5)', [id, 'Nama', role, active, remove])

test('the migration runs twice and turns Owner into Manager Branch and Admin into Customer Service', () => {
  assert.deepEqual(upgraded.map(row => row.role), ['manager', 'customer_service', 'operator'])
  assert.ok(upgraded.every(row => row.is_active))
  assert.deepEqual(before.map(row => row.role), ['owner', 'admin', 'operator'])
})

test('automatic SPK codes continue after the highest existing number, also when that order is deleted', async () => {
  await as('designer')
  const code = async id => (await db.query('SELECT spk_code FROM orders WHERE id=$1', [id])).rows[0].spk_code
  await mutate('create', uid(910), null, { ...input, fileTitle: 'flag.cdr' })
  assert.equal(await code(uid(910)), 'SPK-0000000410')
  await mutate('delete', uid(910), 1)
  await db.exec('RESET ROLE')
  await db.exec(schema('18_judul_file_spk_otomatis.sql'))
  await as('designer')
  await mutate('create', uid(911), null, input)
  assert.equal(await code(uid(911)), 'SPK-0000000411')
  assert.equal(await code(uid(902)), 'SPK-0000000409')
  await mutate('delete', uid(911), 1)
})

test('all roles except Operator manage orders, photos, product settings and stock links', async () => {
  for (const [index, role] of ['manager', 'customer_service', 'designer'].entries()) {
    await as(role)
    const id = uid(100 + index)
    await mutate('create', id, null, input)
    await mutate('edit', id, 1, { ...input, fileTitle: role + '.cdr' })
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
    const allowed = role === 'manager'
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

test('only Manager Branch manages accounts, and one active manager always remains', async () => {
  for (const role of ['customer_service', 'designer', 'operator']) {
    await as(role)
    await assert.rejects(db.query('SELECT * FROM printex_list_users()'), denied, role)
    await assert.rejects(manage(users[role], 'manager'), denied, role)
    assert.equal((await db.query('SELECT id FROM profiles')).rows.length, 1, role)
  }
  await as('manager')
  assert.equal((await db.query('SELECT * FROM printex_list_users()')).rows.length, 5)
  for (const role of ['manager', 'customer_service', 'designer', 'operator']) await manage(users.operator, role)
  for (const role of ['owner', 'admin']) await assert.rejects(manage(users.operator, role), /tidak valid/)
  await assert.rejects(manage(users.manager, 'designer'), /akun sendiri/)
  await assert.rejects(manage(users.manager, 'manager', false), /akun sendiri/)
  await assert.rejects(manage(users.manager, null, false, true), /akun sendiri/)
  await manage(users.manager, 'manager')
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [otherManager])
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
