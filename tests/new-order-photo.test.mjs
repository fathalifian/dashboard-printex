import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

// Exercise form submissions across rerenders with network outcomes under our control.
const MACHINES = [['f1', 'fedar', 'Fedar 1'], ['f2', 'fedar', 'Fedar 2'], ['d1', 'dtf', 'DTF 1'], ['p1', 'press', 'Press 1']].map(([id, kind, name]) => ({ id, kind, name }))
function pageHarness({ failPhoto = false, fileTitle = 'SUB.180926.710.cdr', machines = MACHINES } = {}) {
  const values = [], calls = { added: [], created: [], uploaded: [], routes: [] }
  let cursor = 0
  const react = {
    useState(initial) {
      const index = cursor++
      if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial
      return [values[index], value => { values[index] = typeof value === 'function' ? value(values[index]) : value }]
    },
    useRef(initial) {
      const index = cursor++
      return values[index] ??= { current: initial }
    },
  }
  const jsx = (type, props) => ({ type, props })
  const compile = (file, require) => { const exports = {}; new Function('exports', 'require', ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, require); return exports }
  const machineLib = compile('src/lib/production-machines.ts')
  const field = compile('src/components/orders/print-machine-field.tsx', name => name === 'react/jsx-runtime' ? { jsx, jsxs: jsx } : machineLib)
  const settings = { types: [], fabrics: [] }
  const add = kind => async name => { calls.added.push([kind, name]); settings[kind].push({ id: name, name }); return { ok: true, error: '' } }
  const names = compile('src/lib/typed-product-name.ts', name => name.includes('_actions') ? { addProductType: add('types'), addFabricType: add('fabrics') } : { reloadProductSettings: async () => settings })
  const dependencies = {
    '@/components/orders/typed-select': { default: 'TypedSelect' }, '@/lib/typed-product-name': names,
    react,
    '@/lib/production-machines': machineLib, '@/lib/machines-store': { useMachines: () => ({ machines, loaded: true, available: true }) }, '@/components/orders/print-machine-field': field,
    '@/components/orders/order-photo-input': { OrderPhotoInput: 'PhotoInput' },
    '@/lib/order-photo': { compressOrderPhoto: async file => ({ ...file, type: 'image/webp' }) },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'next/link': { default: 'Link' }, 'lucide-react': {},
    'next/navigation': { useRouter: () => ({ replace: route => calls.routes.push(route) }) },
    '@/lib/process-metrics': { jakartaDate: () => '2026-09-25' },
    '@/lib/product-settings-store': { useProductSettings: () => ({ loaded: true, available: true,
      types: ['Sublim', 'DTF', 'Umbul-umbul', 'Batik', 'Jersey'].map((name, index) => ({ id: 't' + index, name })),
      widths: ['1.2', '1.6', '1.8'].map((meters, index) => ({ id: 'w' + index, meters })),
      fabrics: ['Nike Deluxe', 'Adidas Deluxe'].map((name, index) => ({ id: 'f' + index, name })) }) },
    '@/lib/product-settings': { paperLabel: meters => meters.replace('.', ',') + ' meter' },
    '@/lib/production-board': {
      addOrder: async (input, id) => { calls.created.push({ input, id }) },
      saveOrderPhoto: async (id, file) => {
        calls.uploaded.push({ id, file })
        if (failPhoto) { failPhoto = false; throw new Error('Upload gagal') }
      },
      errorMessage: error => error.message,
    },
  }
  const source = ts.transpileModule(readFileSync('src/app/(dashboard)/orders/new/page.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  new Function('exports', 'require', source)(exports, name => dependencies[name])
  const render = () => { cursor = 0; return exports.default() }
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return null
    if (predicate(node)) return node
    if (typeof node.type === 'function') return find(node.type(node.props), predicate)
    for (const child of [node.props?.children].flat(Infinity)) {
      const match = find(child, predicate)
      if (match) return match
    }
    return null
  }
  const submit = () => find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  find(render(), node => node.props?.name === 'fileTitle').props.onChange({target:{name:'fileTitle',value:fileTitle}})
  return { calls, render, find, submit }
}

test('new order asks for the file title instead of an SPK code and rejects a blank title',async()=>{
 const page=pageHarness({fileTitle:'  SUB.009.cdr  '})
 assert.equal(page.find(page.render(),node=>node.props?.name==='fileTitle').props.required,true)
 assert.equal(page.find(page.render(),node=>node.props?.name==='spkCode'),null)
 await page.submit()
 assert.equal(page.calls.created[0].input.fileTitle,'SUB.009.cdr')
 assert.ok(!('spkCode' in page.calls.created[0].input))
 const empty=pageHarness({fileTitle:'   '})
 await empty.submit()
 assert.equal(empty.calls.created.length,0)
 assert.equal(empty.calls.routes.length,0)
 assert.match(empty.find(empty.render(),node=>node.props?.role==='alert').props.children,/Judul file wajib diisi/)
})

test('order without optional photo saves normally without a storage request', async () => {
  const page = pageHarness()
  await page.submit()
  assert.equal(page.calls.created.length, 1)
  assert.equal(page.calls.uploaded.length, 0)
  assert.deepEqual(page.calls.routes, ['/schedule'])
})

test('rapid double submission does not duplicate creation or upload', async () => {
  const page = pageHarness()
  await Promise.all([page.submit(), page.submit()])
  assert.equal(page.calls.created.length, 1)
  assert.equal(page.calls.uploaded.length, 0)
})


test('optional photo uploads after creation and is compressed', async () => {
  const page = pageHarness()
  page.find(page.render(), node => node.type === 'PhotoInput').props.onChange({name:'order.png',type:'image/png'})
  await page.submit()
  assert.equal(page.calls.created.length, 1)
  assert.equal(page.calls.uploaded.length, 1)
  assert.equal(page.calls.uploaded[0].id, page.calls.created[0].id)
  assert.equal(page.calls.uploaded[0].file.type, 'image/webp')
  assert.deepEqual(page.calls.routes, ['/schedule'])
})

test('photo retry does not create a second order after upload failure', async () => {
  const page = pageHarness({failPhoto:true})
  page.find(page.render(), node => node.type === 'PhotoInput').props.onChange({name:'order.png',type:'image/png'})
  await page.submit()
  assert.equal(page.calls.routes.length, 0)
  assert.match(page.find(page.render(), node => node.props?.role === 'alert').props.children, /Order sudah tersimpan/)
  await page.submit()
  assert.equal(page.calls.created.length, 1)
  assert.equal(page.calls.uploaded.length, 2)
  assert.deepEqual(page.calls.routes, ['/schedule'])
})

test('Sublim form offers three paper widths and submits the selected width; DTF automatically sends 0.6',async()=>{
 const page=pageHarness()
 const production=()=>page.find(page.render(),node=>node.props?.id==='productionType')
 production().props.onChange('Sublim')
 const paper=page.find(page.render(),node=>node.props?.name==='paperWidth')
 assert.ok(paper.props.required)
 paper.props.onChange({target:{name:'paperWidth',value:'1.6'}})
 await page.submit()
 assert.equal(page.calls.created[0].input.paperWidth,'1.6')
 const dtf=pageHarness()
 dtf.find(dtf.render(),node=>node.props?.id==='productionType').props.onChange('DTF')
 assert.equal(dtf.find(dtf.render(),node=>node.props?.name==='paperWidth'),null)
 await dtf.submit()
 assert.equal(dtf.calls.created[0].input.paperWidth,'0.6')
})

test('every non-DTF production type has the paper selector and persists its value',async()=>{
 for(const type of ['Sublim','Umbul-umbul','Batik','Jersey']) {
  const page=pageHarness()
  page.find(page.render(),node=>node.props?.id==='productionType').props.onChange(type)
  const selector=page.find(page.render(),node=>node.props?.name==='paperWidth')
  assert.ok(selector.props.required)
  selector.props.onChange({target:{name:'paperWidth',value:'1.8'}})
  await page.submit()
  assert.equal(page.calls.created[0].input.paperWidth,'1.8')
 }
})

test('the SPK records its print machine: a choice between the Fedars, DTF by itself',async()=>{
 const machine=page=>page.find(page.render(),node=>node.type==='label'&&[node.props.children].flat()[0]==='Mesin Print')
 const type=(page,value)=>page.find(page.render(),node=>node.props?.id==='productionType').props.onChange(value)
 const select=page=>page.find(page.render(),node=>node.props?.name==='printMachine')
 const sublim=pageHarness()
 assert.equal(machine(sublim),null,'Nothing to choose before the production type')
 type(sublim,'Batik')
 assert.deepEqual([select(sublim).props.required,select(sublim).props.value],[true,''],'No Fedar is chosen for the user')
 assert.deepEqual(select(sublim).props.children.flat().map(option=>option.props.value),['','f1','f2'])
 select(sublim).props.onChange({target:{value:'f2'}})
 await sublim.submit()
 assert.equal(sublim.calls.created[0].input.printMachineId,'f2')
 const dtf=pageHarness()
 type(dtf,'Batik'); select(dtf).props.onChange({target:{value:'f1'}}); type(dtf,'DTF')
 assert.equal(select(dtf),null)
 assert.ok(dtf.find(machine(dtf),node=>node.type==='input'&&node.props.readOnly&&node.props.value==='DTF 1'))
 await dtf.submit()
 assert.equal(dtf.calls.created[0].input.printMachineId,'d1','A Fedar chosen before switching to DTF is dropped')
 const none=pageHarness({machines:[]})
 type(none,'Batik'); assert.equal(machine(none),null); await none.submit()
 assert.equal(none.calls.created[0].input.printMachineId,null,'Without machines the order can still be saved')
})

test('DTF asks for no fabric and saves none, even when one was chosen before', async () => {
  const page = pageHarness(), field = id => page.find(page.render(), node => node.props?.id === id)
  const set = (id, value) => field(id).props.onChange(value)
  set('productionType', 'Batik'); set('fabricType', 'Nike Deluxe')
  assert.equal(field('fabricType').props.markRequired, true)
  set('productionType', 'DTF')
  assert.equal(field('fabricType'), null)
  await page.submit()
  assert.equal(page.calls.created[0].input.fabricType, null)
})

test('a typed type and fabric are added to the list once; known names keep their spelling', async () => {
  const typed = pageHarness(), set = (page, id, value) => page.find(page.render(), node => node.props?.id === id).props.onChange(value)
  set(typed, 'productionType', ' Spanduk  kain '); set(typed, 'fabricType', 'Satin')
  await typed.submit()
  assert.deepEqual(typed.calls.added, [['types', 'Spanduk kain'], ['fabrics', 'Satin']])
  assert.equal(typed.calls.created[0].input.productionType, 'Spanduk kain')
  assert.equal(typed.calls.created[0].input.fabricType, 'Satin')
  const known = pageHarness()
  set(known, 'productionType', 'batik '); set(known, 'fabricType', 'NIKE deluxe')
  await known.submit()
  assert.deepEqual(known.calls.added, [])
  assert.equal(known.calls.created[0].input.productionType, 'Batik')
  assert.equal(known.calls.created[0].input.fabricType, 'Nike Deluxe')
  const dtf = pageHarness()
  set(dtf, 'productionType', 'dtf '); set(dtf, 'fabricType', 'Satin')
  await dtf.submit()
  assert.deepEqual([dtf.calls.added, dtf.calls.created[0].input.productionType, dtf.calls.created[0].input.fabricType, dtf.calls.created[0].input.paperWidth, dtf.calls.created[0].input.printMachineId], [[], 'DTF', null, '0.6', 'd1'])
})
