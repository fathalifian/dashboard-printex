import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test, after } from 'node:test'

// The bundled setup on an empty database, as in the Supabase SQL Editor.
const db = new PGlite()
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, deleted_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}', raw_app_meta_data jsonb DEFAULT '{}');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon;
CREATE PUBLICATION supabase_realtime;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,created_at timestamptz DEFAULT now(),UNIQUE(bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated,anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated;
GRANT SELECT ON storage.buckets TO authenticated;`)
await db.exec(readFileSync('supabase/SETUP.sql', 'utf8').replace(/CREATE EXTENSION IF NOT EXISTS "uuid-ossp";/, ''))

const owner = '00000000-0000-4000-8000-0000000000a1', operator = '00000000-0000-4000-8000-0000000000a2'
await db.query(`INSERT INTO auth.users(id,email) VALUES($1,'owner@example.test'),($2,'operator@example.test')`, [owner, operator])
await db.query(`UPDATE profiles SET role='manager',is_active=true WHERE id=$1`, [owner])
await db.query(`UPDATE profiles SET role='operator',is_active=true WHERE id=$1`, [operator])
const as = async user => { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claim.sub',$1,false)`, [user]); await db.exec('SET ROLE authenticated') }
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0]
const today = (await one(`SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date::text AS d`)).d
const machine = async name => (await one('SELECT id FROM production_machines WHERE name=$1', [name])).id
const version = async id => (await one('SELECT version FROM orders WHERE id=$1', [id])).version
async function create(id, productionType, meter) {
  await db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', id, { customerName: 'Customer ' + id.slice(-2), productionType, meter, orderDate: today, dueDate: today, notes: '', fileTitle: 'FILE-' + id.slice(-4) + '.cdr' }])
}
async function move(id, code) {
  await db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['move', id, await version(id), { code }])
}
// Orders with full data start at Penerbitan SPK; design orders start at Proses Desain.
async function createDesign(id) {
  await db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', id, { design: true, customerName: 'Customer ' + id.slice(-2), dueDate: today }])
}
async function toPrinting(id, machineName) {
  await db.query('SELECT printex_set_print_machine($1,$2,$3,true)', [id, await version(id), await machine(machineName)])
}

