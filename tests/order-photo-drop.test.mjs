import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function compile(file, dependencies = {}) {
  const exports = {}
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', source)(exports, name => dependencies[name])
  return exports
}
const photo = compile('src/lib/order-photo.ts')
const drop = compile('src/lib/order-photo-drop.ts', { './order-photo': photo })
const access = compile('src/lib/access-control.ts')
const machineLib = compile('src/lib/production-machines.ts')
const image = { type: 'image/jpeg', size: 1024, name: 'photo.jpg' }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function harness({ role = 'manager', stage = 'done', busy = false, fail = false, machines = null, productionType = 'DTF', boardMachine = '', orders = null, designBoard = false } = {}) {
  const state = [], uploads = [], moves = [], assignments = []
  let cursor = 0
  const jsx = (type, props) => ({ type, props })
  const react = {
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial; return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value }] },
    useRef(value) { return state[cursor++] ??= { current: value } },
    useEffect() {}, useMemo(fn) { return fn() },
  }
  const Page = compile('src/components/production/production-board.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'Link' }, 'lucide-react': {},
    '@/components/production/production-timers': { WorkTimer: 'WorkTimer' },
    '@/components/orders/order-photo': { default: 'OrderPhoto' },
    '@/components/production/stock-shortcuts': { default: 'StockShortcuts' },
    // Print runs (migration 0014) are not part of these drop and machine tests.
    '@/lib/production-records': { useRecentRuns: () => ({ loaded: true, runs: [], available: false }) },
    '@/lib/order-photo-drop': drop, '@/lib/access-control': access, '@/lib/production-machines': machineLib,
    '@/lib/machines-store': { useBoardMachine: () => [boardMachine, id => { boardMachine = id }], useMachines: () => machines ? { machines, loaded: true, available: true } : { machines: [], loaded: true, available: false } },
    '@/lib/utils': { formatDueDate: () => 'Hari ini', isOverdue: () => false, cn: (...values) => values.filter(Boolean).join(' ') },
    '@/lib/production-board': {
      useProductionOrders: () => orders ?? [{ id: 'order1', spk_code: 'SPK-1', customer: { name: 'Customer' }, production_type: productionType, meter: 3, customer_type: 'regular', board_stage: stage }],
      useOnlineConnection: () => ({ profile: { role }, state: 'ready', busy }),
      setPrintMachine: async (id, machineId, move) => { assignments.push({ id, machineId, move }); return true },
      saveOrderPhoto: async (id, file) => { uploads.push({ id, file }); if (fail) throw new Error('Gagal menyimpan foto') },
      canMoveOrder: () => true,
      moveOrderToStage: async (id, stage) => { moves.push({ id, stage }); return true },
      errorMessage: error => error.message,
    },
  }).default
  const render = () => {
    cursor = 0
    let node = Page({ designBoard })
    // The route wraps the board; render its functional root before dispatching events.
    while (typeof node?.type === 'function') node = node.type(node.props)
    return node
  }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return null
    if (predicate(node)) return node
    for (const child of [node.props?.children].flat(Infinity)) { const result = find(child, predicate); if (result) return result }
    return null
  }
  const card = () => find(render(), node => node.type === 'article')
  const notice = () => find(render(), node => node.props?.role === 'status')?.props.children
  return { render, find, card, notice, uploads, moves, assignments }
}
function event(files = [image], types = ['Files']) {
  return { dataTransfer: { files, types, getData: () => 'order1' }, prevented: false, stopped: false,
    preventDefault() { this.prevented = true }, stopPropagation() { this.stopped = true } }
}

test('file hover works in protected mode; normal card drags are not file uploads', () => {
  assert.equal(drop.isFileDrop({ types: ['Files'] }), true)
  assert.equal(drop.isFileDrop({ types: ['text/plain'] }), false)
  const board = harness(), files = event([])
  board.card().props.onDragOver(files)
  assert.equal(files.dataTransfer.dropEffect, 'copy')
  assert.equal(files.stopped, true)
  assert.match(board.card().props.className, /ring-offset-2/)
  const move = event([], ['text/plain'])
  board.card().props.onDragOver(move)
  board.card().props.onDrop(move)
  assert.equal(move.stopped, false)
  assert.equal(board.uploads.length, 0)
})

test('dropping one image attaches it to the target order without a stage move', async () => {
  const board = harness(), file = event()
  board.card().props.onDrop(file); await tick()
  assert.equal(file.prevented, true); assert.equal(file.stopped, true)
  assert.deepEqual(board.uploads, [{ id: 'order1', file: image }])
  assert.equal(board.moves.length, 0)
  assert.match(board.notice(), /Foto SPK-1 tersimpan/)
})

