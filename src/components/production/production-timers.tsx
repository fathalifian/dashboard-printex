'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Check, Play } from 'lucide-react'
import { BOARD_STAGE_META, refreshOnlineData, useAllOrders, useProcessHistory, useOnlineConnection } from '@/lib/production-board'
import { jakartaDate, type DesignStatus, type ProcessEvent, type ProcessStage } from '@/lib/process-metrics'
import { formatDuration, formatDurationShort, orderTiming, workVisits, WORK_STAGES, type WorkRun, type WorkStage } from '@/lib/process-timing'
import { loadOrderRuns, startRun } from '@/lib/production-records'
import { cn } from '@/lib/utils'
import StoredTimingReport from './stored-timing-report'

let now=0
const listeners=new Set<()=>void>()
let timer:ReturnType<typeof setInterval>|undefined
function subscribe(listener:()=>void) {
  listeners.add(listener)
  if(!timer){now=Date.now();timer=setInterval(()=>{if(document.visibilityState !== 'visible')return;now=Date.now();listeners.forEach(fn=>fn())},1000)}
  return ()=>{listeners.delete(listener);if(!listeners.size){clearInterval(timer);timer=undefined}}
}
const idleSubscribe = () => () => {}
function useClock(active = true){return useSyncExternalStore(active ? subscribe : idleSubscribe,()=>active ? now : 0,()=>0)}

// Online snapshots replace their arrays. Share an index across cards instead of
// scanning every order's complete history separately on each render.
const historyIndexes = new WeakMap<ProcessEvent[], Map<string, ProcessEvent[]>>()
const emptyEvents: ProcessEvent[] = []
let previousIndex = new Map<string, ProcessEvent[]>()
function historyIndex(history: ProcessEvent[]) {
  let index = historyIndexes.get(history)
  if (!index) {
    index = new Map()
    for (const event of history) {
      const events = index.get(event.orderId)
      if (events) events.push(event)
      else index.set(event.orderId, [event])
    }
    for (const [id, events] of index) {
      const previous = previousIndex.get(id)
      if (previous?.length === events.length && events.every((event, i) => event === previous[i])) index.set(id, previous)
    }
    previousIndex = index
    historyIndexes.set(history, index)
  }
  return index
}

// Buttons inside draggable cards must not start a drag.
const noDrag = { draggable: false, onPointerDown: (event: React.PointerEvent) => event.stopPropagation() }

/**
 * Board card timer for Proses Desain, Proses Sublim and Proses Press.
 * Waktu tunggu runs from entering the stage until Mulai; Waktu pengerjaan runs from Mulai
 * until the card is moved to another stage. Selesai replaces Mulai once work has started and makes that move.
 * A design pauses during Review Customer.
 */
