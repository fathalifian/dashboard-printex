export type MachineKind = 'fedar' | 'dtf' | 'press'
export type Machine = { id: string; kind: MachineKind; name: string }

export const MACHINE_KINDS: readonly MachineKind[] = ['fedar', 'dtf', 'press']
export const MACHINE_KIND_LABEL: Record<MachineKind, string> = { fedar: 'Fedar (Sublim)', dtf: 'DTF', press: 'Press' }
// Print stations that must keep at least one machine so orders can enter Proses Sublim.
export const REQUIRED_PRINT_KINDS: readonly MachineKind[] = ['fedar', 'dtf']

export const isDtf = (productionType: string) => productionType.trim().toUpperCase() === 'DTF'
// DTF material prints only on DTF machines; every other material prints on Fedar.
export const printMachineKind = (productionType: string): MachineKind => isDtf(productionType) ? 'dtf' : 'fedar'

export function printMachinesFor(machines: readonly Machine[], productionType: string) {
  const kind = printMachineKind(productionType)
  return machines.filter(machine => machine.kind === kind)
}

/** The machine for a new SPK: the chosen one, or the only one there is (one DTF machine needs no choice). Empty while a choice is needed. */
export function pickPrintMachine(machines: readonly Machine[], productionType: string, chosen?: string | null) {
  const candidates = productionType ? printMachinesFor(machines, productionType) : []
  return candidates.find(machine => machine.id === chosen)?.id ?? (candidates.length === 1 ? candidates[0].id : '')
}

/** From Proses Sublim on the order sits on a machine of its material, so DTF and other types cannot be swapped there. */
export function canChangeMaterial(stage: string, from: string, to: string) {
  return !from || isDtf(from) === isDtf(to) || ['design', 'design_done', 'spk'].includes(stage)
}

/** Print machines keep a list of their own on the board; orders do not record a press machine. */
export const printMachines = (machines: readonly Machine[]) => machines.filter(machine => machine.kind !== 'press')

const BEFORE_MACHINE: readonly string[] = ['design', 'design_done', 'spk', 'printing']
/** A machine's list: its own orders, plus orders still waiting for a machine that it can print. */
export function inMachineList(machine: Machine, order: { printMachineId?: string | null; productionType: string; stage: string }) {
  if (order.printMachineId) return order.printMachineId === machine.id
  // A design order has no production type until its SPK is issued, so no machine can claim it yet.
  return !!order.productionType && BEFORE_MACHINE.includes(order.stage) && printMachineKind(order.productionType) === machine.kind
}

export function validateMachineName(name: unknown, existing: readonly Machine[] = [], ignoreId?: string) {
  if (typeof name !== 'string') throw new Error('Nama mesin wajib diisi.')
  const value = name.trim().replace(/\s+/g, ' ')
  if (!value || value.length > 40) throw new Error('Nama mesin wajib diisi, maksimal 40 karakter.')
  if (existing.some(machine => machine.id !== ignoreId && machine.name.toLowerCase() === value.toLowerCase())) throw new Error(`Nama "${value}" sudah dipakai mesin lain.`)
  return value
}

export function canRemoveMachine(machines: readonly Machine[], machine: Machine) {
  return !REQUIRED_PRINT_KINDS.includes(machine.kind) || machines.filter(item => item.kind === machine.kind).length > 1
}

export function nextMachineName(machines: readonly Machine[], kind: MachineKind) {
  const base = kind === 'fedar' ? 'Fedar' : kind === 'dtf' ? 'DTF' : 'Press'
  for (let index = 1; ; index++) {
    const name = `${base} ${index}`
    if (!machines.some(machine => machine.name.toLowerCase() === name.toLowerCase())) return name
  }
}

export function parseMachineRow(row: Record<string, unknown>): Machine | null {
  const kind = String(row.kind) as MachineKind
  if (!MACHINE_KINDS.includes(kind) || !row.id || typeof row.name !== 'string') return null
  return { id: String(row.id), kind, name: row.name }
}