test('setup seeds one location: four machines, standard working time and crew, no branch columns', async () => {
  await as(owner)
  assert.deepEqual((await db.query('SELECT kind,name FROM production_machines ORDER BY name')).rows.map(row => row.name), ['DTF 1', 'Fedar 1', 'Fedar 2', 'Press 1'])
  assert.deepEqual(await one('SELECT shifts,shift_hours::float,planned_downtime_minutes,effective_hours::float,operators_printing,operators_dtf,operators_press,operators_design FROM production_settings'),
    { shifts: 1, shift_hours: 9, planned_downtime_minutes: 120, effective_hours: 7, operators_printing: 2, operators_dtf: 1, operators_press: 3, operators_design: 1 })
  await db.exec('RESET ROLE')
  assert.equal((await one(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND column_name='branch_id'`)).n, 0)
  assert.equal(await one(`SELECT to_regclass('public.branches') AS t`).then(row => row.t), null)
  await as(owner)
  const status = (await one('SELECT printex_online_status() AS s')).s
  assert.equal(status.schema_version, 12)
  assert.equal(status.daily_summaries_enabled, true)
})

test('working time recomputes effective hours; only owner/admin change settings and machines', async () => {
  await as(owner)
  await db.query('UPDATE production_settings SET shift_hours=8.5, planned_downtime_minutes=90, version=version+1')
  assert.equal((await one('SELECT effective_hours::float AS h FROM production_settings')).h, 7)
  await assert.rejects(db.query('UPDATE production_settings SET shifts=3, shift_hours=9'), /maksimal 24 jam/)
  await db.query('UPDATE production_settings SET shift_hours=9, planned_downtime_minutes=120')
  await db.query(`INSERT INTO production_machines(kind,name) VALUES('fedar','Fedar 3')`)
  await assert.rejects(db.query(`INSERT INTO production_machines(kind,name) VALUES('fedar','fedar 3')`), /duplicate|unique/i)
  await db.query(`UPDATE production_machines SET removed_at=now() WHERE name='Fedar 3'`)
  await as(operator)
  await db.query('UPDATE production_settings SET operators_press=9')
  await db.query(`UPDATE production_machines SET name='X' WHERE name='Press 1'`)
  await assert.rejects(db.query(`INSERT INTO production_machines(kind,name) VALUES('press','Press 2')`), /row-level security/)
  await as(owner)
  assert.equal((await one('SELECT operators_press FROM production_settings')).operators_press, 3, 'Operator update is filtered by RLS')
  assert.equal((await one(`SELECT count(*)::int AS n FROM production_machines WHERE name='Press 1'`)).n, 1)
})

test('print machine must match the material; runs are one per order and per print machine; pressed DTF is not recorded', async () => {
  await as(owner)
  const sublim = 'bbbbbbbb-0000-4000-8000-000000000001', dtf = 'bbbbbbbb-0000-4000-8000-000000000002', other = 'bbbbbbbb-0000-4000-8000-000000000003'
  await create(sublim, 'Sublim', 40); await create(dtf, 'DTF', 6); await create(other, 'Jersey', 10)
  await assert.rejects(db.query('SELECT printex_set_print_machine($1,$2,$3,true)', [dtf, await version(dtf), await machine('Fedar 1')]), /DTF hanya dapat dicetak di mesin DTF/)
  await db.query('SELECT printex_set_print_machine($1,$2,$3,true)', [dtf, await version(dtf), await machine('DTF 1')])
  await toPrinting(sublim, 'Fedar 1'); await toPrinting(other, 'Fedar 1')
  await as(operator)
  const startRun = async id => (await one('SELECT printex_start_run($1) AS id', [id])).id
  assert.equal(await startRun(sublim), await startRun(sublim), 'Mulai twice keeps the run that is already open')
  await assert.rejects(db.query('SELECT printex_start_run($1)', [other]), new RegExp('Mesin Fedar 1 masih mengerjakan ' + (await one('SELECT spk_code FROM orders WHERE id=$1', [sublim])).spk_code))
  await db.query('SELECT printex_finish_run($1)', [sublim])
  await db.query('SELECT printex_start_run($1)', [dtf])
  // Moving the card closes a run that was left open.
  await as(owner)
  await move(dtf, 'PRESS')
  assert.equal((await one('SELECT count(*)::int AS n FROM print_runs WHERE order_id=$1 AND ended_at IS NULL', [dtf])).n, 0)
  await as(operator)
  await assert.rejects(db.query('SELECT printex_start_run($1)', [dtf]), /Press DTF memakai lini sendiri/)
  await as(owner)
  await move(sublim, 'PRESS')
  await as(operator)
  await db.query('SELECT printex_start_run($1)', [sublim])
  assert.equal((await one(`SELECT m.name FROM print_runs r JOIN production_machines m ON m.id=r.machine_id WHERE r.order_id=$1 AND r.stage='press'`, [sublim])).name, 'Press 1')
  await db.query('SELECT printex_finish_run($1)', [sublim])
})

test('efficiency inputs: run meters, standard crew x effective hours, day overrides and zero crews', async () => {
  await as(owner)
  const inputs = async () => (await one('SELECT printex_efficiency_inputs($1,$1) AS r', [today])).r
  let result = await inputs()
  const printing = result.runs.filter(row => row.stage === 'printing')
  assert.equal(printing.reduce((sum, row) => sum + Number(row.meter), 0), 46, 'Sublim 40 m + DTF 6 m')
  assert.equal(result.runs.filter(row => row.stage === 'press').reduce((sum, row) => sum + Number(row.meter), 0), 40, 'Only the Sublim press run counts')
  const crew = rows => Object.fromEntries(rows.map(row => [row.stage, [Number(row.manHours), Number(row.peopleDays)]]))
  assert.deepEqual(crew(result.shifts), { design: [7, 1], dtf: [7, 1], press: [21, 3], printing: [14, 2] })
  await db.query('SELECT printex_set_operator_shift($1,$2,$3,$4)', [today, 'press', 2, 6])
  await db.query('SELECT printex_set_operator_shift($1,$2,$3,$4)', [today, 'dtf', 0, 1])
  result = await inputs()
  assert.deepEqual(crew(result.shifts), { design: [7, 1], press: [12, 2], printing: [14, 2] })
  await db.query('SELECT printex_set_operator_shift($1,$2,NULL,1)', [today, 'dtf'])
  assert.deepEqual(crew((await inputs()).shifts).dtf, [7, 1], 'NULL returns the day to the standard crew')
  await assert.rejects(db.query(`SELECT printex_set_operator_shift(((now() AT TIME ZONE 'Asia/Jakarta')::date + 1),'press',1,1)`), /Tanggal tidak valid/)
  await as(operator)
  await assert.rejects(db.query('SELECT printex_set_operator_shift($1,$2,$3,$4)', [today, 'press', 1, 1]), /dapat mengisi jam operator/)
  await db.exec('RESET ROLE')
  await assert.rejects(db.query(`INSERT INTO operator_shifts(work_date,stage,people,hours) VALUES($1,'design',51,1)`, [today]), /check/)
})

test('daily reports: output and intake per day, details, rename refresh and retained milestones of deleted orders', async () => {
  await as(owner)
  const report = async () => (await one('SELECT printex_daily_report($1,$1) AS r', [today])).r
  const total = (rows, metric, dimension) => rows.filter(row => row.metric === metric && (dimension === undefined || row.dimension === dimension)).reduce((sum, row) => ({ count: sum.count + Number(row.count), meter: sum.meter + Number(row.meter) }), { count: 0, meter: 0 })
  let result = await report()
  assert.equal(result.pending, false)
  assert.deepEqual(total(result.rows, 'output', 'sublim'), { count: 1, meter: 40 }, 'Finished Sublim print')
  assert.deepEqual(total(result.rows, 'output', 'dtf'), { count: 1, meter: 6 })
  assert.equal(total(result.rows, 'intake').count, 3)
  const details = (await one(`SELECT printex_report_details($1,$1,'process','PRINTING') AS r`, [today])).r
  assert.equal(details.total, 2)
  assert.ok(details.items.every(item => item.event.actorName === null), 'Reports never store who moved an order')
  await db.exec('RESET ROLE')
  await db.query(`UPDATE customers SET name='Renamed' WHERE id=(SELECT customer_id FROM orders WHERE file_title='FILE-0001.cdr')`)
  assert.equal((await one(`SELECT count(*)::int AS n FROM report_refresh_queue q JOIN orders o ON o.id=q.order_id WHERE o.file_title='FILE-0001.cdr'`)).n, 1, 'A customer rename queues its orders')
  await as(owner)
  assert.equal((await report()).pending, false)
  // A deleted order keeps its process milestones but leaves intake and output.
  const id = 'bbbbbbbb-0000-4000-8000-000000000003'
  await db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['delete', id, await version(id), {}])
  result = await report()
  assert.equal(total(result.rows, 'intake').count, 2)
  assert.equal(total(result.rows, 'process', 'SPK').count, 3, 'Milestone of the deleted order is retained')
  await as(operator)
  await assert.rejects(db.query('SELECT * FROM report_daily_summaries'), /permission denied/, 'Summary tables are read only through the RPC')
})

after(async () => { await db.close() })

test('changing the machine of a running order frees the old machine; a run left behind by an earlier stage blocks nothing', async () => {
  await as(owner)
  const [first, second, third] = [6, 7, 8].map(n => 'bbbbbbbb-0000-4000-8000-00000000001' + n)
  for (const id of [first, second, third]) { await create(id, 'Sublim', 5); await toPrinting(id, 'Fedar 1') }
  const start = id => db.query('SELECT printex_start_run($1)', [id])
  const change = async (id, name) => db.query('SELECT printex_set_print_machine($1,$2,$3,false)', [id, await version(id), await machine(name)])
  const running = async id => (await one('SELECT m.name FROM print_runs r JOIN production_machines m ON m.id=r.machine_id WHERE r.order_id=$1 AND r.ended_at IS NULL', [id]))?.name
  await start(first)
  await change(first, 'Fedar 2')
  assert.equal(await running(first), 'Fedar 2')
  await start(second)
  assert.equal(await running(second), 'Fedar 1')
  await assert.rejects(change(second, 'Fedar 2'), /Mesin Fedar 2 masih mengerjakan/)
  assert.equal(await running(second), 'Fedar 1', 'A refused change leaves everything as it was')
  // An import can move an order without closing its run.
  await db.exec('RESET ROLE; ALTER TABLE orders DISABLE TRIGGER close_runs_on_move')
  await as(owner); await move(second, 'PRESS')
  await db.exec('RESET ROLE; ALTER TABLE orders ENABLE TRIGGER close_runs_on_move')
  await as(owner); await start(third)
  assert.deepEqual([await running(second), await running(third)], [undefined, 'Fedar 1'])
  for (const id of [first, second, third]) await db.query('SELECT printex_mutate_order($1,$2,$3)', ['delete', id, await version(id)])
})

test('design work time runs in Proses Design and Revisi, pauses during the review and ends when the card moves on', async () => {
  await as(owner)
  const design = 'bbbbbbbb-0000-4000-8000-000000000004'
  const status = async value => db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['design', design, await version(design), { status: value }])
  const runs = async () => (await db.query('SELECT ended_at IS NULL AS open FROM print_runs WHERE order_id=$1 ORDER BY started_at,ended_at NULLS LAST', [design])).rows.map(row => row.open)
  await createDesign(design)
  await as(operator)
  await assert.rejects(db.query('SELECT printex_start_run($1)', [design]), /tidak dapat mengerjakan desain/)
  await as(owner)
  await db.query('SELECT printex_start_run($1)', [design])
  assert.equal((await one('SELECT design_status FROM orders WHERE id=$1', [design])).design_status, 'process', 'Mulai moves the design to Proses Design')
  assert.equal((await one(`SELECT machine_id FROM print_runs WHERE order_id=$1 AND stage='design'`, [design])).machine_id, null)
  await db.query('SELECT printex_start_run($1)', [design])
  assert.deepEqual(await runs(), [true], 'Mulai twice keeps one run')
  await status('review')
  assert.deepEqual(await runs(), [false])
  await assert.rejects(db.query('SELECT printex_start_run($1)', [design]), /direview customer/)
  await status('revision')
  assert.deepEqual(await runs(), [false, true])
  await assert.rejects(status('selesai'), /tidak valid/)
  await move(design, 'DESIGN_DONE')
  assert.deepEqual(await runs(), [false, false])
  await assert.rejects(status('process'), /hanya dapat diubah di Proses Desain/)
  await move(design, 'DESIGN')
  assert.equal((await one('SELECT design_status FROM orders WHERE id=$1', [design])).design_status, 'revision', 'A design sent back continues in Revisi')
  await move(design, 'DESIGN_DONE')
  assert.equal((await one('SELECT count(*)::int AS n FROM print_runs WHERE order_id=$1 AND ended_at IS NULL', [design])).n, 0)
  const result = (await one('SELECT printex_efficiency_inputs($1,$1) AS r', [today])).r
  assert.ok(result.runs.every(row => row.stage !== 'design' || Number(row.meter) === 0), 'Design runs never count as machine runs on the client')
})

test('the archive report finds an order by its file title and returns the title', async () => {
  await as(owner)
  const id = 'bbbbbbbb-0000-4000-8000-000000000042'
  await create(id, 'DTF', 3)
  for (const code of ['PRINTING', 'PRESS', 'DONE']) await move(id, code)
  await db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['archive', id, await version(id), { deliveryMethod: 'received' }])
  await one('SELECT printex_daily_report($1,$1) AS r', [today])
  const find = async text => (await one("SELECT printex_report_details($1,$1,'archive','',0,50,$2) AS r", [today, text])).r
  const found = await find('file-0042')
  assert.equal(found.total, 1)
  assert.equal(found.items[0].order.file_title, 'FILE-0042.cdr')
  assert.equal((await find('tidak-ada')).total, 0)
})

test('the print machine is stored with the SPK, follows the material, and is fixed from Proses Sublim on', async () => {
  await as(owner)
  const direct = 'cccccccc-0000-4000-8000-000000000001', design = 'cccccccc-0000-4000-8000-000000000002', old = 'cccccccc-0000-4000-8000-000000000003'
  const data = { customerName: 'Mesin', productionType: 'Batik', meter: 0, paperWidth: '1.2', orderDate: today, dueDate: today, notes: '', fileTitle: 'm.cdr' }
  const mutate = async (action, id, extra) => db.query('SELECT printex_mutate_order($1,$2,$3,$4)', [action, id, action === 'create' ? null : await version(id), { ...data, ...extra }])
  const on = async id => (await one('SELECT m.name FROM orders o LEFT JOIN production_machines m ON m.id=o.print_machine_id WHERE o.id=$1', [id])).name
  const fedar1 = await machine('Fedar 1'), fedar2 = await machine('Fedar 2'), dtf1 = await machine('DTF 1')
  await assert.rejects(mutate('create', direct, { printMachineId: dtf1 }), /DTF hanya dapat dicetak di mesin DTF/)
  await assert.rejects(mutate('create', direct, { printMachineId: await machine('Press 1') }), /bahan lain di mesin Fedar/)
  await assert.rejects(mutate('create', direct, { printMachineId: await machine('Fedar 3') }), /Mesin tidak tersedia/)
  await mutate('create', direct, { printMachineId: fedar1 })
  assert.equal(await on(direct), 'Fedar 1')
  await mutate('edit', direct, { printMachineId: fedar2 }); assert.equal(await on(direct), 'Fedar 2')
  await mutate('edit', direct, {}); assert.equal(await on(direct), 'Fedar 2', 'A page without this field keeps the machine')
  await mutate('edit', direct, { productionType: 'DTF' }); assert.equal(await on(direct), null, 'A Fedar does not stay on a DTF order')
  await mutate('edit', direct, { printMachineId: fedar2 })
  await createDesign(design); await move(design, 'DESIGN_DONE')
  await mutate('issue', design, { productionType: 'DTF', printMachineId: dtf1 })
  assert.equal(await on(design), 'DTF 1')
  assert.deepEqual((await one("SELECT changes->'machine' AS m FROM order_activity WHERE order_identity=$1 AND action='issue'", [design])).m, [null, 'DTF 1'])
  await mutate('create', old, {}); assert.equal(await on(old), null)
  await as(operator)
  await toPrinting(direct, 'Fedar 2'); assert.equal(await on(direct), 'Fedar 2')
  await as(owner)
  await mutate('edit', direct, { printMachineId: fedar1 }); assert.equal(await on(direct), 'Fedar 2', 'While printing only the board changes the machine')
  for (const id of [direct, design, old]) await db.query("SELECT printex_mutate_order('delete',$1,$2)", [id, await version(id)])
})

test('press works on up to 3 orders at once and their shared time counts once', async () => {
  await as(owner)
  const ids = [1, 2, 3, 4].map(n => 'bbbbbbbb-0000-4000-8000-00000000002' + n)
  for (const id of ids) { await create(id, 'Sublim', 10); await toPrinting(id, 'Fedar 1'); await move(id, 'PRESS') }
  const press = async () => (await one('SELECT printex_efficiency_inputs($1,$1) AS r', [today])).r.runs.filter(row => row.stage === 'press').reduce((sum, row) => sum + Number(row.milliseconds), 0)
  const start = id => db.query('SELECT printex_start_run($1)', [id])
  const before = await press()
  await as(operator)
  for (const id of ids.slice(0, 3)) await start(id)
  await start(ids[0])
  const codes = []
  for (const id of ids.slice(0, 3)) codes.push((await one('SELECT spk_code FROM orders WHERE id=$1', [id])).spk_code)
  await assert.rejects(start(ids[3]), error => /sudah mengerjakan 3 SPK/.test(error.message) && codes.every(code => error.message.includes(code)))
  // Two orders share the first second; the third one adds a separate second.
  await db.exec('RESET ROLE')
  const at = async (id, from, to) => db.query(`UPDATE print_runs SET started_at=date_trunc('day',now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'+$2::interval, ended_at=date_trunc('day',now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'+$3::interval WHERE order_id=$1 AND stage='press'`, [id, from, to])
  await at(ids[0], '0 s', '1 s'); await at(ids[1], '0 s', '1 s'); await at(ids[2], '2 s', '3 s')
  await as(owner)
  assert.ok(Math.abs(await press() - before - 2000) < 100, 'Shared time is counted once')
  await start(ids[3])
  for (const id of ids) await db.query('SELECT printex_mutate_order($1,$2,$3)', ['delete', id, await version(id)])
})
