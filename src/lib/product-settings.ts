// Pengaturan produk: jenis pesanan (Sublim, DTF, dan jenis tambahan) dan lebar kertas.
// Aturan utama ada di supabase/schema/12_pengaturan_produk.sql; modul ini hanya merapikan tampilan dan input.
import { isDtf } from './production-machines'

export type ProductType = { id: string; name: string }
/** Lebar kertas dalam meter, dalam bentuk teks titik: "1.2". */
export type PaperWidth = { id: string; meters: string }

export const PRODUCT_NAME_MAX = 40
/** DTF selalu memakai kertas 0,6 m dan tidak diatur di sini. */
export const DTF_PAPER = '0.6'

export const isDtfProduct = isDtf

/** Nama jenis setelah dirapikan (spasi ganda dihapus). Lempar error bila kosong atau terlalu panjang. */
export function cleanProductName(name: unknown) {
  const value = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : ''
  if (!value || value.length > PRODUCT_NAME_MAX) throw new Error(`Nama jenis wajib diisi, maksimal ${PRODUCT_NAME_MAX} karakter.`)
  return value
}

/** "1,2" atau "1.2" menjadi "1.2". Hanya angka meter yang dapat dipakai. */
export function parsePaperWidth(input: unknown) {
  const value = typeof input === 'string' ? input.trim().replace(',', '.') : typeof input === 'number' ? String(input) : ''
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) throw new Error('Lebar kertas tidak valid. Isi angka meter, misalnya 1,2 atau 1,6.')
  const width = Number(value)
  if (width < 0.1 || width > 10) throw new Error('Lebar kertas harus antara 0,1 dan 10 meter.')
  if (width === Number(DTF_PAPER)) throw new Error('Lebar 0,6 meter khusus DTF dan tidak dapat ditambahkan.')
  return String(width)
}

/** "1.2" menjadi "1,2 meter" untuk tampilan. */
export const paperLabel = (meters: string) => `${meters.replace('.', ',')} meter`
/** "1.2" menjadi "1,2" untuk kolom isian. */
export const paperInput = (meters: string) => meters.replace('.', ',')

export function parseProductTypeRow(row: Record<string, unknown>): ProductType | null {
  if (!row.id || typeof row.name !== 'string') return null
  return { id: String(row.id), name: row.name }
}

export function parsePaperWidthRow(row: Record<string, unknown>): PaperWidth | null {
  const meters = Number(row.meters)
  if (!row.id || !Number.isFinite(meters) || meters <= 0) return null
  return { id: String(row.id), meters: String(meters) }
}
