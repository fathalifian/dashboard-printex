import { jakartaDate, uniqueProcessEvents, type ProcessEvent, type ProcessStage } from './process-metrics'

type WorkOrder = { id: string; production_type: string; meter: number }
export type WorkDone = { count: number; meter: number }

/**
 * Work finished per team between two Jakarta dates. An order counts once per stage, on the day it was
 * finished first, so sending it back and finishing it again adds nothing. Deleted orders do not count.
 */
export function teamPerformance(orders: WorkOrder[], history: ProcessEvent[], start: string, end: string) {
  const byId = new Map(orders.map(order => [order.id, order]))
  const events = uniqueProcessEvents(history.filter(event => Number.isFinite(Date.parse(event.occurredAt)))).filter(event => {
    const day = jakartaDate(event.occurredAt)
    return day >= start && day <= end
  })
  function done(stage: ProcessStage, kind: ProcessEvent['kind'], dtf?: boolean): WorkDone {
    const total = { count: 0, meter: 0 }
    for (const event of events) {
      const order = event.stage === stage && event.kind === kind && byId.get(event.orderId)
      if (!order || dtf !== undefined && dtf !== (order.production_type.trim().toUpperCase() === 'DTF')) continue
      total.count++
      total.meter += order.meter > 0 ? order.meter : 0
    }
    return total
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
