import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test, after } from 'node:test'

// Pengaturan produk (jenis pesanan dan lebar kertas) on the bundled setup, as in the Supabase SQL Editor.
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

const owner = '00000000-0000-4000-8000-0000000000b1', operator = '00000000-0000-4000-8000-0000000000b2'
await db.query(`INSERT INTO auth.users(id,email) VALUES($1,'owner-produk@example.test'),($2,'operator-produk@example.test')`, [owner, operator])
await db.query(`UPDATE profiles SET role='manager',is_active=true WHERE id=$1`, [owner])
await db.query(`UPDATE profiles SET role='operator',is_active=true WHERE id=$1`, [operator])
const as = async user => { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claim.sub',$1,false)`, [user]); await db.exec('SET ROLE authenticated') }
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0]
const today = (await one(`SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date::text AS d`)).d
const typeId = async name => (await one('SELECT id FROM production_types WHERE name=$1 AND removed_at IS NULL', [name])).id
const widthId = async meters => (await one('SELECT id FROM paper_widths WHERE meters=$1 AND removed_at IS NULL', [meters])).id
const manage = (action, id, value) => db.query('SELECT printex_manage_product_setting($1,$2,$3)', [action, id ?? null, value ?? null])
const version = async id => (await one('SELECT version FROM orders WHERE id=$1', [id])).version
async function create(id, productionType, paperWidth) {
  await db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', id, { customerName: 'Customer ' + id.slice(-2), productionType, meter: 10, paperWidth, customerType: 'regular', orderDate: today, dueDate: today, notes: '', spkCode: 'P-' + id.slice(-4) }])
}
const data = (productionType, paperWidth) => ({ spkCode: 'P-EDIT', customerName: 'Customer', productionType, meter: 10, paperWidth, customerType: 'regular', orderDate: today, dueDate: today, notes: '' })

test('defaults: jenis Sublim, DTF, Umbul-umbul, Batik, Jersey; kertas 1,2, 1,6, 1,8 m; schema version 12', async () => {
  await as(owner)
  assert.deepEqual((await db.query('SELECT name FROM production_types WHERE removed_at IS NULL ORDER BY name')).rows.map(row => row.name), ['Batik', 'DTF', 'Jersey', 'Sublim', 'Umbul-umbul'])
  assert.deepEqual((await db.query('SELECT meters::float8 AS m FROM paper_widths WHERE removed_at IS NULL ORDER BY meters')).rows.map(row => row.m), [1.2, 1.6, 1.8])
  assert.equal((await one('SELECT printex_online_status() AS s')).s.schema_version, 12)
})

test('operators cannot manage product settings', async () => {
  await as(operator)
  await assert.rejects(manage('add_type', null, 'Kaos'), /tidak dapat mengubah pengaturan produk/)
  await assert.rejects(db.query(`INSERT INTO production_types(name) VALUES('Kaos')`), /row-level security|permission denied/)
  await as(owner)
})

test('adding a jenis makes it orderable; duplicates are refused case-insensitively; renaming moves existing orders', async () => {
  await as(owner)
  await manage('add_type', null, '  Kaos   Sablon ')
  assert.ok(await typeId('Kaos Sablon'))
  await assert.rejects(manage('add_type', null, 'kaos sablon'), /sudah ada/)
  const kaos = '20000000-0000-4000-8000-000000000001'
  await create(kaos, 'Kaos Sablon', null)
  assert.equal((await one('SELECT production_type FROM orders WHERE id=$1', [kaos])).production_type, 'Kaos Sablon')
  await manage('rename_type', await typeId('Batik'), 'Batik Tulis')
  const batik = '20000000-0000-4000-8000-000000000002'
  await create(batik, 'Batik', null).catch(error => assert.match(error.message, /Jenis produksi tidak tersedia/))
  await create(batik, 'Batik Tulis', null)
  assert.equal((await one('SELECT count(*)::int AS n FROM orders WHERE production_type=$1', ['Batik Tulis'])).n, 1)
  await assert.rejects(manage('rename_type', await typeId('Sublim'), 'dtf'), /sudah ada/)
})

test('removing a jenis is soft: new orders refuse it, existing orders keep it and can still be saved', async () => {
  await as(owner)
  const jersey = '20000000-0000-4000-8000-000000000003'
  await create(jersey, 'Jersey', null)
  await manage('remove_type', await typeId('Jersey'))
  await assert.rejects(db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', '20000000-0000-4000-8000-000000000004', data('Jersey', null)]), /Jenis produksi tidak tersedia/)
  await db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['edit', jersey, await version(jersey), { ...data('Jersey', null), fileTitle: 'P-KEEP' }])
  assert.equal((await one('SELECT file_title FROM orders WHERE id=$1', [jersey])).file_title, 'P-KEEP')
  await manage('remove_type', await typeId('Umbul-umbul'))
  await assert.rejects(db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['edit', jersey, await version(jersey), data('Umbul-umbul', null)]), /Jenis produksi tidak tersedia/)
  assert.ok(await one('SELECT id FROM production_types WHERE name=$1 AND removed_at IS NOT NULL', ['Jersey']))
})

