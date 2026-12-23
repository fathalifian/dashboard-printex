import { jakartaDate, uniqueProcessEvents, type ProcessEvent, type ProcessStage } from './process-metrics'
import { shiftDate } from './pending-orders'

type WorkOrder = { id: string; production_type: string; meter: number }
type Period = { start: string; end: string }

/**
 * Work finished per team between two Jakarta dates. An order counts once per stage, on the day it was
 * finished first, so sending it back and finishing it again adds nothing. Deleted orders do not count.
 */
export function createTeamPerformance(orders: WorkOrder[], history: ProcessEvent[]) {
  const byId = new Map(orders.map(order => [order.id, order]))
  const events = uniqueProcessEvents(history.filter(event => Number.isFinite(Date.parse(event.occurredAt)))).flatMap(event => {
    const order = byId.get(event.orderId)
    return order ? [{ stage: event.stage, kind: event.kind, day: jakartaDate(event.occurredAt), meter: order.meter > 0 ? order.meter : 0, dtf: order.production_type.trim().toUpperCase() === 'DTF' }] : []
  })
  return ({ start, end }: Period) => {
    const inPeriod = events.filter(event => event.day >= start && event.day <= end)
    function done(stage: ProcessStage, kind: ProcessEvent['kind'], dtf?: boolean) {
      const found = inPeriod.filter(event => event.stage === stage && event.kind === kind && (dtf === undefined || dtf === event.dtf))
      return { count: found.length, meter: found.reduce((sum, event) => sum + event.meter, 0) }
    }
    return {
      designer: done('design', 'completed'),
      // Issued after payment, or entered directly for a customer who already has a design: both arrive in Penerbitan SPK.
      customerService: done('spk', 'entered'),
      sublim: done('printing', 'completed', false),
      dtf: done('printing', 'completed', true),
      press: done('press', 'completed'),
    }
  }
}

/** The bars of the chart: a single day is shown with the six days before it, a long period per week. */
export function performanceBars(start: string, end: string): { unit: 'recent' | 'day' | 'week'; bars: Period[] } {
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1
  if (!(days > 1)) return { unit: 'recent', bars: Array.from({ length: 7 }, (_, index) => { const day = shiftDate(end, index - 6); return { start: day, end: day } }) }
  const size = days > 31 ? 7 : 1
  return { unit: size === 7 ? 'week' : 'day', bars: Array.from({ length: Math.ceil(days / size) }, (_, index) => {
    const first = shiftDate(start, index * size), last = shiftDate(first, size - 1)
    return { start: first, end: last > end ? end : last }
  }) }
}
