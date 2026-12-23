import { Suspense } from 'react'
import OrderForm from '@/components/orders/order-form'

/** Penerbitan SPK: the production data of a design that has been paid. */
export default function IssueSpkPage() {
  return <Suspense fallback={<p className="text-sm text-slate-500">Memuat order...</p>}><OrderForm issue /></Suspense>
}
