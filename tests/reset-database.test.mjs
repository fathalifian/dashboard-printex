import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const reset = readFileSync('supabase/manual/1_RESET_STRUKTUR_DATABASE.sql', 'utf8').replace(/CREATE EXTENSION IF NOT EXISTS "uuid-ossp";/, '')
const backup = readFileSync('supabase/reset/backup.sql', 'utf8')
async function supabase() {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
  CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, deleted_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}', raw_app_meta_data jsonb DEFAULT '{}');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO authenticated,anon; CREATE PUBLICATION supabase_realtime; CREATE SCHEMA storage;
  CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,created_at timestamptz DEFAULT now(),UNIQUE(bucket_id,name));
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO authenticated,anon;
  GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated; GRANT SELECT ON storage.buckets TO authenticated;`)
  return db
}
const rows = async (db, sql) => (await db.query(sql)).rows
const owner = '00000000-0000-4000-8000-0000000000a1', operator = '00000000-0000-4000-8000-0000000000a2'
const newRoles = [['00000000-0000-4000-8000-0000000000a3', 'manager'], ['00000000-0000-4000-8000-0000000000a4', 'customer_service'], ['00000000-0000-4000-8000-0000000000a5', 'designer']]

test('reset builds an empty project and keeps accounts, settings and machines while removing orders', async () => {
  const db = await supabase()
  await db.exec(reset)
  assert.equal((await rows(db, "SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='public' AND column_name='branch_id'"))[0].n, 0)
  assert.equal((await rows(db, "SELECT to_regnamespace('printex_keep') s"))[0].s, null, 'The temporary backup is removed')
  // Accounts and settings made after the first build survive a second reset.
  await db.query(`INSERT INTO auth.users(id,email) VALUES($1,'rowi@x.test'),($2,'op@x.test')`, [owner, operator])
  await db.query(`UPDATE profiles SET role='manager',is_active=true,full_name='Pak Rowi' WHERE id=$1`, [owner])
  await db.query(`UPDATE profiles SET role='operator',is_active=true WHERE id=$1`, [operator])
  for (const [id, role] of newRoles) {
    await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)', [id, role + '@x.test'])
    await db.query('UPDATE profiles SET role=$2,is_active=true WHERE id=$1', [id, role])
  }
  await db.exec(`UPDATE production_settings SET shift_hours=8.5, operators_press=4;
   UPDATE production_machines SET name='Fedar Besar' WHERE name='Fedar 1';
   UPDATE stock_shortcuts SET url='' WHERE id='fabric';
   UPDATE customer_service_settings SET whatsapp_number='6281234567890';
   SET printex.importing='yes';
   INSERT INTO customers(id,name) VALUES('11111111-0000-4000-8000-000000000001','Customer');
   INSERT INTO orders(id,spk_code,customer_id,production_type,meter,current_step_id,order_date)
    VALUES('11111111-0000-4000-8000-000000000002','SPK-1','11111111-0000-4000-8000-000000000001','DTF',1,(SELECT id FROM production_steps WHERE code='SPK'),'2026-10-01');
   RESET printex.importing;`)
  await db.exec(reset)
  await db.exec(reset)
  assert.deepEqual(await rows(db, 'SELECT p.full_name,p.role,p.is_active FROM profiles p ORDER BY full_name COLLATE "C"'),
    [{ full_name: 'Pak Rowi', role: 'manager', is_active: true }, ...['customer_service', 'designer', 'manager'].map(role => ({ full_name: role + '@x.test', role, is_active: true })), { full_name: 'op@x.test', role: 'operator', is_active: true }])
  assert.deepEqual(await rows(db, 'SELECT shift_hours::float h,effective_hours::float e,operators_press p FROM production_settings'), [{ h: 8.5, e: 6.5, p: 4 }])
  assert.equal((await rows(db, "SELECT string_agg(name,', ' ORDER BY name) m FROM production_machines"))[0].m, 'DTF 1, Fedar 2, Fedar Besar, Press 1')
  assert.equal((await rows(db, "SELECT url FROM stock_shortcuts WHERE id='fabric'"))[0].url, '')
  assert.equal((await rows(db, 'SELECT whatsapp_number FROM customer_service_settings'))[0].whatsapp_number, '6281234567890')
  assert.equal((await rows(db, 'SELECT count(*)::int n FROM orders'))[0].n, 0)
  assert.equal((await rows(db, 'SELECT count(*)::int n FROM auth.users'))[0].n, 5, 'Logins are kept')
})

test('an interrupted reset resumes from its saved backup', async () => {
  const db = await supabase()
  await db.exec(reset)
  await db.query(`INSERT INTO auth.users(id,email) VALUES($1,'rowi@x.test')`, [owner])
  await db.query(`UPDATE profiles SET role='manager',is_active=true,full_name='Pak Rowi' WHERE id=$1`, [owner])
  await db.exec(`UPDATE production_settings SET operators_press=5`)
  await db.exec(backup) // stopped after part 1: public is empty, the backup remains
  assert.equal((await rows(db, "SELECT to_regclass('public.profiles') t"))[0].t, null)
  await db.exec(reset)
  assert.equal((await rows(db, "SELECT role FROM profiles WHERE id='" + owner + "'"))[0].role, 'manager')
  assert.equal((await rows(db, 'SELECT operators_press FROM production_settings'))[0].operators_press, 5)
})

test('without an active Manager Branch the reset changes nothing', async () => {
  const db = await supabase()
  await db.exec(reset)
  await db.query(`INSERT INTO auth.users(id,email) VALUES($1,'op@x.test')`, [operator])
  await db.query(`UPDATE profiles SET role='operator',is_active=true WHERE id=$1`, [operator])
  await assert.rejects(db.exec(reset), /Tidak ada akun Manager Branch aktif/)
  await db.exec('ROLLBACK').catch(() => {})
  assert.equal((await rows(db, "SELECT to_regclass('public.production_settings') t"))[0].t, 'production_settings')
  assert.equal((await rows(db, "SELECT to_regnamespace('printex_keep') s"))[0].s, null)
})

test('a reset from a database that still has Owner and Admin converts both', async () => {
  const db = await supabase()
  await db.exec(reset)
  await db.query(`INSERT INTO auth.users(id,email) VALUES($1,'rowi@x.test'),($2,'admin@x.test')`, [owner, operator])
  await db.exec('ALTER TABLE profiles DROP CONSTRAINT profiles_role_check')
  await db.query(`UPDATE profiles SET role=CASE WHEN id=$1 THEN 'owner' ELSE 'admin' END,is_active=true`, [owner])
  await db.exec(reset)
  assert.deepEqual(await rows(db, 'SELECT id,role,is_active FROM profiles ORDER BY id'),
    [{ id: owner, role: 'manager', is_active: true }, { id: operator, role: 'customer_service', is_active: true }])
})

test('the go-live file removes every trace of the orders and keeps accounts, machines and settings', async () => {
  const db = await supabase()
  await db.exec(reset)
  await db.query(`INSERT INTO auth.users(id,email) VALUES($1,'rowi@x.test')`, [owner])
  await db.query(`UPDATE profiles SET role='manager',is_active=true WHERE id=$1`, [owner])
  await db.exec(readFileSync('supabase/manual/2_DATA_UJI_7_HARI.sql', 'utf8'))
  // Every table that is not an account, a setting or the sync clock holds order data.
  const kept = ['customer_service_settings', 'fabric_types', 'paper_widths', 'printex_sync_clock', 'production_machines', 'production_settings', 'production_steps', 'production_types', 'profiles', 'stock_shortcuts']
  const counts = async () => {
    const tables = (await rows(db, "SELECT tablename t FROM pg_tables WHERE schemaname='public' ORDER BY 1")).map(row => row.t)
    return Object.fromEntries(await Promise.all(tables.map(async t => [t, (await rows(db, `SELECT count(*)::int n FROM public."${t}"`))[0].n])))
  }
  const before = await counts()
  for (const t of ['orders', 'customers', 'process_history', 'print_runs']) assert.ok(before[t] > 0, t + ' has test data')
  // An edit leaves customer names and SPK codes in the activity log.
  await db.exec(`UPDATE customers SET name=name||' x' WHERE id=(SELECT customer_id FROM orders LIMIT 1)`)
  assert.ok((await counts()).order_activity > 0)
  const goLive = readFileSync('supabase/manual/3_RESET_GO_LIVE.sql', 'utf8')
  await db.exec(goLive)
  await db.exec(goLive)
  const after = await counts()
  for (const [t, n] of Object.entries(after)) assert.equal(n, kept.includes(t) ? before[t] : 0, t)
  // The first new order starts again at number 1.
  await db.query(`SELECT set_config('request.jwt.claim.sub',$1,false)`, [owner])
  await db.query(`SELECT printex_mutate_order('create','11111111-0000-4000-8000-000000000009',NULL,'{"design":true,"customerName":"Baru","dueDate":"2027-01-09"}')`)
  assert.equal((await rows(db, 'SELECT spk_code FROM orders'))[0].spk_code, 'SPK-0000000001')
})
