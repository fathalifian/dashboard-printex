// Pengaturan produk: jenis pesanan (Sublim, DTF, dan jenis tambahan) dan lebar kertas.
// Aturan utama ada di supabase/schema/12_pengaturan_produk.sql; modul ini hanya merapikan tampilan.
import { isDtf } from './production-machines'

export type ProductType = { id: string; name: string }
/** Lebar kertas dalam meter, dalam bentuk teks titik: "1.2". */
export type PaperWidth = { id: string; meters: string }

export const PRODUCT_NAME_MAX = 40

export const isDtfProduct = isDtf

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
