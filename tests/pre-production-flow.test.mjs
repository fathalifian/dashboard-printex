import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test, after } from 'node:test'

// File 19 on a running database: Order Masuk becomes part of Proses Desain, and Penerbitan SPK is a stage of its own.
const db = new PGlite()
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, deleted_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon; CREATE PUBLICATION supabase_realtime; CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,created_at timestamptz DEFAULT now(),UNIQUE(bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO authenticated,anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated; GRANT SELECT ON storage.buckets TO authenticated;`)
const FLOW = '19_alur_pra_produksi.sql'
const schema = file => readFileSync('supabase/schema/' + file, 'utf8')
for (const file of readdirSync('supabase/schema').filter(file => file.endsWith('.sql') && file < FLOW).sort()) await db.exec(schema(file))
after(() => db.close())

const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const users = { manager: uid(1), designer: uid(2), customer_service: uid(3), operator: uid(4) }
for (const [role, id] of Object.entries(users)) {
  await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)', [id, role + '@example.test'])
  await db.query('UPDATE profiles SET role=$2,is_active=true WHERE id=$1', [id, role])
}
const as = async role => {
  await db.exec('RESET ROLE')
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [users[role]])
  await db.exec('SET ROLE authenticated')
}
const input = { customerName: 'Uji', productionType: 'DTF', meter: 5, customerType: 'regular', orderDate: '2026-09-07', dueDate: '2026-09-09', notes: '', fileTitle: 'uji.cdr' }
const order = async id => (await db.query('SELECT o.*,s.code,c.name AS customer FROM orders o JOIN production_steps s ON s.id=o.current_step_id JOIN customers c ON c.id=o.customer_id WHERE o.id=$1', [id])).rows[0]
const mutate = async (action, id, data = {}) => db.query('SELECT printex_mutate_order($1,$2,$3,$4)', [action, id, action === 'create' ? null : (await order(id)).version, data])
const trail = async id => (await db.query(`SELECT s.code,h.event_kind AS kind,n.code AS next FROM process_history h JOIN production_steps s ON s.id=h.step_id
  LEFT JOIN production_steps n ON n.id=h.next_step_id WHERE h.order_identity=$1 ORDER BY h.occurred_at,(h.event_kind='entered') DESC`, [id])).rows.map(row => [row.code, row.kind, row.next].filter(Boolean).join(' '))

// Orders of the old flow, one per situation.
const old = { intake: uid(101), waiting: uid(102), working: uid(103), returned: uid(104), skipped: uid(105), archived: uid(106), paid: uid(107) }
await as('manager')
for (const id of Object.values(old)) await mutate('create', id, input)
const go = async (id, ...codes) => { for (const code of codes) await mutate('move', id, { code }) }
await go(old.waiting, 'DESIGN')
await go(old.working, 'DESIGN'); await db.query('SELECT printex_start_run($1)', [old.working])
await go(old.returned, 'DESIGN', 'ORDER_IN', 'DESIGN_DONE', 'PRINTING')
await go(old.skipped, 'DESIGN_DONE', 'PRINTING')
await go(old.archived, 'DESIGN', 'DESIGN_DONE', 'PRINTING', 'DONE'); await mutate('archive', old.archived, { deliveryMethod: 'received' })
await go(old.paid, 'DESIGN_DONE')
await mutate('edit', old.paid, { ...input, customerType: 'priority' })
await mutate('edit', old.paid, { ...input, meter: 6 })
await db.query("SELECT printex_daily_report('2026-09-01','2026-09-30')")
await db.exec('RESET ROLE')
const before = Object.fromEntries(await Promise.all(Object.entries(old).map(async ([name, id]) => [name, await order(id)])))
const activity = (await db.query('SELECT count(*)::int AS n FROM order_activity')).rows[0].n
await db.exec(schema(FLOW))
await db.exec(schema(FLOW))
const queued = (await db.query('SELECT count(*)::int AS n FROM report_refresh_queue')).rows[0].n
// Between file 19 and file 20 the app still sends the customer type, which file 19 requires.
await as('manager')
const between = uid(150)
await assert.rejects(mutate('create', between, { ...input, customerType: undefined }), /tidak lengkap/)
await mutate('create', between, input); await mutate('delete', between)
await db.exec('RESET ROLE')
const NO_TYPE = '20_hapus_tipe_customer.sql'
const logged = (await db.query('SELECT count(*)::int AS n FROM order_activity')).rows[0].n
await db.exec(schema(NO_TYPE))
await db.exec(schema(NO_TYPE))

test('the new stages replace Order Masuk and stay in one fixed order, also when the file runs twice', async () => {
  assert.deepEqual((await db.query('SELECT code FROM production_steps ORDER BY sequence')).rows.map(row => row.code),
    ['DESIGN', 'DESIGN_DONE', 'SPK', 'PRINTING', 'PRESS', 'DONE', 'ARCHIVE'])
  assert.deepEqual((await db.query('SELECT min(sequence) AS first,max(sequence) AS last FROM production_steps')).rows[0], { first: 1, last: 7 })
})

test('running orders keep their data; Order Masuk and unstarted designs wait in Order Masuk of the design board', async () => {
  const now = Object.fromEntries(await Promise.all(Object.entries(old).map(async ([name, id]) => [name, await order(id)])))
  assert.deepEqual([now.intake, now.waiting, now.working].map(row => [row.code, row.design_status]), [['DESIGN', 'incoming'], ['DESIGN', 'incoming'], ['DESIGN', 'process']])
  assert.equal(now.paid.code, 'DESIGN_DONE'); assert.equal(now.skipped.code, 'PRINTING'); assert.equal(now.archived.code, 'ARCHIVE')
  for (const name of Object.keys(old)) for (const field of ['spk_code', 'production_type', 'meter', 'customer', 'version']) assert.equal(now[name][field], before[name][field], `${name} ${field}`)
  assert.equal(String(now.archived.archive_finalized_at), String(before.archived.archive_finalized_at))
  assert.equal(logged, activity + 2, 'The migration is not logged as user activity')
})

test('the customer type is gone from orders, stored reports and the activity log; everything else stays', async () => {
  const count = async sql => (await db.query('SELECT count(*)::int AS n FROM ' + sql)).rows[0].n
  assert.equal(await count("information_schema.columns WHERE table_schema='public' AND column_name='customer_type'"), 0)
  assert.equal(await count("report_order_payloads WHERE data ? 'customer_type'"), 0)
  assert.ok(await count('report_order_payloads') > 0)
  assert.equal(await count("order_activity WHERE changes ? 'customer_type'"), 0)
  const edits = (await db.query("SELECT changes FROM order_activity WHERE order_identity=$1 AND action='edit'", [old.paid])).rows
  assert.deepEqual(edits, [{ changes: { meter: [5, 6] } }], 'An edit of only the customer type has nothing left to show')
  assert.equal(await count('order_activity'), logged - 1)
  assert.equal(await count("pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND p.prosrc ~ 'customer_?[tT]ype'"), 0, 'No function mentions it any more')
})

test('the history of old orders reads as the new flow and reports no longer mention Order Masuk', async () => {
  assert.deepEqual(await trail(old.intake), ['DESIGN entered'])
  assert.deepEqual(await trail(old.waiting), ['DESIGN entered'])
  assert.deepEqual(await trail(old.returned), ['DESIGN entered', 'DESIGN completed DESIGN_DONE', 'DESIGN_DONE completed PRINTING'])
  assert.deepEqual(await trail(old.skipped), ['DESIGN_DONE entered', 'DESIGN_DONE completed PRINTING'])
  assert.deepEqual(await trail(old.archived), ['DESIGN entered', 'DESIGN completed DESIGN_DONE', 'DESIGN_DONE completed PRINTING', 'PRINTING completed DONE', 'DONE completed ARCHIVE'])
  assert.equal(queued, 0, 'Reports are rebuilt by the file itself')
  const metrics = (await db.query("SELECT dimension,order_count::int AS n FROM report_daily_summaries WHERE metric='process' AND order_count>0 ORDER BY dimension")).rows
  assert.deepEqual(metrics, [{ dimension: 'DESIGN', n: 2 }, { dimension: 'DESIGN_DONE', n: 3 }, { dimension: 'DONE', n: 1 }, { dimension: 'PRINTING', n: 1 }])
})

test('a design order needs only a name and an estimate, and keeps its SPK code until the SPK is issued', async () => {
  await as('customer_service')
  const id = uid(201)
  await assert.rejects(mutate('create', id, { design: true, customerName: ' ', dueDate: '2026-09-12' }), /wajib diisi/)
  await assert.rejects(mutate('create', id, { design: true, customerName: 'Sinar' }), /wajib diisi/)
  await mutate('create', id, { design: true, customerName: ' Sinar Jaya ', dueDate: '2026-09-12' })
  const made = await order(id)
  assert.deepEqual([made.code, made.design_status, made.customer, made.production_type, Number(made.meter)], ['DESIGN', 'incoming', 'Sinar Jaya', '', 0])
  assert.match(made.spk_code, /^SPK-\d{10}$/)
  await mutate('edit', id, { customerName: 'Sinar Abadi', dueDate: '2026-09-13', notes: 'logo biru' })
  assert.deepEqual([(await order(id)).customer, (await order(id)).notes, (await order(id)).production_type], ['Sinar Abadi', 'logo biru', ''])
  await as('designer')
  for (const status of ['process', 'review', 'revision', 'review']) await mutate('design', id, { status })
  await mutate('move', id, { code: 'DESIGN_DONE' })
  await as('customer_service')
  await assert.rejects(mutate('move', id, { code: 'SPK' }), /Data SPK belum lengkap/)
  await assert.rejects(mutate('move', id, { code: 'PRINTING' }), /previous or next/)
  await assert.rejects(mutate('issue', id, { ...input, productionType: 'Tidak Ada' }), /Jenis produksi tidak tersedia/)
  await mutate('issue', id, { ...input, customerName: 'Sinar Abadi', productionType: 'Sublim', paperWidth: '1.6', meter: 12 })
  const issued = await order(id)
  assert.deepEqual([issued.code, issued.spk_code, issued.production_type, Number(issued.meter), issued.file_title], ['SPK', made.spk_code, 'Sublim', 12, 'uji.cdr'])
  await assert.rejects(mutate('issue', id, input), /Menunggu Pembayaran/)
  assert.deepEqual(await trail(id), ['DESIGN entered', 'DESIGN completed DESIGN_DONE', 'DESIGN_DONE completed SPK'])
  const log = (await db.query('SELECT action,changes FROM order_activity WHERE order_identity=$1 ORDER BY occurred_at', [id])).rows
  assert.deepEqual(log.filter(row => row.action === 'design').map(row => row.changes.design), [['incoming', 'process'], ['process', 'review'], ['review', 'revision'], ['revision', 'review']])
  assert.deepEqual(log.at(-1).action, 'issue')
})

test('an order with a finished design starts at Penerbitan SPK without design stages', async () => {
  await as('customer_service')
  const id = uid(202)
  await mutate('create', id, input)
  assert.equal((await order(id)).code, 'SPK')
  await go(id, 'PRINTING', 'DONE')
  assert.deepEqual(await trail(id), ['SPK entered', 'SPK completed PRINTING', 'PRINTING completed DONE'])
  const today = (await db.query("SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date::text AS d")).rows[0].d
  const rows = (await db.query('SELECT printex_daily_report($1,$1) AS r', [today])).rows[0].r.rows
  assert.ok(rows.some(row => row.metric === 'timing' && row.dimension === 'SPK' && Number(row.count) === 1))
  assert.ok(rows.some(row => row.metric === 'production' && Number(row.count) >= 1), 'Production time starts at Penerbitan SPK')
})

test('a finished design dragged back lands in the chosen design column, otherwise in Revisi', async () => {
  await as('designer')
  const id = uid(203)
  await mutate('create', id, { design: true, customerName: 'Balik', dueDate: '2026-09-12' })
  await go(id, 'DESIGN_DONE')
  await mutate('move', id, { code: 'DESIGN', designStatus: 'review' })
  assert.equal((await order(id)).design_status, 'review')
  await go(id, 'DESIGN_DONE', 'DESIGN')
  assert.equal((await order(id)).design_status, 'revision')
  await assert.rejects(mutate('move', id, { code: 'DESIGN', designStatus: 'x' }), /tidak valid/)
})

test('Operator works from Penerbitan SPK on and cannot touch designs or issue an SPK', async () => {
  const direct = uid(204)
  await as('manager')
  await mutate('create', direct, input)
  await as('operator')
  const denied = error => error.code === '42501'
  await go(direct, 'PRINTING', 'SPK')
  await assert.rejects(mutate('move', direct, { code: 'DESIGN_DONE' }), denied)
  await assert.rejects(mutate('move', old.paid, { code: 'SPK' }), denied)
  await assert.rejects(mutate('issue', old.paid, input), denied)
  await assert.rejects(mutate('design', old.waiting, { status: 'process' }), denied)
  await assert.rejects(db.query('SELECT printex_start_run($1)', [old.waiting]), denied)
  await as('manager')
  await go(old.paid, 'SPK')
  assert.equal((await order(old.paid)).code, 'SPK', 'An old order with complete data moves on without filling the form again')
})

test('the sample data script fills every stage and design status of the new flow', async () => {
  await db.exec('RESET ROLE')
  await db.exec(readFileSync('supabase/manual/2_DATA_UJI_7_HARI.sql', 'utf8'))
  const stages = (await db.query('SELECT s.code,count(*)::int AS n FROM orders o JOIN production_steps s ON s.id=o.current_step_id GROUP BY s.code')).rows.map(row => row.code)
  for (const code of ['DESIGN', 'DESIGN_DONE', 'SPK', 'DONE', 'ARCHIVE']) assert.ok(stages.includes(code), code)
  assert.equal((await db.query("SELECT count(DISTINCT design_status)::int AS n FROM orders o JOIN production_steps s ON s.id=o.current_step_id WHERE s.code='DESIGN'")).rows[0].n, 4)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM orders o JOIN production_steps s ON s.id=o.current_step_id WHERE s.code NOT IN ('DESIGN','DESIGN_DONE') AND o.production_type=''")).rows[0].n, 0)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM orders o WHERE NOT EXISTS (SELECT 1 FROM process_history h WHERE h.order_id=o.id)')).rows[0].n, 0)
})