test('drop validation rejects multiple files, non-images, archived cards, operators and busy state', async () => {
  for (const [options, files] of [[{}, [image, image]], [{}, [{ type: 'application/pdf', size: 100 }]], [{ role: 'operator' }, [image]], [{ stage: 'archive' }, [image]], [{ busy: true }, [image]]]) {
    const board = harness(options), file = event(files)
    board.card().props.onDrop(file); await tick()
    assert.equal(file.prevented, true); assert.equal(file.stopped, true)
    assert.equal(board.uploads.length, 0); assert.equal(board.moves.length, 0)
    assert.ok(board.notice())
  }
})

test('background file drops prevent navigation, while internal card moves still reach the stage handler', async () => {
  const board = harness(), background = event()
  board.render().props.onDrop(background)
  assert.equal(background.prevented, true); assert.equal(board.uploads.length, 0)
  const printing = board.find(board.render(), node => node.props?.['data-board-stage'] === 'printing')
  const target = board.find(printing, node => node.type === 'div' && node.props?.onDrop)
  target.props.onDrop(event([], ['text/plain'])); await tick()
  assert.deepEqual(board.moves, [{ id: 'order1', stage: 'printing' }])
})

test('upload failure is visible and another drop can retry', async () => {
  const board = harness({ fail: true })
  board.card().props.onDrop(event()); await tick()
  assert.equal(board.notice(), 'Gagal menyimpan foto')
  board.card().props.onDrop(event()); await tick()
  assert.equal(board.uploads.length, 2)
})

const productionMachines = [
  { id: 'f1', kind: 'fedar', name: 'Fedar 1' }, { id: 'f2', kind: 'fedar', name: 'Fedar 2' },
  { id: 'd1', kind: 'dtf', name: 'DTF 1' }, { id: 'p1', kind: 'press', name: 'Press 1' },
]
async function dropOnPrinting(board) {
  const printing = board.find(board.render(), node => node.props?.['data-board-stage'] === 'printing')
  board.find(printing, node => node.type === 'div' && node.props?.onDrop).props.onDrop(event([], ['text/plain'])); await tick()
}

test('entering Proses Sublim records the machine: DTF goes straight to its only DTF machine', async () => {
  const board = harness({ machines: productionMachines, productionType: 'DTF', stage: 'design_done' })
  await dropOnPrinting(board)
  assert.deepEqual(board.assignments, [{ id: 'order1', machineId: 'd1', move: true }])
  assert.equal(board.moves.length, 0, 'The plain move is replaced by the atomic move-with-machine')
  assert.match(board.notice(), /DTF 1/)
})

