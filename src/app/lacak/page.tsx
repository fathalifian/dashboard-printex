import type { Metadata } from 'next'
import TrackingClient from './tracking-client'

export const metadata: Metadata = {
  title: 'Lacak Order | Printex',
  description: 'Lacak progres pesanan Anda di Printex dengan nomor order (SPK).',
}

export default function TrackingPage() {
  return <TrackingClient />
}
