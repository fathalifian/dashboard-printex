// Pengingat tenggat di header: order aktif yang terlambat, atau bertenggat hari ini/besok (tanggal Jakarta).
type AlertOrder = { id: string; due_at: string; order_state: string; board_stage: string }
export type DueAlert<T extends AlertOrder = AlertOrder> = { order: T; level: 'overdue' | 'today' | 'tomorrow'; days: number }

const DAY = 86_400_000
const dayNumber = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / DAY

/** Still being worked on: every stage before Order Selesai. Used by the bell and by the dashboard's headline numbers. */
export function isInProcess(order: AlertOrder) { return order.order_state === 'active' && order.board_stage !== 'done' && order.board_stage !== 'archive' }

/** `today` is YYYY-MM-DD in Asia/Jakarta. Most urgent first: longest overdue, then today, then tomorrow. */
export function dueAlerts<T extends AlertOrder>(orders: readonly T[], today: string): DueAlert<T>[] {
  const now = dayNumber(today)
  const alerts: DueAlert<T>[] = []
  for (const order of orders) {
    if (!order.due_at || !isInProcess(order)) continue
    const due = dayNumber(order.due_at)
    if (!Number.isFinite(due)) continue
    const days = now - due
    if (days > 0) alerts.push({ order, level: 'overdue', days })
    else if (days === 0) alerts.push({ order, level: 'today', days: 0 })
    else if (days === -1) alerts.push({ order, level: 'tomorrow', days: -1 })
  }
  return alerts.sort((a, b) => b.days - a.days)
}
