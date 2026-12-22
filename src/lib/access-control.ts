import type { ProcessStage } from './process-metrics'

export const ACCESS_SCHEMA_VERSION = 11
/** From widest to narrowest access; an account manager sees and assigns only its own level and below. */
export const ROLES = ['owner', 'manager', 'admin', 'customer_service', 'designer', 'operator'] as const
export type Role = typeof ROLES[number]
export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner', manager: 'Manager Branch', admin: 'Admin', customer_service: 'Customer Service', designer: 'Designer', operator: 'Operator',
}

// Read legacy names during migration; new accounts always use canonical roles.
export function normalizeRole(role: unknown): Role | null {
  if (role === 'superadmin') return 'owner'
  if (role === 'staff') return 'operator'
  return ROLES.find(item => item === role) ?? null
}
export function roleLabel(role: unknown) {
  const normalized = normalizeRole(role)
  return normalized ? ROLE_LABELS[normalized] : 'Memuat profil'
}
// The three checks below mirror printex_admin(), printex_production_admin() and printex_account_admin() in supabase/schema/16_role_akun.sql.
/** Orders, photos, product settings and stock links: every role except Operator. */
export function canManageOrders(role: unknown) {
  const normalized = normalizeRole(role)
  return normalized !== null && normalized !== 'operator'
}
/** Machines and working hours. */
export function canManageProduction(role: unknown) {
  const normalized = normalizeRole(role)
  return normalized === 'owner' || normalized === 'manager' || normalized === 'admin'
}
export function canManageUsers(role: unknown) {
  const normalized = normalizeRole(role)
  return normalized === 'owner' || normalized === 'manager'
}
/** Roles an account manager may see and assign. Only an Owner handles Owner accounts. */
export function manageableRoles(role: unknown): Role[] {
  const normalized = normalizeRole(role)
  return normalized && canManageUsers(normalized) ? ROLES.slice(ROLES.indexOf(normalized)) : []
}

const OPERATOR_STAGES: readonly ProcessStage[] = ['design_done', 'printing', 'press', 'done']
export function canDragStage(role: unknown, stage: ProcessStage) {
  return stage !== 'archive' && (canManageOrders(role) || (normalizeRole(role) === 'operator' && OPERATOR_STAGES.includes(stage)))
}
// The existing production workflow additionally checks adjacency and DTF skips.
export function canMoveBetweenStages(role: unknown, from: ProcessStage, to: ProcessStage) {
  return canManageOrders(role) || (normalizeRole(role) === 'operator' && OPERATOR_STAGES.includes(from) && OPERATOR_STAGES.includes(to))
}
const OPERATOR_PAGES = ['/schedule', '/archives', '/admin', '/admin/customer-service', '/admin/profil']
const within = (path: string, base: string) => path === base || path.startsWith(base + '/')
export function canAccessPage(role: unknown, pathname: string) {
  const normalized = normalizeRole(role)
  if (!normalized) return false
  const path = pathname.replace(/\/+$/, '') || '/'
  if (normalized === 'operator') return OPERATOR_PAGES.includes(path)
  if (within(path, '/admin/akun') || within(path, '/settings/users')) return canManageUsers(normalized)
  if (within(path, '/admin/mesin') || within(path, '/admin/waktu-kerja')) return canManageProduction(normalized)
  return true
}
/** The first page after login, and where a closed page sends the user back to. */
export function homePath(role: unknown) { return normalizeRole(role) === 'operator' ? '/schedule' : '/dashboard' }
