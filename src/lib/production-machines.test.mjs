import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const exports = {}
new Function('exports', ts.transpileModule(readFileSync(new URL('production-machines.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports)
const { canChangeMaterial, pickPrintMachine } = exports

test('DTF and other types can be swapped only before Proses Sublim', () => {
  for (const stage of ['design_done', 'spk']) assert.equal(canChangeMaterial(stage, 'Batik', 'DTF'), true)
  for (const stage of ['printing', 'press', 'done']) {
    assert.equal(canChangeMaterial(stage, 'Batik', 'DTF'), false)
    assert.equal(canChangeMaterial(stage, 'DTF', 'Sublim'), false)
    assert.equal(canChangeMaterial(stage, 'Batik', 'Jersey'), true, 'Both print on Fedar')
  }
})

test('the machine of an SPK: chosen, the only one, or still open', () => {
  const machines = [{ id: 'f1', kind: 'fedar', name: 'Fedar 1' }, { id: 'f2', kind: 'fedar', name: 'Fedar 2' }, { id: 'd1', kind: 'dtf', name: 'DTF 1' }]
  assert.equal(pickPrintMachine(machines, 'Batik', 'f2'), 'f2')
  assert.equal(pickPrintMachine(machines, 'Batik', 'd1'), '')
  assert.equal(pickPrintMachine(machines, 'Batik', 'removed'), '')
  assert.equal(pickPrintMachine(machines, 'DTF', 'f1'), 'd1')
  assert.equal(pickPrintMachine(machines, ''), '')
})
