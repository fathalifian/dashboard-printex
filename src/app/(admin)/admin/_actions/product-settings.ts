'use server'

import { authorizeSettings } from '@/lib/settings-auth'

// Every change goes through printex_manage_product_setting, which checks the role again and keeps old orders intact.
async function manage(action: string, id: string | null, value: string | null) {
  try {
    const { client } = await authorizeSettings('shared')
    const { error } = await client.rpc('printex_manage_product_setting', { p_action: action, p_id: id, p_value: value })
    if (error) {
      // Messages raised by the database are already in Indonesian; anything else gets a generic text.
      if (error.code === 'P0001' || error.code === '42501') throw new Error(error.message)
      if (error.code === '23505') throw new Error('Nama sudah dipakai.')
      if (/function .* does not exist|Could not find the function/i.test(error.message)) throw new Error('Pengaturan produk belum tersedia. Jalankan supabase/SETUP.sql di Supabase.')
      throw new Error('Perubahan belum tersimpan. Periksa koneksi lalu coba lagi.')
    }
    return { ok: true as const, error: '' }
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : 'Perubahan belum tersimpan.' }
  }
}

export async function addProductType(name: string) { return manage('add_type', null, name) }
export async function renameProductType(id: string, name: string) { return manage('rename_type', id, name) }
export async function removeProductType(id: string) { return manage('remove_type', id, null) }
export async function addPaperWidth(width: string) { return manage('add_paper', null, width) }
export async function changePaperWidth(id: string, width: string) { return manage('change_paper', id, width) }
export async function removePaperWidth(id: string) { return manage('remove_paper', id, null) }

export async function addFabricType(name: string) { return manage('add_fabric', null, name) }
export async function renameFabricType(id: string, name: string) { return manage('rename_fabric', id, name) }
export async function removeFabricType(id: string) { return manage('remove_fabric', id, null) }
