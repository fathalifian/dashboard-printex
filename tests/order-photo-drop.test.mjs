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
const metrics = compile('src/lib/process-metrics.ts')
const image = { type: 'image/jpeg', size: 1024, name: 'photo.jpg' }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function harness({ role = 'manager', stage = 'done', busy = false, fail = false, machines = null, productionType = 'DTF', boardMachine = '', orders = null, designBoard = false, runs = null } = {}) {
  const state = [], uploads = [], moves = [], statuses = [], assignments = [], pages = []
  let cursor = 0
  const jsx = (type, props) => ({ type, props })
  const react = {
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial; return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value }] },
    useRef(value) { return state[cursor++] ??= { current: value } },
    useEffect() {}, useLayoutEffect(fn) { fn() }, useMemo(fn) { return fn() }, memo: component => component,
  }
  const Page = compile('src/components/production/production-board.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'Link' }, 'next/navigation': { useRouter: () => ({ push: path => pages.push(path) }) }, '@/components/ui/intent-link': { default: 'Link' }, 'lucide-react': {},
    '@/components/production/production-timers': { WorkTimer: 'WorkTimer' },
    '@/components/orders/card-photo': { default: 'CardPhoto' },
    '@/components/production/stock-shortcuts': { default: 'StockShortcuts' },
    // Print runs (migration 0014) are not part of these drop and machine tests.
    '@/lib/production-records': { useRecentRuns: () => ({ loaded: true, runs: runs ?? [], available: !!runs }), reloadRecentRuns: async () => {} },
    '@/lib/process-metrics': metrics,
    '@/lib/order-photo-drop': drop, '@/lib/access-control': access, '@/lib/production-machines': machineLib,
    '@/lib/machines-store': { useBoardMachine: () => [boardMachine, id => { boardMachine = id }], useMachines: () => machines ? { machines, loaded: true, available: true } : { machines: [], loaded: true, available: false } },
    '@/lib/utils': { formatDueDate: () => 'Hari ini', isOverdue: () => false, cn: (...values) => values.filter(Boolean).join(' ') },
    '@/lib/production-board': {
      useProductionOrders: () => orders ?? [{ id: 'order1', spk_code: 'SPK-1', customer: { name: 'Customer' }, production_type: productionType, meter: 3, board_stage: stage }],
      useOnlineConnection: () => ({ profile: { role }, state: 'ready', busy }),
      setPrintMachine: async (id, machineId, move) => { assignments.push({ id, machineId, move }); return true },
      saveOrderPhoto: async (id, file) => { uploads.push({ id, file }); if (fail) throw new Error('Gagal menyimpan foto') },
      canMoveOrder: () => true, stageAfter: stage => ({ design: 'design_done', printing: 'press', press: 'done' })[stage], BOARD_STAGE_META: { design_done: { name: 'Menunggu Pembayaran' }, press: { name: 'Proses Press' }, done: { name: 'Order Selesai' } },
      moveOrderToStage: async (id, stage, designStatus) => { moves.push({ id, stage, ...(designStatus && { designStatus }) }); return true },
      setDesignStatus: async (id, status) => { statuses.push([id, status]) },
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
    // Cards are components of their own.
    if (typeof node.type === 'function') return find(node.type(node.props), predicate)
    for (const child of [node.props?.children].flat(Infinity)) { const result = find(child, predicate); if (result) return result }
    return null
  }
  const card = () => find(render(), node => node.type === 'article')
  const notice = () => find(render(), node => node.props?.role === 'status')?.props.children
  return { render, find, card, notice, uploads, moves, statuses, assignments, pages }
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
  assert.equal(board.notice(), undefined, 'A saved move clears the earlier message')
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
  const board = harness({ machines: productionMachines, productionType: 'DTF', stage: 'spk' })
  await dropOnPrinting(board)
  assert.deepEqual(board.assignments, [{ id: 'order1', machineId: 'd1', move: true }])
  assert.equal(board.moves.length, 0, 'The plain move is replaced by the atomic move-with-machine')
  assert.equal(board.notice(), undefined, 'A saved move shows no message above the board')
})

