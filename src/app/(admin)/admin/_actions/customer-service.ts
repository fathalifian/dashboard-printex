'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { canManageOrders, normalizeRole } from '@/lib/access-control'
import { normalizeWhatsAppNumber } from '@/lib/customer-service'

// Every active role may read these numbers; Operator cannot change them.
async function authorize(write = false) {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) throw new Error('Silakan login kembali.')
  const { data: profile, error: profileError } = await client.from('profiles').select('role,is_active').eq('id', user.id).single()
  if (profileError || !profile?.is_active || !normalizeRole(profile.role)) throw new Error('Akun tidak memiliki akses.')
  if (write && !canManageOrders(profile.role)) throw new Error('Role Anda hanya dapat melihat nomor WhatsApp CS.')
  return client
}

export async function getCustomerService() {
  try {
    const client = await authorize()
    const { data, error } = await client.from('customer_service_settings').select('whatsapp_number').eq('singleton', true).single()
    if (error) throw new Error('Pengaturan Customer Service belum tersedia. Hubungi pengelola website.')
    return { number: data.whatsapp_number as string, error: '' }
  } catch (error) {
    return { number: '', error: error instanceof Error ? error.message : 'Nomor Customer Service belum dapat dimuat.' }
  }
}

export async function saveCustomerService(input: string) {
  try {
    const client = await authorize(true)
    if (typeof input !== 'string') throw new Error('Nomor WhatsApp tidak valid.')
    const number = normalizeWhatsAppNumber(input)
    const { data, error } = await client.from('customer_service_settings').update({ whatsapp_number: number }).eq('singleton', true).select('whatsapp_number').single()
    if (error) throw new Error('Nomor belum tersimpan. Periksa koneksi dan ketersediaan pengaturan Customer Service.')
    return { number: data.whatsapp_number as string, error: '' }
  } catch (error) {
    return { number: '', error: error instanceof Error ? error.message : 'Nomor Customer Service belum dapat disimpan.' }
  }
}

// Nomor WhatsApp untuk pelanggan di halaman /lacak (kolom dari supabase/schema/14_riwayat_dan_lacak.sql).
const CONTACT_MISSING = 'Nomor untuk pelanggan belum tersedia. Jalankan supabase/schema/14_riwayat_dan_lacak.sql di Supabase.'
export async function getCustomerContact() {
  try {
    const client = await authorize()
    const { data, error } = await client.from('customer_service_settings').select('customer_whatsapp_number').eq('singleton', true).single()
    if (error) throw new Error(CONTACT_MISSING)
    return { number: String(data.customer_whatsapp_number ?? ''), error: '' }
  } catch (error) {
    return { number: '', error: error instanceof Error ? error.message : CONTACT_MISSING }
  }
}

export async function saveCustomerContact(input: string) {
  try {
    const client = await authorize(true)
    if (typeof input !== 'string') throw new Error('Nomor WhatsApp tidak valid.')
    const number = normalizeWhatsAppNumber(input)
    const { data, error } = await client.from('customer_service_settings').update({ customer_whatsapp_number: number }).eq('singleton', true).select('customer_whatsapp_number').single()
    if (error) throw new Error('Nomor belum tersimpan. Periksa koneksi lalu coba lagi.')
    revalidatePath('/lacak')
    return { number: String(data.customer_whatsapp_number ?? ''), error: '' }
  } catch (error) {
    return { number: '', error: error instanceof Error ? error.message : 'Nomor belum dapat disimpan.' }
  }
}