test('DTF is locked: its name cannot change or be removed, and DTF orders keep paper 0,6 m', async () => {
  await as(owner)
  await assert.rejects(manage('rename_type', await typeId('DTF'), 'Kain DTF'), /tidak dapat diganti namanya/)
  await assert.rejects(manage('remove_type', await typeId('DTF')), /tidak dapat dihapus/)
  const dtf = '20000000-0000-4000-8000-000000000005'
  await create(dtf, 'DTF', '1.2')
  assert.equal(Number((await one('SELECT paper_width FROM orders WHERE id=$1', [dtf])).paper_width), 0.6)
})

test('paper widths: add, reject invalid or duplicate, remove softly, and orders must use an active width', async () => {
  await as(owner)
  await manage('add_paper', null, '2,0')
  assert.equal(Number((await one('SELECT meters FROM paper_widths WHERE meters=2 AND removed_at IS NULL')).meters), 2)
  await assert.rejects(manage('add_paper', null, '0,6'), /khusus DTF/)
  await assert.rejects(manage('add_paper', null, 'lebar'), /tidak valid/)
  await assert.rejects(manage('add_paper', null, '1,2'), /sudah ada/)
  const wide = '20000000-0000-4000-8000-000000000006'
  await create(wide, 'Sublim', '2')
  await manage('remove_paper', await widthId(1.6))
  await assert.rejects(db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', '20000000-0000-4000-8000-000000000007', data('Sublim', '1.6')]), /Lebar kertas tidak tersedia/)
  await assert.rejects(db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['edit', wide, await version(wide), data('Sublim', '1.6')]), /Lebar kertas tidak tersedia/)
})

test('a paper width used by an order cannot change its number; an unused one can', async () => {
  await as(owner)
  await create('20000000-0000-4000-8000-000000000008', 'Sublim', '1.2')
  await assert.rejects(manage('change_paper', await widthId(1.2), '1,25'), /sudah dipakai order/)
  await manage('change_paper', await widthId(1.8), '1,85')
  assert.equal(Number((await one('SELECT meters FROM paper_widths WHERE removed_at IS NULL AND meters=1.85')).meters), 1.85)
})

test('product settings are read-only for operators through RLS as well', async () => {
  await as(operator)
  assert.ok((await db.query('SELECT name FROM production_types')).rows.length >= 1)
  await assert.rejects(db.query(`UPDATE production_types SET removed_at=now()`), /permission denied|row-level security/)
  await as(owner)
})

test('jenis kain: seven defaults; owner adds, duplicates refused; operator refused; orders store and keep the fabric', async () => {
  await as(owner)
  assert.deepEqual((await db.query('SELECT name FROM fabric_types WHERE removed_at IS NULL ORDER BY name')).rows.map(row => row.name),
    ['Adidas Deluxe', 'Embos Topo', 'Jacquard Hexa', 'Milano Deluxe', 'Milanopremium', 'Nike Deluxe', 'Nike Premium'])
  await as(operator)
  await assert.rejects(manage('add_fabric', null, 'Kain Baru'), /tidak dapat mengubah pengaturan produk/)
  await as(owner)
  await manage('add_fabric', null, 'Kain   Baru')
  await assert.rejects(manage('add_fabric', null, 'kain baru'), /sudah ada/)
  const order = '20000000-0000-4000-8000-000000000010'
  await db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', order, { ...data('Sublim', '1.2'), spkCode: 'P-KAIN', fabricType: 'Kain Baru' }])
  assert.equal((await one('SELECT fabric_type FROM orders WHERE id=$1', [order])).fabric_type, 'Kain Baru')
  await assert.rejects(db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', '20000000-0000-4000-8000-000000000011', { ...data('Sublim', '1.2'), fabricType: 'Tidak Ada' }]), /Jenis kain tidak tersedia/)
})

test('jenis kain: rename moves existing orders; removal is soft and old orders keep their fabric', async () => {
  await as(owner)
  const id = await one(`SELECT id FROM fabric_types WHERE name='Kain Baru'`)
  await manage('rename_fabric', id.id, 'Kain Lama')
  const order = '20000000-0000-4000-8000-000000000010'
  assert.equal((await one('SELECT fabric_type FROM orders WHERE id=$1', [order])).fabric_type, 'Kain Lama')
  await manage('remove_fabric', id.id)
  await db.query('SELECT printex_mutate_order($1,$2,$3,$4)', ['edit', order, await version(order), { ...data('Sublim', '1.2'), spkCode: 'P-KAIN2', fabricType: 'Kain Lama' }])
  await assert.rejects(db.query('SELECT printex_mutate_order($1,$2,NULL,$3)', ['create', '20000000-0000-4000-8000-000000000012', { ...data('Sublim', '1.2'), fabricType: 'Kain Lama' }]), /Jenis kain tidak tersedia/)
  assert.equal((await one('SELECT printex_online_status() AS s')).s.schema_version, 12)
})

after(async () => { await db.close() })
