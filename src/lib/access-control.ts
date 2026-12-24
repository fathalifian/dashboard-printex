import type { ProcessStage } from './process-metrics'

export const ACCESS_SCHEMA_VERSION = 12
/** From widest to narrowest access. */
export const ROLES = ['manager', 'customer_service', 'designer', 'operator'] as const
export type Role = typeof ROLES[number]
export const ROLE_LABELS: Record<Role, string> = {
  manager: 'Manager Branch', customer_service: 'Customer Service', designer: 'Designer', operator: 'Operator',
}

// Removed roles map to their replacement, as in supabase/schema/17_hapus_owner_admin.sql, so nobody is locked out before it runs.
export function normalizeRole(role: unknown): Role | null {
  if (role === 'owner' || role === 'superadmin') return 'manager'
  if (role === 'admin') return 'customer_service'
  if (role === 'staff') return 'operator'
  return ROLES.find(item => item === role) ?? null
}
export function roleLabel(role: unknown) {
  const normalized = normalizeRole(role)
  return normalized ? ROLE_LABELS[normalized] : 'Memuat profil'
}
// The three checks below mirror printex_admin(), printex_production_admin() and printex_account_admin() in supabase/schema/17_hapus_owner_admin.sql.
/** Orders, photos, product settings and stock links: every role except Operator. */
export function canManageOrders(role: unknown) {
  const normalized = normalizeRole(role)
  return normalized !== null && normalized !== 'operator'
}
/** Machines and working hours. */
export function canManageProduction(role: unknown) { return normalizeRole(role) === 'manager' }
export function canManageUsers(role: unknown) { return normalizeRole(role) === 'manager' }

// Designs and payment belong to the office; Operator starts at Penerbitan SPK.
const OPERATOR_STAGES: readonly ProcessStage[] = ['spk', 'printing', 'press', 'done']
export function canDragStage(role: unknown, stage: ProcessStage) {
  return stage !== 'archive' && (canManageOrders(role) || (normalizeRole(role) === 'operator' && OPERATOR_STAGES.includes(stage)))
}
// The existing production workflow additionally checks adjacency and DTF skips.
export function canMoveBetweenStages(role: unknown, from: ProcessStage, to: ProcessStage) {
  return canManageOrders(role) || (normalizeRole(role) === 'operator' && OPERATOR_STAGES.includes(from) && OPERATOR_STAGES.includes(to))
}
const OPERATOR_PAGES = ['/schedule', '/archives', '/admin', '/admin/customer-service', '/admin/profil']
// Operator reads an order and its SPK but never opens the new, edit or issue form.
const OPERATOR_ORDER = /^\/orders\/(?!new(?:\/|$))[^/]+(?:\/spk)?$/
const within = (path: string, base: string) => path === base || path.startsWith(base + '/')
export function canAccessPage(role: unknown, pathname: string) {
  const normalized = normalizeRole(role)
  if (!normalized) return false
  const path = pathname.replace(/\/+$/, '') || '/'
  if (normalized === 'operator') return OPERATOR_PAGES.includes(path) || OPERATOR_ORDER.test(path)
  if (within(path, '/admin/akun') || within(path, '/settings/users')) return canManageUsers(normalized)
  if (within(path, '/admin/mesin') || within(path, '/admin/waktu-kerja')) return canManageProduction(normalized)
  return true
}
/** Operator's board leaves out the design and payment columns, so the production columns are wider. */
export function seesStage(role: unknown, stage: ProcessStage) { return normalizeRole(role) !== 'operator' || OPERATOR_STAGES.includes(stage) }
/** Designer has the design board (/schedule/desain) in the sidebar, below the main board. */
export function usesDesignBoard(role: unknown) { return normalizeRole(role) === 'designer' }
/** The first page after login, and where a closed page sends the user back to. */
export function homePath(role: unknown) { return normalizeRole(role) === 'operator' ? '/schedule' : '/dashboard' }
