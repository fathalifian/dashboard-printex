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

const machines = compile('src/lib/production-machines.ts')
const product = compile('src/lib/product-settings.ts', { './production-machines': machines })

test('jenis names are trimmed, collapsed, and limited to 40 characters', () => {
  assert.equal(product.cleanProductName('  Kaos   Sablon '), 'Kaos Sablon')
  assert.throws(() => product.cleanProductName('   '), /Nama jenis wajib diisi/)
  assert.throws(() => product.cleanProductName('x'.repeat(41)), /maksimal 40 karakter/)
  assert.throws(() => product.cleanProductName(undefined), /Nama jenis wajib diisi/)
})

test('paper widths accept comma or dot, keep one decimal place style, and refuse DTF 0,6 and out-of-range values', () => {
  assert.equal(product.parsePaperWidth('1,2'), '1.2')
  assert.equal(product.parsePaperWidth(' 1.85 '), '1.85')
  assert.equal(product.parsePaperWidth('2,0'), '2')
  assert.throws(() => product.parsePaperWidth('0,6'), /khusus DTF/)
  assert.throws(() => product.parsePaperWidth('abc'), /tidak valid/)
  assert.throws(() => product.parsePaperWidth('1,234'), /tidak valid/)
  assert.throws(() => product.parsePaperWidth('0,05'), /antara 0,1 dan 10/)
  assert.throws(() => product.parsePaperWidth('11'), /antara 0,1 dan 10/)
})

test('labels and rows: DTF is recognised like production-machines does, numeric widths become text', () => {
  assert.equal(product.paperLabel('1.2'), '1,2 meter')
  assert.equal(product.paperInput('1.6'), '1,6')
  assert.equal(product.isDtfProduct(' dtf '), true)
  assert.equal(product.isDtfProduct('Sublim'), false)
  assert.deepEqual(product.parsePaperWidthRow({ id: 'a', meters: 1.8 }), { id: 'a', meters: '1.8' })
  assert.equal(product.parsePaperWidthRow({ id: 'a', meters: 0 }), null)
  assert.deepEqual(product.parseProductTypeRow({ id: 'b', name: 'Jersey' }), { id: 'b', name: 'Jersey' })
  assert.equal(product.parseProductTypeRow({ id: 'b' }), null)
})