// After a press the cards shift or the button changes under the pointer: a quick second click must not finish anything.
let lastPress={id:'',finish:false,at:0}
export function WorkTimer({id,stage,designStatus,runs,onChooseMachine,onFinish,finishLabel,disabled}:{
  id:string;stage:WorkStage;designStatus?:DesignStatus;runs:WorkRun[];onChooseMachine?:()=>void;/** Absent when this account may not move the order on. */onFinish?:()=>Promise<void>;finishLabel?:string;disabled:boolean
}) {
  const history=useProcessHistory()
  const orderEvents=historyIndex(history).get(id) ?? emptyEvents
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const clock=useClock()
  const current=useMemo(()=>clock?workVisits(id,orderEvents,runs,clock,stage).filter(visit=>visit.stage===stage&&visit.exitedAt===null).at(-1):undefined,[id,orderEvents,runs,clock,stage])
  async function finish() {
    // Starting one card does not hold up another; after a finish the next card may slide under the pointer.
    if(busy||!onFinish||(lastPress.finish||lastPress.id===id)&&Date.now()-lastPress.at<1000)return
    lastPress={id,finish:true,at:Date.now()}
    setBusy(true);setError('')
    // The board reports a move that failed.
    try { await onFinish() } finally { setBusy(false) }
  }
  async function start() {
    if(busy)return
    lastPress={id,finish:false,at:Date.now()}
    setError('')
    // Sublim cannot start without a machine: the button asks for it.
    if(onChooseMachine){onChooseMachine();return}
    setBusy(true)
    try {
      await startRun(id,stage)
      // Mulai also moves a design to Proses Desain.
      if(stage==='design')await refreshOnlineData()
    } catch(error) { setError(error instanceof Error ? error.message : 'Belum tersimpan. Coba lagi.') } finally { setBusy(false) }
  }
  if(!clock)return null
  const started=!!current&&current.startedAt!==null
  const elapsed=!current?0:started?current.workMilliseconds:current.waitingMilliseconds
  const label=started?'Waktu proses':'Waktu tunggu'
  const canStart=stage==='design'?designStatus==='incoming':!started
  const canFinish=!canStart&&(started||stage==='design')&&!!onFinish
  // One line. Before Mulai: waiting time with the start button. After Mulai: work time with the finish button, on a faint red background while it runs.
  return <><div className="mt-2 flex items-center gap-2">
   <div title={current?`${label}: ${formatDuration(elapsed)}${started&&!current.running?' (berhenti sementara)':''}`:undefined} className={cn('board-timer flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 tabular-nums',current?.running&&'board-timer-running')}>
    {current?<dl className="flex min-w-0 flex-1 items-baseline gap-1.5 whitespace-nowrap text-[11px] leading-4">
      <dt className="board-timer-label font-medium"><span className="sr-only">Waktu </span>{started?'Proses':'Tunggu'}</dt>
      <dd className="board-timer-value truncate font-bold">{formatDurationShort(elapsed)}</dd>
    </dl>:<p className="min-w-0 flex-1 truncate text-[11px] text-slate-500">Waktu belum tercatat</p>}
   </div>
    {canStart&&<button type="button" {...noDrag} disabled={disabled||busy} onClick={()=>void start()} aria-label={`Mulai ${BOARD_STAGE_META[stage].name}`}
      title={onChooseMachine?'Pilih mesin print dulu':'Mulai hitung waktu proses. Tekan lagi saat pekerjaan selesai.'}
      className="board-edit-button"><Play aria-hidden="true" className="h-3.5 w-3.5" /></button>}
    {canFinish&&<button type="button" {...noDrag} disabled={disabled||busy} onClick={()=>void finish()} aria-label={`Selesai ${BOARD_STAGE_META[stage].name}`}
      title={`Selesai: pindahkan ke ${finishLabel}`}
      className="board-edit-button"><Check aria-hidden="true" className="h-3.5 w-3.5" /></button>}
  </div>
  {/* On the card itself: the notice above the board is out of sight for a card further down. */}
  {error&&canStart&&<p role="alert" className="board-due-overdue mt-1.5 break-words text-[11px] font-medium leading-4">{error}</p>}</>
}

/** Order detail: waiting and work time per stage visit (Desain, Sublim, Press). */
export function OrderWorkTimes({id}:{id:string}) {
  const history=useProcessHistory()
  const orderEvents=historyIndex(history).get(id) ?? emptyEvents
  const [state,setState]=useState<{id:string;runs:WorkRun[];error:string}|null>(null)
  useEffect(()=>{
    let cancelled=false
    loadOrderRuns(id).then(runs=>{if(!cancelled)setState({id,runs,error:''})},()=>{if(!cancelled)setState({id,runs:[],error:'Catatan Mulai belum dapat dimuat.'})})
    return ()=>{cancelled=true}
  },[id])
  const runs=state?.id===id?state.runs:emptyRuns
  const clock=useClock()
  const visits=useMemo(()=>clock?workVisits(id,orderEvents,runs,clock):[],[id,orderEvents,runs,clock])
  const waiting=visits.reduce((sum,visit)=>sum+visit.waitingMilliseconds,0)
  const work=visits.reduce((sum,visit)=>sum+visit.workMilliseconds,0)
  return <section aria-labelledby="order-times-title" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
    <h3 id="order-times-title" className="text-sm font-semibold text-slate-900">Waktu Tunggu dan Pengerjaan</h3>
    {state?.error&&<p className="mt-2 text-xs text-slate-500">{state.error}</p>}
    <table className="mt-4 w-full text-sm tabular-nums">
      <thead><tr className="text-xs text-slate-500">
        <th scope="col" className="pb-2 text-left font-normal">Tahap</th>
        <th scope="col" className="pb-2 pl-4 text-right font-normal">Tunggu</th>
        <th scope="col" className="pb-2 pl-4 text-right font-normal">Pengerjaan</th>
      </tr></thead>
      <tbody>{WORK_STAGES.map(stage=>{
        const rows=visits.filter(visit=>visit.stage===stage)
        const running=rows.some(visit=>visit.exitedAt===null)
        const notStarted=rows.length>0&&rows.every(visit=>visit.startedAt===null)
        return <tr key={stage} className="border-t border-slate-100 align-top">
          <th scope="row" className="py-3 text-left font-normal text-slate-700">{BOARD_STAGE_META[stage].name}{running&&<span className="text-slate-500"> (berjalan)</span>}</th>
          {rows.length?<>
            <td className="py-3 pl-4 text-right font-medium text-slate-900">{formatDuration(rows.reduce((sum,visit)=>sum+visit.waitingMilliseconds,0))}</td>
            <td className={cn('py-3 pl-4 text-right',notStarted?'text-slate-400':'font-medium text-slate-900')}>{notStarted?'Belum dimulai':formatDuration(rows.reduce((sum,visit)=>sum+visit.workMilliseconds,0))}</td>
          </>:<td colSpan={2} className="py-3 pl-4 text-right text-slate-400">Belum tercatat</td>}
        </tr>
      })}</tbody>
      <tfoot><tr className="border-t border-slate-200 align-top font-semibold text-slate-900">
        <th scope="row" className="pt-3 text-left">Total</th>
        {visits.length?<><td className="pt-3 pl-4 text-right">{formatDuration(waiting)}</td><td className="pt-3 pl-4 text-right">{formatDuration(work)}</td></>:<td colSpan={2} className="pt-3 pl-4 text-right font-normal text-slate-400">Belum tercatat</td>}
      </tr></tfoot>
    </table>
  </section>
}
const emptyRuns:WorkRun[]=[]

