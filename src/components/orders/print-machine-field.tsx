import { pickPrintMachine, printMachinesFor, type Machine } from '@/lib/production-machines'

/** The print machine of an SPK: DTF fills itself in, other materials choose a Fedar. Hidden until a production type is chosen. */
export default function PrintMachineField({ machines, productionType, value, onChange, labelClass, inputClass, markRequired = false }: {
  machines: readonly Machine[]; productionType: string; value: string | null | undefined; onChange: (id: string) => void; labelClass: string; inputClass: string; markRequired?: boolean
}) {
  const candidates = productionType ? printMachinesFor(machines, productionType) : []
  if (!candidates.length) return null
  return <label className={labelClass}>Mesin Print{markRequired && candidates.length > 1 && <span className="text-red-500"> *</span>}
    {candidates.length === 1 ? <input readOnly value={candidates[0].name} className={`${inputClass} bg-slate-50`} />
      : <select required name="printMachine" value={pickPrintMachine(machines, productionType, value)} onChange={event => onChange(event.target.value)} className={inputClass}>
        <option value="">Pilih mesin print...</option>
        {candidates.map(machine => <option key={machine.id} value={machine.id}>{machine.name}</option>)}
      </select>}
  </label>
}
