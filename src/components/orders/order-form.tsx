'use client'

import { useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { FileText, Save } from 'lucide-react'
import { errorMessage, issueSpk, updateDesignOrder, updateOrder, useBoardOrders, useOnlineConnection, type OrderEditInput } from '@/lib/production-board'
import { canManageOrders } from '@/lib/access-control'
import { boardBackHref } from '@/lib/page-back'
import OrderPhoto from '@/components/orders/order-photo'
import PrintMachineField from '@/components/orders/print-machine-field'
import TypedSelect from '@/components/orders/typed-select'
import { listedName } from '@/lib/typed-product-name'
import { useMachines } from '@/lib/machines-store'
import { canChangeMaterial, pickPrintMachine } from '@/lib/production-machines'
import { useProductSettings } from '@/lib/product-settings-store'
import { cn } from '@/lib/utils'
import { paperLabel } from '@/lib/product-settings'

// An empty meter field stays empty instead of showing 0.
type Draft = Omit<OrderEditInput, 'meter'> & { meter: number | string }

/**
 * Edits an order. A design order has only its customer, estimate and notes until its SPK is issued;
 * with `issue` the form asks for the production data and moves the order to Penerbitan SPK under the same SPK code.
 */
export default function OrderForm({ issue = false }: { issue?: boolean }) {
  const boardHref = boardBackHref(useSearchParams().get('from'))
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const order = useBoardOrders().find((item) => item.id === id)
  const connection = useOnlineConnection()
  const products = useProductSettings()
  const machineState = useMachines()
  const [draft, setDraft] = useState<Draft | null>(null)
  const submitting = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  if (!order) return <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Order tidak ditemukan.</div>

  // An order with production data already has its SPK; one that is still being designed cannot get it yet.
  const designOrder = !order.production_type
  if (issue && (!designOrder || order.board_stage !== 'design_done')) return <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
    <p>{designOrder ? 'SPK dapat diterbitkan setelah desain selesai dan order berada di Menunggu Pembayaran.' : `SPK ${order.spk_code} sudah diterbitkan.`}</p>
    <Link href={`/orders/${order.id}`} className="mt-3 inline-block font-semibold text-brand-600 hover:underline">Lihat order</Link>
  </div>
  const designOnly = designOrder && !issue
  // From Proses Sublim on, the machine is changed on the board, which also moves the running work time.
  const choosesMachine = !designOnly && machineState.available && ['design', 'design_done', 'spk'].includes(order.board_stage)

  const form = draft ?? {
    fileTitle: order.file_title ?? '',
    customerName: order.customer.name,
    productionType: order.production_type,
    meter: designOrder ? '' : order.meter,
    paperWidth: order.paper_width ?? null,
    fabricType: order.fabric_type ?? null,
    printMachineId: order.print_machine_id ?? null,
    orderDate: order.order_date,
    dueDate: order.due_at,
    notes: order.notes,
  }

  // Order lama tetap menampilkan jenis dan lebar yang tersimpan, meski sudah dinonaktifkan.
  const typeNames = products.types.map(t => t.name)
  const typeOptions = order.production_type && !typeNames.includes(order.production_type) ? [...typeNames, order.production_type] : typeNames
  const savedWidth = form.paperWidth && form.paperWidth !== '0.6' ? String(form.paperWidth) : null
  const widthNames = products.widths.map(w => w.meters)
  // Kain yang sudah dinonaktifkan tetap tampil untuk order lama.
  const savedFabric = order.fabric_type || null
  const fabricNames = products.fabrics.map(f => f.name)
  const fabricOptions = savedFabric && !fabricNames.includes(savedFabric) ? [...fabricNames, savedFabric] : fabricNames
  const widthOptions = savedWidth && !widthNames.includes(savedWidth) ? [...widthNames, savedWidth] : widthNames

  function setField<K extends keyof Draft>(field: K, value: Draft[K]) {
    setDraft({ ...form, [field]: value })
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting.current || connection.busy || connection.dataLoading || connection.state !== 'ready') return
    submitting.current = true
    setSaving(true); setError('')
    try {
      if (designOnly) await updateDesignOrder(id, { customerName: form.customerName.trim(), dueDate: form.dueDate, notes: form.notes })
      else {
        if (issue && !form.fileTitle?.trim()) throw new Error('Judul file wajib diisi.')
        if (!canChangeMaterial(order!.board_stage, order!.production_type, form.productionType.trim())) throw new Error('Jenis DTF dan jenis lain memakai mesin yang berbeda. Geser order kembali ke Penerbitan SPK dulu, lalu ganti jenisnya.')
        // The order may keep a name that was removed from the list; only another one is looked up or added.
        const productionType = form.productionType === order!.production_type ? form.productionType : await listedName('type', form.productionType, products.types)
        const dtf = productionType === 'DTF'
        const fabricType = dtf || !form.fabricType ? null : form.fabricType === order!.fabric_type ? form.fabricType : await listedName('fabric', form.fabricType, products.fabrics)
        await (issue ? issueSpk : updateOrder)(id, { ...form, productionType, fabricType, printMachineId: choosesMachine ? pickPrintMachine(machineState.machines, productionType, form.printMachineId) || null : undefined, meter: Number(form.meter), paperWidth: dtf ? '0.6' : form.paperWidth === '0.6' ? null : form.paperWidth })
      }
      router.replace(boardHref)
    } catch (error) { setError(errorMessage(error)) }
    finally { submitting.current = false; setSaving(false) }
  }

  const disabled = saving || connection.busy || connection.dataLoading || connection.state !== 'ready'
  const inputClass = 'mt-1.5 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500'

  return (
    <div className="space-y-5">
      <div>
        <h2 className="break-words text-2xl font-bold text-slate-900">{order.file_title || order.customer.name}</h2>
        <p className="mt-1 break-words text-sm text-slate-500">{order.file_title && <>{order.customer.name} · </>}{order.spk_code}</p>
        {issue && <p className="mt-3 max-w-2xl text-sm text-slate-600">Pembayaran sudah diterima? Lengkapi data produksi di bawah. Kode SPK tetap sama, dan order langsung pindah ke Penerbitan SPK.</p>}
      </div>

      <form onSubmit={handleSubmit} className="space-y-5" aria-busy={saving || connection.busy}>
        <fieldset disabled={disabled} className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 xl:grid-cols-3">
          <label className="text-sm font-medium text-slate-700">Kode SPK (otomatis)<input readOnly value={order.spk_code} className={cn(inputClass, 'bg-slate-50 text-slate-500')} /></label>
          {!designOnly && <label className="text-sm font-medium text-slate-700 sm:col-span-1 xl:col-span-2">Judul File<input required={issue} maxLength={200} value={form.fileTitle ?? ''} onChange={(e) => setField('fileTitle', e.target.value)} placeholder="Contoh: SUB.180926.710.NAMA CUSTOMER flag.cdr" className={inputClass} /></label>}
          <label className="text-sm font-medium text-slate-700">Nama Customer<input required value={form.customerName} onChange={(e) => setField('customerName', e.target.value)} className={inputClass} /></label>
          {!designOnly && <>
          <TypedSelect label="Jenis Produksi" names={typeOptions} value={form.productionType} onChange={name => setField('productionType', name)} emptyLabel="Pilih jenis..." typeLabel="+ Ketik jenis lain..." labelClass="block text-sm font-medium text-slate-700" inputClass={inputClass} />
          <label className="text-sm font-medium text-slate-700">Jumlah Meter<input required min="0" step="0.01" type="number" value={form.meter} onChange={(e) => setField('meter', e.target.value)} className={inputClass} /></label>
          {form.productionType !== 'DTF' && <TypedSelect label="Jenis Kain" names={fabricOptions} value={form.fabricType ?? ''} onChange={name => setField('fabricType', name)} emptyLabel="Pilih jenis kain..." typeLabel="+ Ketik kain lain..." labelClass="block text-sm font-medium text-slate-700" inputClass={inputClass} />}
          {form.productionType === 'DTF' && <label className="text-sm font-medium text-slate-700">Kertas<input readOnly value="DTF 0,6 m" className={inputClass} /></label>}
          {(!!form.productionType && form.productionType !== 'DTF') && <label className="text-sm font-medium text-slate-700">Lebar Kertas<select required value={form.paperWidth === '0.6' ? '' : form.paperWidth ?? ''} onChange={e=>setField('paperWidth',e.target.value)} className={inputClass}><option value="">Pilih lebar kertas...</option>{widthOptions.map((width) => <option key={width} value={width}>{paperLabel(width)}</option>)}</select></label>}
          {choosesMachine && <PrintMachineField machines={machineState.machines} productionType={form.productionType} value={form.printMachineId} onChange={machine => setField('printMachineId', machine)} labelClass="text-sm font-medium text-slate-700" inputClass={inputClass} />}
          <label className="text-sm font-medium text-slate-700">Tanggal Order<input required type="date" value={form.orderDate} onChange={(e) => setField('orderDate', e.target.value)} className={inputClass} /></label>
          </>}
          <label className="text-sm font-medium text-slate-700">{designOnly ? 'Estimasi Selesai' : 'Tenggat'}<input required type="date" value={form.dueDate} onChange={(e) => setField('dueDate', e.target.value)} className={inputClass} /></label>
          <label className="col-span-full text-sm font-medium text-slate-700">Catatan<textarea rows={4} value={form.notes} onChange={(e) => setField('notes', e.target.value)} className={inputClass} /></label>
        </div>
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">{designOnly ? 'Foto Desain' : 'Foto Order'}</h3>
          <OrderPhoto orderId={order.id} spkCode={order.spk_code} path={order.photo_path ?? null} editable={canManageOrders(connection.profile?.role) && order.board_stage !== 'archive'} />
          <p className="mt-3 text-xs text-slate-500">Perubahan foto langsung disimpan. Gunakan {issue ? 'Terbitkan SPK' : 'Simpan Perubahan'} untuk menyimpan data order.</p>
        </section>
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-3"><Link href={boardHref} className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">Batal</Link><button type="submit" disabled={disabled} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{issue ? <FileText className="h-4 w-4" /> : <Save className="h-4 w-4" />}{saving ? 'Menyimpan...' : issue ? 'Terbitkan SPK' : 'Simpan Perubahan'}</button></div>
      </form>
    </div>
  )
}
