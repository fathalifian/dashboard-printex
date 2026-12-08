import type { Metadata } from 'next'
import { createAdminClient } from '@/lib/supabase/admin'
import { whatsappUrl } from '@/lib/customer-service'
import TrackingClient from './tracking-client'

export const metadata: Metadata = {
  title: 'Lacak Order | Printex',
  description: 'Lacak progres pesanan Anda di Printex dengan nomor order (SPK).',
}
// The customer WhatsApp number is read on the server and refreshed every 5 minutes (and right after it is saved).
export const revalidate = 300

async function customerWhatsApp() {
  try {
    const { data, error } = await createAdminClient().from('customer_service_settings').select('customer_whatsapp_number').eq('singleton', true).single()
    return error ? null : whatsappUrl(String(data.customer_whatsapp_number ?? ''))
  } catch {
    // Not configured yet (missing key or column): the page works without the contact button.
    return null
  }
}

export default async function TrackingPage() {
  return <TrackingClient contactUrl={await customerWhatsApp()} />
}
