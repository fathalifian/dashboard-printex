import { homePath } from './access-control'

const LABELS: Record<string, string> = {
  '/dashboard': 'Dashboard', '/schedule': 'Board Produksi', '/schedule/desain': 'Board Desain',
  '/archives': 'Laporan Arsip', '/orders': 'Semua Order', '/reports': 'Laporan Proses',
}

/** The board an order form was opened from. */
export function boardBackHref(from: string | null) { return from === 'schedule/desain' ? '/schedule/desain' : '/schedule' }
/** The page an order was opened from; `from` is only trusted when it names a known page. */
export function orderBackHref(from: string | null, role: unknown) { return from && LABELS[`/${from}`] ? `/${from}` : homePath(role) }

/** Where the back button left of the page title leads. Pages in the sidebar menu have none. */
export function pageBack(pathname: string, from: string | null, role: unknown): { href: string; label: string } | null {
  const to = (href: string) => ({ href, label: `Kembali ke ${LABELS[href]}` })
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return { href: homePath(role), label: 'Keluar dari Pusat Admin' }
  if (pathname === '/orders') return to('/dashboard')
  if (pathname === '/orders/new') return to('/orders')
  if (pathname === '/orders/new/desain') return to(boardBackHref(from))
  const [, id, page] = /^\/orders\/([^/]+)(?:\/(edit|terbitkan|spk))?$/.exec(pathname) ?? []
  if (!id) return null
  if (page === 'spk') return { href: `/orders/${id}${from ? `?from=${encodeURIComponent(from)}` : ''}`, label: 'Kembali ke detail order' }
  return to(page ? boardBackHref(from) : orderBackHref(from, role))
}
