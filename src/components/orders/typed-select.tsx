import { useState } from 'react'
import { PRODUCT_NAME_MAX } from '@/lib/product-settings'

const TYPE_IT = '__type__'

/** A list with a last choice to type a name that is not in it yet. The form adds that name to the list when it is saved. */
export default function TypedSelect({ id, label, names, value, onChange, emptyLabel, typeLabel, labelClass, inputClass, markRequired = false }: {
  id?: string; label: string; names: readonly string[]; value: string; onChange: (name: string) => void
  emptyLabel: string; typeLabel: string; labelClass: string; inputClass: string; markRequired?: boolean
}) {
  const [typing, setTyping] = useState(false)
  return <div className="relative">
    <label className={labelClass}>{label}{markRequired && <span className="text-red-500"> *</span>}
      {typing ? <input id={id} required autoFocus maxLength={PRODUCT_NAME_MAX} value={value} placeholder="Ketik nama baru..." className={inputClass}
        // A name that is already listed takes its spelling from the list: "dtf" is DTF.
        onChange={event => onChange(names.find(name => name.toLowerCase() === event.target.value.toLowerCase()) ?? event.target.value)} />
        : <select id={id} required value={value} className={inputClass}
          onChange={event => { if (event.target.value === TYPE_IT) { setTyping(true); onChange('') } else onChange(event.target.value) }}>
          <option value="">{emptyLabel}</option>
          {names.map(name => <option key={name} value={name}>{name}</option>)}
          <option value={TYPE_IT}>{typeLabel}</option>
        </select>}
    </label>
    {typing && <>
      <button type="button" onClick={() => { setTyping(false); if (!names.includes(value)) onChange('') }} className="absolute right-0 top-0 text-xs font-semibold leading-5 text-brand-600 hover:underline">Pilih dari daftar</button>
      <p className="mt-1 text-xs text-slate-500">Nama baru ikut tersimpan ke daftar.</p>
    </>}
  </div>
}