test('non-DTF material must choose between Fedar machines only', async () => {
  const board = harness({ machines: productionMachines, productionType: 'Jersey', stage: 'design_done' })
  await dropOnPrinting(board)
  assert.equal(board.assignments.length, 0, 'Nothing is saved before a machine is chosen')
  const dialog = () => board.find(board.render(), node => node.props?.['aria-labelledby'] === 'print-machine-title')
  const radios = () => { const found = []; (function walk(node) { if (!node || typeof node !== 'object') return; if (node.type === 'input' && node.props.type === 'radio') found.push(node); [node.props?.children].flat(Infinity).forEach(walk) })(dialog()); return found }
  assert.deepEqual(radios().map(radio => radio.props.value), ['f1', 'f2'])
  radios()[1].props.onChange()
  await board.find(dialog(), node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.deepEqual(board.assignments, [{ id: 'order1', machineId: 'f2', move: true }])
  assert.equal(dialog(), null)
})

test('without an eligible machine the board explains how to add one', async () => {
  const board = harness({ machines: productionMachines.filter(machine => machine.kind !== 'dtf'), productionType: 'DTF', stage: 'design_done' })
  await dropOnPrinting(board)
  assert.equal(board.assignments.length + board.moves.length, 0)
  assert.match(board.notice(), /Belum ada mesin DTF/)
})

test('the board locks stages for Operator and hides Tambah Order', () => {
  const locked = (role, stage) => {
    const board = harness({ role, stage }), tree = board.render()
    return { card: board.card().props.draggable, column: !!board.find(tree, node => /terkunci untuk role Anda/.test(node.props?.title ?? '') && node.type === 'span'),
      add: !!board.find(tree, node => node.props?.href === '/orders/new') }
  }
  assert.deepEqual(locked('operator', 'incoming'), { card: false, column: true, add: false })
  assert.equal(locked('operator', 'printing').card, true)
  for (const role of ['manager', 'customer_service', 'designer']) assert.deepEqual(locked(role, 'incoming'), { card: true, column: false, add: true })
})

test('the design board shows three design stages with photos; dropping on Selesai moves the order to Menunggu Pembayaran', async () => {
  const row = (id, board_stage, photo_path = null) => ({ id, spk_code: id, customer: { name: 'C' }, production_type: 'Jersey', meter: 1, customer_type: 'regular', board_stage, photo_path })
  const orders = [row('order1', 'design', 'x/a.webp'), row('b', 'incoming'), row('c', 'design_done'), row('d', 'printing', 'x/d.webp'), row('e', 'done')]
  const board = harness({ role: 'designer', designBoard: true, orders, machines: productionMachines, boardMachine: 'f2' })
  const all = predicate => { const found = []; board.find(board.render(), node => { if (predicate(node)) found.push(node); return false }); return found }
  const columns = all(node => node.props?.['data-board-stage'])
  assert.deepEqual(columns.map(node => node.props['data-board-stage']), ['incoming', 'design', 'design_done'])
  assert.deepEqual(columns.map(node => board.find(node, child => child.type === 'h3').props.children), ['Menunggu Desain', 'Proses Desain', 'Selesai'])
  assert.equal(all(node => node.type === 'article').length, 3, 'Orders in Sublim and later leave the design board')
  assert.deepEqual(all(node => node.type === 'OrderPhoto').map(node => node.props.path), ['x/a.webp'])
  assert.equal(all(node => node.type === 'option' && node.props.children === 'Semua mesin').length, 0)
  board.find(columns[2], node => node.type === 'div' && node.props?.onDrop).props.onDrop(event([], ['text/plain'])); await tick()
  assert.deepEqual(board.moves, [{ id: 'order1', stage: 'design_done' }])
  assert.match(board.notice(), /Selesai \(Menunggu Pembayaran\)/)
  const links = (role, design) => { const main = harness({ role, orders, designBoard: design }), found = []; main.find(main.render(), node => { if (/^\/schedule/.test(node.props?.href ?? '')) found.push(node.props.href); return false }); return found }
  assert.deepEqual(links('designer', true), ['/schedule'])
  assert.deepEqual(links('designer', false), ['/schedule/desain'], 'The main board stays the first view, with a button to the design board')
  assert.deepEqual(links('manager', false), [])
  const main = harness({ role: 'designer', orders }), stages = []
  main.find(main.render(), node => { if (node.props?.['data-board-stage']) stages.push(node); return node.type === 'OrderPhoto' && assert.fail('No photos on the main board') })
  assert.equal(stages.length, 6)
})

test('Operator opens an order from its card but gets no edit, delete or archive action', () => {
  const actions = role => {
    const board = harness({ role, stage: 'done' }), labels = []
    board.find(board.card(), node => { if (/board-edit-button/.test(node.props?.className ?? '')) labels.push(node.props.title); return false })
    return labels
  }
  assert.deepEqual(actions('operator'), ['Lihat detail order'])
  assert.deepEqual(actions('customer_service'), ['Lihat detail order', 'Edit order', 'Hapus order', 'Masukkan ke arsip'])
})

test('the machine dropdown lists one machine for every role: its orders and the ones still waiting for a machine', () => {
  const row = (id, board_stage, production_type, print_machine_id = null) => ({ id, spk_code: id, customer: { name: 'C' }, production_type, meter: 1, customer_type: 'regular', board_stage, print_machine_id })
  const orders = [row('own', 'press', 'Sublim', 'f2'), row('other', 'printing', 'Sublim', 'f1'), row('waiting', 'design_done', 'Jersey'), row('waiting-dtf', 'design_done', 'DTF'), row('unknown', 'done', 'Sublim'), row('unassigned', 'printing', 'Jersey')]
  for (const role of ['operator', 'manager', 'customer_service', 'designer']) {
    const board = harness({ role, orders, machines: productionMachines })
    const shown = () => { const ids = []; board.find(board.render(), node => { if (node.type === 'article') ids.push(node.key ?? board.find(node, child => /board-spk/.test(child.props?.className ?? '')).props.children); return false }); return ids.sort() }
    const select = () => board.find(board.render(), node => node.type === 'select' && board.find(node, child => child.type === 'option' && child.props.children === 'Semua mesin'))
    assert.equal(shown().length, 6)
    assert.deepEqual(select().props.children.flat().map(option => option.props.children), ['Semua mesin', 'Fedar 1', 'Fedar 2', 'DTF 1'])
    select().props.onChange({ target: { value: 'f2' } })
    assert.deepEqual(shown(), ['own', 'unassigned', 'waiting'])
    select().props.onChange({ target: { value: 'removed' } })
    assert.equal(shown().length, 6, 'A removed machine shows every order')
  }
  const none = harness({ orders })
  assert.equal(none.find(none.render(), node => node.type === 'option' && node.props.children === 'Semua mesin'), null)
})

test('board times keep the two largest units on one line', () => {
  const { formatDurationShort } = compile('src/lib/process-timing.ts', { './process-metrics': {} })
  const s = 1000, m = 60 * s, h = 60 * m
  for (const [ms, text] of [[0, '0 dtk'], [4 * s, '4 dtk'], [2 * m + 33 * s, '2 mnt 33 dtk'], [3 * h + 47 * m + 55 * s, '3 jam 47 mnt'], [28 * h + 49 * m, '1 hari 4 jam'], [24 * h + 5 * s, '1 hari']]) assert.equal(formatDurationShort(ms), text)
})
