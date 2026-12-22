import { PROCESS_STAGES, type ProcessEvent, type ProcessStage } from './process-metrics'

export type TimedOrder = {
  id: string; created_at: string; board_stage: ProcessStage;
  archive: { archivedAt: string } | null
}
export const TIMED_STAGES = ['design','design_done','printing','press'] as const
export function orderTiming(order: TimedOrder, history: ProcessEvent[], now: number) {
  const events = history.filter(e=>e.orderId===order.id && Number.isFinite(Date.parse(e.occurredAt)))
    .sort((a,b)=>Date.parse(a.occurredAt)-Date.parse(b.occurredAt))
  const startedAt = events.find(e=>(e.stage==='design'||e.stage==='design_done')&&e.kind==='entered')?.occurredAt ?? null
  const completedAt = events.find(e=>e.stage==='done'&&e.kind==='entered')?.occurredAt ?? null
  const finished = !!completedAt || order.board_stage==='done' || order.board_stage==='archive'
  const end = completedAt ? Date.parse(completedAt) : finished ? Date.parse(events.at(-1)?.occurredAt??'') : now
  const startAt = startedAt ? Date.parse(startedAt) : NaN
  const stages = Object.fromEntries(PROCESS_STAGES.map(stage=>[stage,{ milliseconds:0, visited:false, running:false, lastExit:null as string|null }])) as Record<ProcessStage,{milliseconds:number;visited:boolean;running:boolean;lastExit:string|null}>
  let open: {stage:ProcessStage;at:number}|null = null
  const close = (at:number) => {
    if(!open)return
    const row=stages[open.stage]
    row.milliseconds+=Math.max(0,Math.min(at,end)-open.at)
    row.lastExit=new Date(Math.min(at,end)).toISOString()
    open=null
  }
  // Raw transitions are required here: milestone deduplication would discard revisits.
  // Process exits at a timestamp are handled before entries at the same timestamp.
  const groups=new Map<number,ProcessEvent[]>()
  for(const event of events){const at=Date.parse(event.occurredAt);const group=groups.get(at)??[];group.push(event);groups.set(at,group)}
  for(const [at,group] of groups) {
    if(!Number.isFinite(startAt)||at<startAt)continue
    if(at>end)break
    for(const event of group.filter(e=>e.kind!=='entered')) {
      if((open as {stage:ProcessStage;at:number}|null)?.stage===event.stage)close(at)
    }
    for(const event of group.filter(e=>e.kind==='entered')) {
      if(!TIMED_STAGES.some(stage=>stage===event.stage)){close(at);continue}
      if((open as {stage:ProcessStage;at:number}|null)?.stage===event.stage)continue
      close(at)
      stages[event.stage].visited=true
      open={stage:event.stage,at}
    }
  }
  if(open) {
    const row=stages[open.stage]
    row.milliseconds+=Math.max(0,end-open.at)
    row.running=!finished && open.stage===order.board_stage
    if(completedAt)row.lastExit=completedAt
  }
  return { stages, totalMilliseconds:Number.isFinite(startAt)&&(!finished||completedAt)?Math.max(0,end-startAt):null, finished, startedAt, completedAt }
}

export function formatDuration(milliseconds:number|null) {
  if(milliseconds===null)return 'Belum tercatat'
  const seconds=Math.max(0,Math.floor(milliseconds/1000))
  const days=Math.floor(seconds/86400), hours=Math.floor(seconds%86400/3600), minutes=Math.floor(seconds%3600/60)
  return [days?`${days} hari`:'',hours?`${hours} jam`:'',minutes?`${minutes} mnt`:'',`${seconds%60} dtk`].filter(Boolean).join(' ')
}
/** Two largest units only, so a board card keeps its time on one line: "1 hari 4 jam", "3 jam 47 mnt", "2 mnt 33 dtk". */
export function formatDurationShort(milliseconds:number) {
  const [first='',second]=formatDuration(milliseconds).match(/\d+ \S+/g)??[]
  // Seconds only belong next to minutes: '1 hari', not '1 hari 5 dtk'.
  return second&&(!second.endsWith('dtk')||first.endsWith('mnt'))?first+' '+second:first
}

// Waktu tunggu dan waktu pengerjaan: only Design, Sublim and Press are timed.
// Waiting runs from entering the stage until Mulai; work runs from Mulai until the order leaves the stage.
export const WORK_STAGES = ['design','printing','press'] as const
export type WorkStage = typeof WORK_STAGES[number]
export type WorkRun = { orderId: string; stage: string; startedAt: string; endedAt: string | null }
export type WorkVisit = { stage: WorkStage; enteredAt: number; exitedAt: number | null; startedAt: number | null; waitingMilliseconds: number; workMilliseconds: number }
const isWorkStage = (stage: string): stage is WorkStage => WORK_STAGES.some(item => item === stage)

/** True when Mulai was pressed during the order's current visit to this stage. */
export function workStarted(orderId: string, stage: WorkStage, history: ProcessEvent[], runs: WorkRun[]) {
  const visit = workVisits(orderId, history, runs, Infinity).filter(item => item.stage === stage && item.exitedAt === null).at(-1)
  // Without a recorded entry, an open run is enough: the database closes it when the order leaves the stage.
  return visit ? visit.startedAt !== null : runs.some(run => run.orderId === orderId && run.stage === stage && run.endedAt === null)
}

export function workVisits(orderId: string, history: ProcessEvent[], runs: WorkRun[], now: number): WorkVisit[] {
  const events = history.filter(e => e.orderId === orderId && Number.isFinite(Date.parse(e.occurredAt)))
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || (a.kind === 'entered' ? 1 : 0) - (b.kind === 'entered' ? 1 : 0))
  const visits: Array<{ stage: WorkStage; enteredAt: number; exitedAt: number | null }> = []
  let open: (typeof visits)[number] | null = null
  for (const event of events) {
    const at = Date.parse(event.occurredAt)
    if (open && (event.kind === 'entered' || event.stage === open.stage)) { open.exitedAt = at; open = null }
    if (event.kind === 'entered' && isWorkStage(event.stage)) { open = { stage: event.stage, enteredAt: at, exitedAt: null }; visits.push(open) }
  }
  const orderRuns = runs.filter(run => run.orderId === orderId && Number.isFinite(Date.parse(run.startedAt)))
  return visits.map(visit => {
    const end = visit.exitedAt ?? now
    // The database stamps a run with the transaction start; allow a little clock slack around the visit.
    const run = orderRuns.find(item => item.stage === visit.stage && Date.parse(item.startedAt) >= visit.enteredAt - 1000 && Date.parse(item.startedAt) <= end + 1000)
    const startedAt = run ? Math.min(end, Math.max(visit.enteredAt, Date.parse(run.startedAt))) : null
    const runEnd = run?.endedAt && Number.isFinite(Date.parse(run.endedAt)) ? Math.min(end, Date.parse(run.endedAt)) : end
    return { ...visit, startedAt,
      waitingMilliseconds: Math.max(0, (startedAt ?? end) - visit.enteredAt),
      workMilliseconds: startedAt === null ? 0 : Math.max(0, runEnd - startedAt) }
  })
}
