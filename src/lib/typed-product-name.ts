import { addFabricType, addProductType } from '@/app/(admin)/admin/_actions/product-settings'
import type { ProductType } from '@/lib/product-settings'
import { reloadProductSettings } from '@/lib/product-settings-store'

/** The name to store on an order. One that is not in the list yet is added first, because the database accepts listed names only. */
export async function listedName(kind: 'type' | 'fabric', typed: string, known: readonly ProductType[]) {
  const name = typed.trim().replace(/\s+/g, ' ')
  const same = (item: ProductType) => item.name.toLowerCase() === name.toLowerCase()
  const listed = known.find(same)
  if (listed || !name) return listed?.name ?? name
  const result = await (kind === 'type' ? addProductType : addFabricType)(name)
  // Someone else may have added it a moment ago.
  if (!result.ok && !/sudah (ada|dipakai)/.test(result.error)) throw new Error(result.error)
  const settings = await reloadProductSettings()
  return (kind === 'type' ? settings.types : settings.fabrics).find(same)?.name ?? name
}