export function ProcessTimingReport({stage,start,end}:{stage:ProcessStage;start:string;end:string}) {
  const status=useOnlineConnection()
  return status.reportSummariesEnabled?<StoredTimingReport key={stage+start+end} stage={stage} start={start} end={end}/>:<RawTimingReport stage={stage} start={start} end={end}/>
}
function RawTimingReport({stage,start,end}:{stage:ProcessStage;start:string;end:string}) {
  const orders=useAllOrders(),history=useProcessHistory()
  const indexed=historyIndex(history)
  const timings=useMemo(()=>{
    const at=history.reduce((latest,event)=>Math.max(latest,Number.isFinite(Date.parse(event.occurredAt)) ? Date.parse(event.occurredAt) : 0),0)
    return orders.map(order=>({order,timing:orderTiming(order,indexed.get(order.id) ?? emptyEvents,at)}))
  },[orders,history,indexed])
  const eligible=(at:string|null)=>!!at&&jakartaDate(at)>=start&&jakartaDate(at)<=end
  const totalStage=stage==='done'||stage==='archive'
  const stageRows=timings.filter(({timing})=>totalStage?timing.finished&&timing.totalMilliseconds!==null&&eligible(timing.completedAt):timing.stages[stage].visited&&!timing.stages[stage].running&&eligible(timing.stages[stage].lastExit))
  const totals=timings.filter(({timing})=>timing.finished&&eligible(timing.completedAt)&&timing.totalMilliseconds!==null)
  const average=stageRows.length?stageRows.reduce((sum,{timing})=>sum+(totalStage?timing.totalMilliseconds??0:timing.stages[stage].milliseconds),0)/stageRows.length:null
  const totalAverage=totals.length?totals.reduce((sum,{timing})=>sum+(timing.totalMilliseconds??0),0)/totals.length:null
  return <section className="rounded-xl border border-slate-200 bg-white p-5">
    <h3 className="font-semibold text-slate-900">Durasi Proses</h3>
    <div className={totalStage?'mt-4':'mt-4 grid gap-4 sm:grid-cols-2'}>
      {!totalStage&&<div><p className="text-sm text-slate-500">Rata-rata {BOARD_STAGE_META[stage].name}</p><p className="mt-1 text-xl font-bold text-brand-600">{average===null?'Belum ada sampel':formatDuration(average)}</p><p className="text-xs text-slate-500">{stageRows.length} order</p></div>}
      <div><p className="text-sm text-slate-500">Rata-rata total waktu produksi</p><p className="mt-1 text-xl font-bold text-brand-600">{totalAverage===null?'Belum ada sampel':formatDuration(totalAverage)}</p><p className="text-xs text-slate-500">{totals.length} order selesai</p></div>
    </div>
  </section>
}

