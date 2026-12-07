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
