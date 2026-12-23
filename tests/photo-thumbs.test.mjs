import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = ts.transpileModule(readFileSync('src/lib/photo-thumbs.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText
const { createPhotoThumbs } = await import(`data:text/javascript,${encodeURIComponent(source)}`)
const tick = () => new Promise(resolve => setTimeout(resolve, 5))

function device() {
  const stored = new Map()
  const store = { match: async key => stored.get(key)?.clone(), put: async (key, value) => { stored.set(key, value) }, keys: async () => [...stored.keys()], delete: async key => stored.delete(key) }
  return { stored, storage: { open: async () => store, delete: async () => { stored.clear(); return true } } }
}
function thumbs(storage, load) {
  const loads = []
  return { loads, ...createPhotoThumbs({ storage: () => storage, toUrl: photo => `blob:${photo.size}`, load: load ?? (async path => { loads.push(path); return new Blob([path]) }) }) }
}

test('a photo is downloaded once per device: cards share it and the next visit reads the stored copy', async () => {
  const { storage, stored } = device(), first = thumbs(storage)
  assert.deepEqual(await Promise.all([first.get('o/a.webp'), first.get('o/a.webp')]), ['blob:8', 'blob:8'])
  await tick()
  const next = thumbs(storage)
  assert.equal(await next.get('o/a.webp'), 'blob:8')
  assert.deepEqual([first.loads, next.loads], [['o/a.webp'], []])
  await next.clear()
  assert.equal(stored.size, 0, 'Logout removes the stored photos')
  await next.get('o/a.webp')
  assert.deepEqual(next.loads, ['o/a.webp'])
})

test('the device store stays bounded, may be missing or refuse, and a failed download can be retried', async () => {
  const { storage, stored } = device(), many = thumbs(storage)
  for (let i = 0; i < 305; i++) { await many.get(`o/${i}.webp`); await tick() }
  assert.equal(stored.size, 300)
  assert.ok(!stored.has('/order-photo-thumbs/o/0.webp') && stored.has('/order-photo-thumbs/o/304.webp'))
  for (const broken of [undefined, { open: async () => { throw new Error('denied') } }]) assert.equal(await thumbs(broken).get('o/a.webp'), 'blob:8')
  let fail = true
  const flaky = thumbs(undefined, async () => { if (fail) throw new Error('offline'); return new Blob(['ok']) })
  await assert.rejects(() => flaky.get('o/a.webp'), /offline/)
  fail = false
  assert.equal(await flaky.get('o/a.webp'), 'blob:2')
})
