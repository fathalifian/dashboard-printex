import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test, after } from 'node:test'

const db = new PGlite()
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, deleted_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon;
CREATE PUBLICATION supabase_realtime;`)
// Supabase owns this schema in production; model Storage metadata and RLS locally.
await db.exec(`CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,created_at timestamptz DEFAULT now(),UNIQUE(bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated,anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated;
GRANT SELECT ON storage.buckets TO authenticated;`)
for(const file of readdirSync('supabase/schema').filter(file=>file.endsWith('.sql')).sort()) {
  try {await db.exec(readFileSync('supabase/schema/'+file,'utf8'))}catch(error){console.error('Schema file failed:',file,error.message);throw error}
}

// Seed as the database owner (bypasses RLS), then move one order through two stages.
await db.exec(`
  INSERT INTO public.customers(id,name,phone) VALUES
    ('22222222-0000-4000-8000-000000000001','Budi Rahasia','+62 818-1804-203'),
    ('22222222-0000-4000-8000-000000000002','Sari Lain','0812 5555 9999');
  INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,current_step_id,order_date,due_at,notes)
    VALUES('33333333-0000-4000-8000-000000000001','SPK-1100','22222222-0000-4000-8000-000000000001','sublim',12.5,
      (SELECT id FROM public.production_steps WHERE code='ORDER_IN'),'2026-09-01','2026-09-05','catatan internal rahasia');
  INSERT INTO public.orders(id,spk_code,customer_id,production_type,meter,current_step_id,order_date,due_at)
    VALUES('33333333-0000-4000-8000-000000000002','SPK-1101','22222222-0000-4000-8000-000000000002','DTF',3,
      (SELECT id FROM public.production_steps WHERE code='ORDER_IN'),'2026-09-02','2026-09-08');
  UPDATE public.orders SET current_step_id=(SELECT id FROM public.production_steps WHERE code='DESIGN') WHERE spk_code='SPK-1100';
  UPDATE public.orders SET current_step_id=(SELECT id FROM public.production_steps WHERE code='DESIGN_DONE') WHERE spk_code='SPK-1100';
  UPDATE public.orders SET current_step_id=(SELECT id FROM public.production_steps WHERE code='PRINTING') WHERE spk_code='SPK-1100';
  UPDATE public.orders SET current_step_id=(SELECT id FROM public.production_steps WHERE code='DESIGN') WHERE spk_code='SPK-1101';
  UPDATE public.orders SET current_step_id=(SELECT id FROM public.production_steps WHERE code='DESIGN_DONE') WHERE spk_code='SPK-1101';
  UPDATE public.orders SET current_step_id=(SELECT id FROM public.production_steps WHERE code='PRINTING') WHERE spk_code='SPK-1101';
  -- DTF boleh langsung dari cetak ke selesai (tanpa press).
  UPDATE public.orders SET current_step_id=(SELECT id FROM public.production_steps WHERE code='DONE') WHERE spk_code='SPK-1101';
`)
after(() => db.close())

// Calls the function exactly as /api/lacak does: with the server's service role, after its rate limit.
async function trackRaw(query) {
  await db.exec('SET ROLE service_role')
  try {
    const { rows } = await db.query('SELECT public.printex_track_orders($1)::text AS result', [query])
    return rows[0].result
  } finally {
    await db.exec('RESET ROLE')
  }
}
async function track(query) {
  return JSON.parse(await trackRaw(query))
}

test('visitors and signed-in users cannot call the lookup directly, only the server can', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`SET ROLE ${role}`)
    try { await assert.rejects(() => db.query("SELECT public.printex_track_orders('SPK-1100')"), /permission denied/) }
    finally { await db.exec('RESET ROLE') }
  }
})

test('a visitor finds an order by SPK code, case-insensitively', async () => {
  const [order] = await track(' spk-1100 ')
  assert.equal(order.spkCode, 'SPK-1100')
  assert.equal(order.currentStep, 'PRINTING')
  assert.equal(order.meter, 12.5)
  assert.equal(order.archived, false)
})

test('search is by order number only: a WhatsApp number does not find orders', async () => {
  for (const query of ['0818 1804 203', '+62 818-1804-203', '628181804203']) {
    assert.deepEqual(await track(query), [], query)
  }
})

test('no personal data is returned for an order', async () => {
  await db.exec("UPDATE orders SET file_title='JUDUL-INTERNAL.cdr' WHERE spk_code='SPK-1100'")
  const text = await trackRaw('SPK-1100')
  assert.ok(text.includes('SPK-1100'))
  assert.equal(text.includes('Budi'), false)
  assert.equal(text.includes('818-1804'), false)
  assert.equal(text.includes('rahasia'), false)
  assert.equal(text.includes('catatan'), false)
  assert.equal(text.includes('JUDUL-INTERNAL'), false)
  assert.equal(text.includes('order_id'), false)
})

test('stages show what was passed, skipped, and still pending', async () => {
  const [dtf] = await track('SPK-1101')
  const byCode = Object.fromEntries(dtf.stages.map(stage => [stage.code, stage.status]))
  assert.equal(byCode.ORDER_IN, 'done')
  assert.equal(byCode.DESIGN, 'done')
  assert.equal(byCode.DESIGN_DONE, 'done')
  assert.equal(byCode.PRINTING, 'done')
  assert.equal(byCode.PRESS, 'skipped')
  assert.equal(byCode.DONE, 'current')
  assert.equal(byCode.ARCHIVE, 'pending')
  assert.ok(dtf.stages.find(stage => stage.code === 'DONE').enteredAt)

  const [sublim] = await track('SPK-1100')
  const sublimCodes = Object.fromEntries(sublim.stages.map(stage => [stage.code, stage.status]))
  assert.equal(sublimCodes.DESIGN, 'done')
  assert.equal(sublimCodes.PRINTING, 'current')
  assert.equal(sublimCodes.PRESS, 'pending')
})

test('a query that matches nothing returns an empty list; too-short queries are rejected', async () => {
  assert.deepEqual(await track('SPK-9999'), [])
  await assert.rejects(track('ab'), /Masukkan nomor order/)
})

test('anonymous visitors cannot read the tables directly', async () => {
  await db.exec('SET ROLE anon')
  await assert.rejects(db.query('SELECT phone FROM public.customers'), /permission denied/)
  await assert.rejects(db.query('SELECT * FROM public.orders'), /permission denied/)
  await db.exec('RESET ROLE')
})
