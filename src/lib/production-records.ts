'use client'

// Production records: Mulai runs for Design, Sublim and Press (a run ends when the order leaves the stage).
// Writes go through SECURITY DEFINER RPCs.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { parseEfficiencyInputs, type EfficiencyInputs } from '@/lib/production-metrics'
import type { WorkRun, WorkStage } from '@/lib/process-timing'

const OUTDATED = 'Tombol Mulai di Proses Desain memerlukan database terbaru. Jalankan supabase/schema/15_waktu_tunggu_pengerjaan.sql di Supabase SQL Editor.'
const MISSING = 'Fitur ini memerlukan database terbaru. Jalankan supabase/SETUP.sql di Supabase.'
async function call<T>(name: string, args: Record<string, unknown>) {
  const { data, error } = await createClient().rpc(name, args)
  if (error) throw new Error(/function .* does not exist|Could not find the function/i.test(error.message) ? MISSING
    : /Mulai cetak hanya untuk|print_runs_stage_check/.test(error.message) ? OUTDATED
    : /failed to fetch|networkerror|load failed/i.test(error.message) ? 'Tidak dapat terhubung ke server. Periksa jaringan dan coba lagi.'
    : error.message.replace('SPK SPK-', 'SPK-'))
  return data as T
}

/** Mulai. The card shows the running work as soon as it is saved. */
export async function startRun(orderId: string, stage: WorkStage) {
  try { await call('printex_start_run', { p_order: orderId }) } catch (error) {
    // Someone else started it, or the button was pressed twice: show that work instead of an error.
    if (!(error instanceof Error) || !/sedang berjalan|sudah dimulai/.test(error.message)) throw error
    await reloadRecentRuns()
    return
  }
  if (!recentRuns.runs.some(run => run.orderId === orderId && run.stage === stage && !run.endedAt)) {
    recentRuns = { ...recentRuns, runs: [{ orderId, stage, startedAt: new Date().toISOString(), endedAt: null }, ...recentRuns.runs] }
    listeners.forEach(listener => listener())
  }
  void reloadRecentRuns()
}

// Runs of the last weeks plus every open run, shared by every card on the board (one request, not one per card).
// Closed runs are needed too: an order that was started stays "started" until it leaves the stage.
const RECENT_DAYS = 45
const toRun = (row: Record<string, unknown>): WorkRun => ({ orderId: String(row.order_id), stage: String(row.stage), startedAt: String(row.started_at), endedAt: row.ended_at ? String(row.ended_at) : null })
let recentRuns: { loaded: boolean; runs: WorkRun[]; available: boolean } = { loaded: false, runs: [], available: false }
const listeners = new Set<() => void>()
// Answers can arrive out of order: only the newest request may replace the list, and none that left before a save.
let sent = 0, oldest = 0
async function loadRecentRuns() {
  const ticket = ++sent
  const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString()
  const { data, error } = await createClient().from('print_runs').select('order_id,stage,started_at,ended_at').or(`ended_at.is.null,started_at.gte.${since}`).order('ended_at', { ascending: false, nullsFirst: true }) // Running work first: the server caps the number of rows.
  if (ticket < oldest) return
  oldest = ticket
  // A failed refresh keeps the last known runs, so started orders do not look unstarted.
  if (!error || !recentRuns.available) {
    const next = { loaded: true, available: !error, runs: (data ?? []).map(toRun) }
    // Most refreshes bring nothing new: then the board is not redrawn.
    if (JSON.stringify(next) === JSON.stringify(recentRuns)) return
    recentRuns = next
  }
  listeners.forEach(listener => listener())
}
/** After a save: earlier requests may still carry the old list, so their answers are ignored. */
export function reloadRecentRuns() {
  oldest = sent + 1
  return loadRecentRuns()
}
/** An order changed, here or on another computer: its work time may have started or stopped with it. */
export function refreshRecentRuns() { if (recentRuns.loaded) void reloadRecentRuns() }
export function useRecentRuns(enabled: boolean) {
  const value = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => recentRuns, () => recentRuns)
  useEffect(() => {
    if (!enabled) return
    void loadRecentRuns()
    const refresh = () => { if (document.visibilityState === 'visible') void loadRecentRuns() }
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [enabled])
  return enabled ? value : EMPTY_RUNS
}
const EMPTY_RUNS = { loaded: false, runs: [] as WorkRun[], available: false }

/** Every run of one order (order detail page). */
export async function loadOrderRuns(orderId: string): Promise<WorkRun[]> {
  const { data, error } = await createClient().from('print_runs').select('order_id,stage,started_at,ended_at').eq('order_id', orderId).order('started_at')
  if (error) throw error
  return (data ?? []).map(toRun)
}

/** Period totals for the dashboard (machine runs, man-hours); refreshed every minute. */
export function useEfficiencyInputs(start: string, end: string, enabled: boolean) {
  const key = enabled && start && end && start <= end ? `${start}|${end}` : ''
  const [state, setState] = useState<{ key: string; inputs: EfficiencyInputs | null; available: boolean }>({ key: '', inputs: null, available: false })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!key) return
    let cancelled = false
    const refresh = () => void createClient().rpc('printex_efficiency_inputs', { p_start: start, p_end: end }).then(({ data, error }) => {
      if (!cancelled) setState({ key, inputs: error ? null : parseEfficiencyInputs(data), available: !error })
    })
    refresh()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh() }, 60000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [key, start, end, revision])
  const current = state.key === key ? state : { key, inputs: null, available: false }
  return { ...current, loaded: state.key === key, reload: () => setRevision(value => value + 1) }
}

