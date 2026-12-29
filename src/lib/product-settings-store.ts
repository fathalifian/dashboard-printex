'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { parsePaperWidthRow, parseProductTypeRow, type PaperWidth, type ProductType } from '@/lib/product-settings'

type ProductState = { types: ProductType[]; widths: PaperWidth[]; fabrics: ProductType[]; loaded: boolean; available: boolean }
let state: ProductState = { types: [], widths: [], fabrics: [], loaded: false, available: false }
const listeners = new Set<() => void>()
let request: Promise<void> | undefined

async function load() {
  request ??= (async () => {
    const client = createClient()
    // Removed jenis and kertas stay in the tables for old orders but are hidden from new orders.
    const [types, widths, fabrics] = await Promise.all([
      client.from('production_types').select('id,name,created_at').is('removed_at', null).order('created_at').order('name'),
      client.from('paper_widths').select('id,meters,created_at').is('removed_at', null).order('meters'),
      client.from('fabric_types').select('id,name,created_at').is('removed_at', null).order('created_at').order('name'),
    ])
    const failed = !!(types.error || widths.error || fabrics.error)
    state = failed ? { types: [], widths: [], fabrics: [], loaded: true, available: false } : {
      types: (types.data ?? []).map(row => parseProductTypeRow(row)).filter((row): row is ProductType => !!row),
      widths: (widths.data ?? []).map(row => parsePaperWidthRow(row)).filter((row): row is PaperWidth => !!row),
      fabrics: (fabrics.data ?? []).map(row => parseProductTypeRow(row)).filter((row): row is ProductType => !!row),
      loaded: true,
      available: true,
    }
  })().finally(() => { request = undefined; listeners.forEach(listener => listener()) })
  return request
}

/** Reloads jenis dan kertas, e.g. after a change in Pusat Admin → Pengaturan produk. */
export async function reloadProductSettings() { await load(); return state }

/** Active jenis pesanan and lebar kertas, refreshed every minute and on focus. */
export function useProductSettings(enabled = true) {
  const value = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => state, () => state)
  useEffect(() => {
    if (!enabled) return
    void load()
    const refresh = () => { if (document.visibilityState === 'visible') void load() }
    const timer = window.setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [enabled])
  return value
}
