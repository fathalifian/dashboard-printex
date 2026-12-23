import { Suspense } from 'react'
import OrderForm from '@/components/orders/order-form'

export default function EditOrderPage() {
  return <Suspense fallback={<p className="text-sm text-slate-500">Memuat order...</p>}><OrderForm /></Suspense>
}
