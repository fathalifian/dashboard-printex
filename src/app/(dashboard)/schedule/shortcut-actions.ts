'use server'

import { authorizeSettings } from '@/lib/settings-auth'
import { validateStockShortcut, type StockShortcut } from '@/lib/stock-shortcuts'

export async function saveStockShortcut(input: StockShortcut) {
  try {
    const { client } = await authorizeSettings('shared')
    const shortcut = validateStockShortcut(input)
    const { data, error } = await client.from('stock_shortcuts')
      .update({ label: shortcut.label, url: shortcut.url, version: shortcut.version + 1 })
      .eq('id', shortcut.id).eq('version', shortcut.version)
      .select('id,label,url,version').maybeSingle()
    if (error) throw new Error('Shortcut belum tersimpan. Periksa koneksi dan ketersediaan pengaturan shortcut.')
    if (!data) {
      const current = await client.from('stock_shortcuts').select('id,label,url,version').eq('id', shortcut.id).maybeSingle()
      if (current.error || !current.data) throw new Error('Shortcut belum tersedia. Muat ulang dan coba lagi.')
      const latest = validateStockShortcut(current.data as StockShortcut)
      // A retry after a lost response can safely acknowledge the same saved values.
      if (latest.label === shortcut.label && latest.url === shortcut.url) return { shortcut: latest, error: '' }
      return { shortcut: null, latest, error: 'Shortcut telah diubah. Muat data terbaru sebelum mengedit kembali.' }
    }
    return { shortcut: validateStockShortcut(data as StockShortcut), error: '' }
  } catch (error) {
    return { shortcut: null, error: error instanceof Error ? error.message : 'Shortcut belum tersimpan.' }
  }
}