test('non-DTF material must choose between Fedar machines only', async () => {
  const board = harness({ machines: productionMachines, productionType: 'Jersey', stage: 'spk' })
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

test('a machine chosen with the SPK is on the card and needs no question at Proses Sublim', async () => {
  const order = print_machine_id => [{ id: 'order1', spk_code: 'SPK-1', customer: { name: 'C' }, production_type: 'Batik', meter: 1, board_stage: 'spk', print_machine_id }]
  const board = harness({ role: 'operator', machines: productionMachines, orders: order('f2') })
  assert.ok(board.find(board.card(), node => node.type === 'span' && [node.props.children].flat().includes('Fedar 2')))
  await dropOnPrinting(board)
  assert.deepEqual(board.assignments, [{ id: 'order1', machineId: 'f2', move: true }])
  const removed = harness({ machines: productionMachines, orders: order('gone') })
  await dropOnPrinting(removed)
  assert.equal(removed.assignments.length, 0, 'A machine removed in the meantime is asked again')
  assert.ok(removed.find(removed.render(), node => node.props?.['aria-labelledby'] === 'print-machine-title'))
})

test('without an eligible machine the board explains how to add one', async () => {
  const board = harness({ machines: productionMachines.filter(machine => machine.kind !== 'dtf'), productionType: 'DTF', stage: 'spk' })
  await dropOnPrinting(board)
  assert.equal(board.assignments.length + board.moves.length, 0)
  assert.match(board.notice(), /Belum ada mesin DTF/)
})

test('Operator sees only the production columns and no Tambah Order', () => {
  const look = (role, stage) => {
    const board = harness({ role, stage }), tree = board.render(), columns = []
    board.find(tree, node => { if (node.props?.['data-board-stage']) columns.push(node.props['data-board-stage']); return false })
    return { columns, card: board.card()?.props.draggable, add: !!board.find(tree, node => node.props?.href === '/orders/new') }
  }
  const production = ['spk', 'printing', 'press', 'done']
  for (const stage of ['design', 'design_done']) assert.deepEqual(look('operator', stage), { columns: production, card: undefined, add: false })
  for (const stage of production) assert.deepEqual(look('operator', stage), { columns: production, card: true, add: false })
  for (const role of ['manager', 'customer_service', 'designer']) assert.deepEqual(look(role, 'design'), { columns: ['design', 'design_done', ...production], card: true, add: true })
})

test('the design board has one column per design status; Selesai is Menunggu Pembayaran on the main board', async () => {
  const row = (id, board_stage, design_status = 'incoming', extra = {}) => ({ id, spk_code: id, customer: { name: 'C' }, production_type: '', meter: 0, board_stage, design_status, ...extra })
  const orders = [row('order1', 'design', 'process', { photo_path: 'x/a.webp' }), row('a', 'design'), row('r', 'design', 'review'), row('v', 'design', 'revision'), row('c', 'design_done', 'review'), row('s', 'spk', 'process', { production_type: 'DTF', photo_path: 'x/d.webp' }), row('e', 'done', 'process', { production_type: 'DTF' })]
  const board = harness({ role: 'designer', designBoard: true, runs: [], orders, machines: productionMachines, boardMachine: 'f2' })
  const all = predicate => { const found = []; board.find(board.render(), node => { if (predicate(node)) found.push(node); return false }); return found }
  const columns = all(node => node.props?.['data-board-stage'])
  assert.deepEqual(columns.map(node => node.props['data-board-stage']), ['incoming', 'process', 'review', 'revision', 'design_done'])
  assert.deepEqual(columns.map(node => board.find(node, child => child.type === 'h3').props.children), ['Order Masuk', 'Proses Desain', 'Review Customer', 'Revisi', 'Selesai'])
  const cards = node => { const found = []; board.find(node, child => { if (child.type === 'article') found.push(board.find(child, item => /board-spk/.test(item.props?.className ?? '')).props.children); return false }); return found }
  assert.deepEqual(columns.map(cards), [['a'], ['order1'], ['r'], ['v'], ['c']], 'Penerbitan SPK and later are not on the design board')
  assert.deepEqual(all(node => node.type === 'CardPhoto').map(node => node.props.path), ['x/a.webp'])
  assert.equal(all(node => /board-card-tag/.test(node.props?.className ?? '')).length, 0, 'A design has no production type yet')
  assert.deepEqual(all(node => /^\/orders\/new/.test(node.props?.href ?? '')).map(node => node.props.href), ['/orders/new/desain?from=schedule/desain'])
  const dropOn = async (index, id) => { board.find(columns[index], node => node.type === 'div' && node.props?.onDrop).props.onDrop({ ...event([], ['text/plain']), dataTransfer: { types: ['text/plain'], files: [], getData: () => id } }); await tick() }
  await dropOn(1, 'a'); await dropOn(2, 'order1')
  await dropOn(1, 'order1')
  assert.deepEqual([board.statuses, board.moves], [[['a', 'process'], ['order1', 'review']], []], 'Dropping a card on its own column does nothing')
  await dropOn(4, 'r')
  await dropOn(3, 'c')
  assert.deepEqual(board.moves, [{ id: 'r', stage: 'design_done' }, { id: 'c', stage: 'design', designStatus: 'revision' }])
  assert.equal(all(node => /^\/schedule/.test(node.props?.href ?? '')).length, 0, 'The sidebar switches between the boards')
  const stock = design => { const main = harness({ role: 'designer', orders, designBoard: design }); return Boolean(main.find(main.render(), node => node.type === 'StockShortcuts')) }
  assert.deepEqual([stock(true), stock(false)], [false, true], 'Stock belongs to production, not to the design board')
})

test('the main board runs from Proses Desain to Order Selesai and asks for the SPK data after payment', async () => {
  const row = (id, board_stage, production_type, design_status = 'review') => ({ id, spk_code: id, customer: { name: 'C' }, production_type, meter: 1, board_stage, design_status })
  const orders = [row('d', 'design', ''), row('paid', 'design_done', ''), row('old', 'design_done', 'DTF')]
  const main = role => {
    const board = harness({ role, orders })
    const all = predicate => { const found = []; board.find(board.render(), node => { if (predicate(node)) found.push(node); return false }); return found }
    const drop = async (stage, id) => { board.find(all(node => node.props?.['data-board-stage'] === stage)[0], node => node.type === 'div' && node.props?.onDrop).props.onDrop({ ...event([], ['text/plain']), dataTransfer: { types: ['text/plain'], files: [], getData: () => id } }); await tick() }
    return { board, all, drop }
  }
  const { board, all, drop } = main('customer_service')
  assert.deepEqual(all(node => node.props?.['data-board-stage']).map(node => node.props['data-board-stage']), ['design', 'design_done', 'spk', 'printing', 'press', 'done'])
  assert.deepEqual(all(node => node.props?.['data-design-status']).map(node => node.props.children), ['Review Customer'])
  assert.equal(all(node => node.type === 'CardPhoto').length, 0, 'No photos on the main board')
  assert.deepEqual(all(node => /^\/orders\/new/.test(node.props?.href ?? '')).map(node => node.props.href), ['/orders/new/desain', '/orders/new'])
  assert.deepEqual(all(node => /terbitkan$/.test(node.props?.href ?? '')).map(node => node.props.href), ['/orders/paid/terbitkan'])
  await drop('spk', 'paid')
  assert.deepEqual([board.pages, board.moves], [['/orders/paid/terbitkan'], []], 'The form saves the data and moves the order in one step')
  await drop('spk', 'old')
  assert.deepEqual(board.moves, [{ id: 'old', stage: 'spk' }], 'Complete data is not asked again')
  const operator = main('operator')
  assert.equal(operator.all(node => /terbitkan$|^\/orders\/new/.test(node.props?.href ?? '')).length, 0)
  await operator.drop('spk', 'paid')
  assert.deepEqual([operator.board.pages, operator.board.moves], [[], []])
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
  const row = (id, board_stage, production_type, print_machine_id = null) => ({ id, spk_code: id, customer: { name: 'C' }, production_type, meter: 1, board_stage, print_machine_id })
  const orders = [row('own', 'press', 'Sublim', 'f2'), row('other', 'printing', 'Sublim', 'f1'), row('waiting', 'spk', 'Jersey'), row('waiting-dtf', 'spk', 'DTF'), row('design', 'design', ''), row('unknown', 'done', 'Sublim'), row('unassigned', 'printing', 'Jersey')]
  for (const role of ['operator', 'manager', 'customer_service', 'designer']) {
    const board = harness({ role, orders, machines: productionMachines })
    const shown = () => { const ids = []; board.find(board.render(), node => { if (node.type === 'article') ids.push(node.key ?? board.find(node, child => /board-spk/.test(child.props?.className ?? '')).props.children); return false }); return ids.sort() }
    const select = () => board.find(board.render(), node => node.type === 'select' && board.find(node, child => child.type === 'option' && child.props.children === 'Semua mesin'))
    const all = role === 'operator' ? 6 : 7 // Operator has no design column.
    assert.equal(shown().length, all)
    assert.deepEqual(select().props.children.flat().map(option => option.props.children), ['Semua mesin', 'Fedar 1', 'Fedar 2', 'DTF 1'])
    select().props.onChange({ target: { value: 'f2' } })
    assert.deepEqual(shown(), ['own', 'unassigned', 'waiting'])
    select().props.onChange({ target: { value: 'removed' } })
    assert.equal(shown().length, all, 'A removed machine shows every order')
  }
  const none = harness({ orders })
  assert.equal(none.find(none.render(), node => node.type === 'option' && node.props.children === 'Semua mesin'), null)
})

test('board times keep the two largest units on one line', () => {
  const { formatDurationShort } = compile('src/lib/process-timing.ts', { './process-metrics': {} })
  const s = 1000, m = 60 * s, h = 60 * m
  for (const [ms, text] of [[0, '0 dtk'], [4 * s, '4 dtk'], [2 * m + 33 * s, '2 mnt 33 dtk'], [3 * h + 47 * m + 55 * s, '3 jam 47 mnt'], [28 * h + 49 * m, '1 hari 4 jam'], [24 * h + 5 * s, '1 hari']]) assert.equal(formatDurationShort(ms), text)
})
