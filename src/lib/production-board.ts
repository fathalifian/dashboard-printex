'use client'

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { DESIGN_STATUSES, jakartaDate, PROCESS_STAGES, type DesignStatus, type ProcessEvent } from '@/lib/process-metrics'
import { ACCESS_SCHEMA_VERSION, canManageOrders, canMoveBetweenStages, normalizeRole } from '@/lib/access-control'
import { shiftDate } from '@/lib/pending-orders'
import { ORDER_PHOTO_BUCKET, compressOrderPhoto } from '@/lib/order-photo'

export type BoardStageId = typeof PROCESS_STAGES[number]
export type DeliveryMethod = 'pickup' | 'delivery' | 'received'
export const BOARD_STAGE_META: Record<BoardStageId, {code:string;name:string;color:string;orderState:string}> = {
  design:{code:'DESIGN',name:'Proses Desain',color:'red',orderState:'active'},
  design_done:{code:'DESIGN_DONE',name:'Menunggu Pembayaran',color:'blue',orderState:'active'},
  spk:{code:'SPK',name:'Penerbitan SPK',color:'teal',orderState:'active'},
  printing:{code:'PRINTING',name:'Proses Sublim',color:'amber',orderState:'active'},
  press:{code:'PRESS',name:'Proses Press',color:'violet',orderState:'active'},
  done:{code:'DONE',name:'Order Selesai',color:'emerald',orderState:'completed'},
  archive:{code:'ARCHIVE',name:'Order Diterima Customer',color:'slate',orderState:'completed'},
}
export type OrderEditInput = {fileTitle?:string|null;customerName:string;customerPhone?:string;productionType:string;meter:number;paperWidth?:string|null;fabricType?:string|null;printMachineId?:string|null;orderDate:string;dueDate:string;notes:string}
/** A design order has only these until its SPK is issued: no production type, meters or fabric yet. */
export type DesignOrderInput = {customerName:string;dueDate:string;notes?:string}
export type BoardOrder = {
  id:string;spk_code:string;customer:{name:string;phone:string};production_type:string;meter:number;paper_width?:string|null;fabric_type?:string|null;/** Undefined while the database lacks schema/18. */file_title?:string|null;
  order_state:string;current_step:{code:string;name:string};order_date:string;due_at:string;notes:string;created_at:string;
  /** Column on the design board; only meaningful while board_stage is 'design'. */design_status:DesignStatus;
  board_stage:BoardStageId;color_token:string;version:number;photo_path:string|null;print_machine_id?:string|null;archive:{archivedAt:string;deliveryMethod:DeliveryMethod;finalizedAt?:string}|null
}
type Connection = {/** The database still lacks schema/19: reading works, the new steps do not. */outdated?:boolean;reportSummariesEnabled?:boolean;loadingRows?:number;dataLoading?:boolean;scopedLoading?:boolean;dataRange?:{start:string;end:string};syncMode?:'incremental'|'full';lastSyncedAt?:number;state:'loading'|'ready'|'error';realtime:boolean;busy:boolean;error:string;profile:{id:string;full_name:string;role:string}|null}
const INITIAL_CONNECTION: Connection = {state:'loading',realtime:false,busy:false,error:'',profile:null}
const EMPTY_ORDERS: BoardOrder[] = []
const EMPTY_HISTORY: ProcessEvent[] = []
let orders = EMPTY_ORDERS, active = EMPTY_ORDERS, production = EMPTY_ORDERS
let history = EMPTY_HISTORY
let connection = INITIAL_CONNECTION
let metadataView = false
export function selectDataView(metadata:boolean) {
  if(metadataView===metadata)return
  metadataView=metadata
  if(!started||!connection.profile)return
  // Report pages leave the rows alone. Coming back shows them at once and fetches only what changed meanwhile.
  if(metadata)return
  if(!cacheScope){dataRevision++;setConnection({dataLoading:connection.state!=='loading'})}
  void refreshOnlineData().catch(()=>{})
}
let dataRevision = 0
/** Every page starts with the last seven days, the period Performa shows, so switching pages needs no other data. */
function recentDays() { const end = jakartaDate(new Date()); return {start:shiftDate(end,-6),end} }
let dataWindow = {...recentDays(),orderId:null as string|null}
const requestedRanges = new Map<symbol, {start:string;end:string;background:boolean}>()
let rangeUpdateQueued = false
let syncCursor: string | null = null
let rowCache: Record<string, Record<string, unknown>[]> = {}
let cacheScope = ''
let cacheWindow = dataWindow
/** Read while starting up and used by the first snapshot, which then needs no second round trip for it. */
let firstRead: {profile:Awaited<ReturnType<typeof readProfile>>;sync:Awaited<ReturnType<typeof readChanges>>|null} | undefined
let started = false
let client: ReturnType<typeof createClient> | undefined
let fetching: Promise<void> | undefined
let refreshAgain = false
let realtimeRefreshPending = false
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let realtimeEnabled = false
let realtimeChannel: ReturnType<ReturnType<typeof createClient>['channel']> | undefined
let realtimeScope = ''
let pollTimer: number | undefined
const listeners = new Set<() => void>()
function emit() { listeners.forEach(listener => listener()) }
function setConnection(update: Partial<Connection>) { connection = {...connection,...update}; emit() }
function db() { return client ??= createClient() }
async function readRequest<T>(request: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Pemuatan data melewati batas waktu. Periksa koneksi lalu coba kembali.')), 30000)
  })
  try { return await Promise.race([request, timeout]) }
  finally { if (timer !== undefined) clearTimeout(timer) }
}
function queueRangeUpdate() {
  if (rangeUpdateQueued) return
  rangeUpdateQueued = true
  void Promise.resolve().then(() => {
    rangeUpdateQueued = false
    const ranges = [recentDays(), ...requestedRanges.values()]
    const start = ranges.reduce((day, range) => range.start < day ? range.start : day, ranges[0].start)
    const end = ranges.reduce((day, range) => range.end > day ? range.end : day, ranges[0].end)
    // Shrink again after leaving a broad period, so a monthly history does not
    // stay in browser memory indefinitely.
    if (dataWindow.start === start && dataWindow.end === end) return
    dataWindow = {...dataWindow,start,end}
    dataRevision++
    if (started && connection.profile) {
      // Only a period that starts before the loaded rows makes the page wait for them.
      const missing = [...requestedRanges.values()].some(range => !range.background && (!cacheScope || range.start < cacheWindow.start))
      if (missing) setConnection({dataLoading:connection.state !== 'loading'})
      void refreshOnlineData().catch(() => {})
    }
  })
}
/** Loads a period for as long as the page is open. `background` keeps the page usable meanwhile; compare `dataRange`. */
export function useDataRange(start:string,end:string,background=false) {
  const token = useRef(Symbol('data-range'))
  useEffect(() => {
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || start > end) return
    const key = token.current
    requestedRanges.set(key,{start,end,background}); queueRangeUpdate()
    return () => { requestedRanges.delete(key); queueRangeUpdate() }
  },[start,end,background])
}
export function selectDataOrder(id:string|null) {
  if (dataWindow.orderId === id) return
  dataWindow = {...dataWindow,orderId:id}
  // Loaded orders carry their complete history. Only an old archive, outside the
  // loaded dates, must be fetched explicitly.
  if (!id || cacheScope && orders.some(order => order.id === id)) return
  dataRevision++
  if (started && connection.profile) {
    setConnection({dataLoading:connection.state !== 'loading'})
    void refreshOnlineData().catch(() => {})
  }
}
export const FLOW_UPDATE = 'Alur baru (Proses Desain, Menunggu Pembayaran, Penerbitan SPK) memerlukan database terbaru. Jalankan supabase/schema/19_alur_pra_produksi.sql di Supabase SQL Editor (tidak menghapus data), lalu muat ulang halaman.'
const OLD_DATABASE = 'Kode SPK otomatis dan judul file memerlukan database terbaru. Jalankan supabase/schema/18_judul_file_spk_otomatis.sql di Supabase SQL Editor.'
export function errorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    if ('code' in error && error.code === '23505' && /spk_code|orders_spk/i.test(error.message)) return 'Kode SPK sudah digunakan. Gunakan kode SPK lain.'
    if (error.message.includes('Kode SPK wajib diisi')) return OLD_DATABASE
    // The database's own refusals (an Operator moving a design, an account switched off) use the same code but explain themselves.
    if (/permission denied|row-level security|JWT/i.test(error.message)) return 'Sesi login telah berakhir. Silakan login kembali.'
    return error.message
  }
  return 'Tidak dapat terhubung ke server. Periksa jaringan dan coba lagi.'
}
async function allRows(table: string, ids?: string[]) {
  const rows: Record<string, unknown>[] = []
  let after: string | null = null
  for (;;) {
    let query = db().from(table).select('*')
    if (ids) query = query.in('id', ids)
    if (after) query = query.gt('id',after)
    const {data,error} = await readRequest(query.order('id').limit(1000))
    if (error) throw error
    rows.push(...data)
    if(data.length<1000) return rows
    after = String(data[data.length-1].id)
  }
}
function readProfile(id: string) { return readRequest(db().from('profiles').select('id,full_name,role,is_active').eq('id',id).maybeSingle()) }
function readChanges(after: string | null) { return readRequest(db().rpc('printex_sync_changes', { p_after: after })) }
async function fetchSnapshot() {
  const revision = dataRevision
  if (connection.dataLoading || connection.state === 'loading') setConnection({loadingRows:0})
  const snapshotWindow = {...dataWindow}
  // Report pages need no rows. Elsewhere the change list is requested together with the profile; it only counts
  // as a list of changes when the cache still belongs to that profile, role and period (`reuse`).
  const metadataOnly = connection.reportSummariesEnabled && metadataView && !snapshotWindow.orderId
  const requestedCursor = cacheScope ? syncCursor : null
  const known = firstRead && (metadataOnly || firstRead.sync) ? firstRead : undefined
  firstRead = undefined
  const [{data:profile,error:profileError}, sync] = known ? [known.profile, metadataOnly ? null : known.sync] : await Promise.all([
    readProfile(connection.profile?.id ?? ''),
    metadataOnly ? null : readChanges(requestedCursor),
  ])
  if(profileError)throw profileError
  if(!profile?.is_active)throw new Error('Akses akun sudah dinonaktifkan. Hubungi admin.')
  const role = normalizeRole(profile.role)
  if (!role) throw new Error('Role akun tidak valid. Hubungi Manager Branch.')
  if(!sync) {
    if(revision!==dataRevision){refreshAgain=true;return}
    // Keep the rows for the next page, unless they belong to another account or role.
    if(!cacheScope.startsWith(`${profile.id}:${role}:`)){orders=EMPTY_ORDERS;active=EMPTY_ORDERS;production=EMPTY_ORDERS;history=EMPTY_HISTORY;rowCache={};cacheScope='';syncCursor=null}
    setConnection({state:'ready',profile:{id:profile.id,full_name:profile.full_name,role},dataLoading:false,loadingRows:0,error:'',lastSyncedAt:Date.now()})
    return
  }
  // Role changes invalidate all cached rows, including any newly inaccessible data.
  const scope = `${profile.id}:${role}:${snapshotWindow.start}:${snapshotWindow.end}`
  const orderId = snapshotWindow.orderId
  const reuse = cacheScope === scope && (!orderId || orderId === cacheWindow.orderId || !!rowCache.orders?.some(row => row.id === orderId))
  let cursor: string | null = null
  let changes: {table: string; id: string}[] | null = null
  {
    const { data, error } = sync
    if (error?.code === 'PGRST202' || error?.code === '42883') { /* Retry on the next refresh, so an installed migration is picked up without reloading. */ }
    else if (error) throw error
    else { cursor = data.cursor; if (reuse && requestedCursor !== null && !data.reset) changes = data.changes }
  }
  const tables = ['orders','customers','production_steps','process_history']
  // An order newly entering this window needs its entire earlier history, not
  // just the latest transition, to preserve original milestones and durations.
  if (changes?.some(change => change.table === 'orders' && !rowCache.orders?.some(row => row.id === change.id))) changes = null
  let scopedRows: Record<string, Record<string, unknown>[]> | null = null
  let scopedLoading = connection.scopedLoading ?? false
  if (changes === null || changes.length) {
    const {data,error} = await readRequest(db().rpc('printex_scoped_snapshot', {
      p_start:snapshotWindow.start,p_end:snapshotWindow.end,
      p_order:snapshotWindow.orderId,p_changes:changes,
    }))
    if (error?.code === 'PGRST202' || error?.code === '42883') scopedLoading = false
    else if (error) throw error
    else {
      scopedRows = Object.fromEntries(tables.map(table => [table, data[table]])); scopedLoading = true
      let page = data
      while (page.history_more) {
        if (revision !== dataRevision) { refreshAgain=true; return }
        if (connection.dataLoading || connection.state === 'loading') setConnection({loadingRows:scopedRows!.process_history.length})
        const after = page.history_cursor
        if (!after) throw new Error('Urutan riwayat tidak valid. Silakan coba kembali.')
        const next = await readRequest(db().rpc('printex_scoped_snapshot', {
          p_start:snapshotWindow.start,p_end:snapshotWindow.end,
          p_order:snapshotWindow.orderId,p_changes:changes,p_history_after:after,
          p_history_only:true,p_history_ids:data.identities,
        }))
        if (next.error) throw next.error
        page = next.data
        if (page.history_more && page.history_cursor === after) throw new Error('Urutan riwayat tidak berubah. Silakan coba kembali.')
        scopedRows!.process_history.push(...page.process_history)
      }
      // Sort the bounded result in memory instead of forcing PostgreSQL to
      // spill large JSON rows to disk just to establish UUID ordering.
      for (const rows of Object.values(scopedRows!)) rows.sort((a,b)=>String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0)
    }
  }
  const snapshots = await Promise.all(tables.map(async table => {
    if (scopedRows) {
      if (changes === null) return scopedRows[table]
      const ids = new Set(changes.filter(change => change.table === table).map(change => change.id))
      if (!ids.size) return rowCache[table]
      return [...rowCache[table].filter(row => !ids.has(String(row.id))), ...scopedRows[table]]
    }
    if (changes === null) return allRows(table)
    const ids = [...new Set(changes.filter(change => change.table === table).map(change => change.id))]
    if (!ids.length) return rowCache[table]
    const updated: Record<string, unknown>[] = []
    for (let i = 0; i < ids.length; i += 100) updated.push(...await allRows(table,ids.slice(i,i+100)))
    // Missing IDs were deleted or lost access; remove them from memory as well.
    const changed = new Set(ids)
    return [...rowCache[table].filter(row => !changed.has(String(row.id))), ...updated]
  }))
  // An order opened while this was loading may lie outside the dates that were asked for.
  const opened = dataWindow.orderId
  if (opened && opened !== orderId && !snapshots[0].some(row => row.id === opened)) refreshAgain = true
  if (revision !== dataRevision || refreshAgain && opened !== orderId) { refreshAgain=true; return }
  if (reuse && snapshots.every((rows,index) => rows === rowCache[tables[index]])) {
    syncCursor = cursor
    setConnection({state:'ready',dataLoading:false,scopedLoading,dataRange:snapshotWindow,syncMode:cursor === null ? 'full' : 'incremental',lastSyncedAt:Date.now(),error:'',profile:{...profile,role}})
    return
  }
  const [orderRows,customers,steps,eventRows] = snapshots
  const stepMap = new Map(steps.map(step => [step.id,step]))
  const customerMap = new Map(customers.map(customer => [customer.id,customer]))
  if(PROCESS_STAGES.some(stage => !(connection.outdated&&stage==='spk') && !steps.some(step=>step.code===BOARD_STAGE_META[stage].code))) throw new Error('Tahapan produksi belum lengkap. Jalankan supabase/SETUP.sql.')
  const stageFromStep = (id: unknown): BoardStageId => {
    const code = stepMap.get(id)?.code
    // Before schema/19 an order waited in Order Masuk, now the first column of the design board.
    const found = connection.outdated&&code==='ORDER_IN' ? 'design' : PROCESS_STAGES.find(stage=>BOARD_STAGE_META[stage].code===code)
    if(!found) throw new Error('Ada order/riwayat dengan tahap tidak valid. Periksa database.')
    return found
  }
  const previousOrderRows = new Map((reuse ? rowCache.orders : []).map(row => [row.id, row]))
  const previousCustomers = new Map((reuse ? rowCache.customers : []).map(row => [row.id, row]))
  const previousSteps = new Map((reuse ? rowCache.production_steps : []).map(row => [row.id, row]))
  const previousOrders = new Map(orders.map(order => [order.id, order]))
  const nextOrders: BoardOrder[] = reuse && orderRows === rowCache.orders && customers === rowCache.customers && steps === rowCache.production_steps ? orders : orderRows.map(row=>{
    const previous = previousOrders.get(String(row.id))
    if (previous && previousOrderRows.get(row.id) === row && previousCustomers.get(row.customer_id) === customerMap.get(row.customer_id) && previousSteps.get(row.current_step_id) === stepMap.get(row.current_step_id)) return previous
    const stage=stageFromStep(row.current_step_id), meta=BOARD_STAGE_META[stage], customer=customerMap.get(row.customer_id)
    return {id:String(row.id),spk_code:String(row.spk_code),customer:{name:String(customer?.name??''),phone:String(customer?.phone??'')},
      production_type:String(row.production_type),meter:Number(row.meter),paper_width:row.paper_width == null ? null : String(Number(row.paper_width)),fabric_type:row.fabric_type == null ? null : String(row.fabric_type),file_title:row.file_title as string|null|undefined,order_state:meta.orderState,
      current_step:{code:meta.code,name:meta.name},board_stage:stage,design_status:DESIGN_STATUSES.find(status=>status===row.design_status)??'incoming',color_token:meta.color,order_date:String(row.order_date),due_at:String(row.due_at??''),
      notes:String(row.notes??''),created_at:String(row.created_at),version:Number(row.version),photo_path:row.photo_path?String(row.photo_path):null,print_machine_id:row.print_machine_id?String(row.print_machine_id):null,
      archive:row.archived_at?{archivedAt:String(row.archived_at),deliveryMethod:row.delivery_method as DeliveryMethod,finalizedAt:row.archive_finalized_at?String(row.archive_finalized_at):undefined}:null}
  })
  const previousEventRows = new Map((reuse ? rowCache.process_history : []).map(row => [row.id, row]))
  const previousEvents = new Map(history.map(event => [event.id, event]))
  const nextHistory: ProcessEvent[] = reuse && eventRows === rowCache.process_history && steps === rowCache.production_steps ? history : eventRows.flatMap(row=>{
    const previous = previousEvents.get(String(row.id))
    if (previous && previousEventRows.get(row.id) === row && previousSteps.get(row.step_id) === stepMap.get(row.step_id) && !row.next_step_id) return [previous]
    const event: ProcessEvent = {id:String(row.id),orderId:String(row.order_identity??row.order_id),spkCode:String(row.spk_code),customerName:String(row.customer_name??''),
    stage:stageFromStep(row.step_id),kind:row.event_kind as ProcessEvent['kind'],occurredAt:String(row.occurred_at),actorName:null}
    return row.next_step_id && stepMap.get(row.next_step_id)?.code !== 'ARCHIVE' ? [event,{...event,id:String(row.next_event_id ?? `${row.id}:entered`),stage:stageFromStep(row.next_step_id),kind:'entered' as const}] : [event]
  })
  if (revision !== dataRevision) { refreshAgain=true; return }
  rowCache = Object.fromEntries(tables.map((table,index) => [table,snapshots[index]]))
  cacheScope = scope; cacheWindow = snapshotWindow; syncCursor = cursor
  if (orders !== nextOrders) {
    orders=nextOrders;active=orders.filter(order=>order.board_stage!=='archive');production=orders.filter(order=>!order.archive?.finalizedAt)
  }
  history=nextHistory
  setConnection({state:'ready',dataLoading:false,scopedLoading,dataRange:snapshotWindow,syncMode:cursor === null ? 'full' : 'incremental',lastSyncedAt:Date.now(),error:'',profile:{...profile,role}})
}
export async function refreshOnlineData() {
  // An explicit refresh also covers notifications still waiting in the batch.
  if (refreshTimer !== undefined) { clearTimeout(refreshTimer); refreshTimer = undefined }
  if(fetching) { refreshAgain=true; return fetching }
  fetching=(async()=>{do {refreshAgain=false;await fetchSnapshot()}while(refreshAgain)})()
  try {await fetching} catch(error) {syncCursor=null;rowCache={};cacheScope='';setConnection({state:'error',dataLoading:false,error:errorMessage(error)});throw error} finally {
    fetching=undefined
    if (realtimeEnabled && connection.state === 'ready') ensureRealtime()
    if (realtimeEnabled) schedulePoll()
    if (realtimeRefreshPending) { realtimeRefreshPending = false; scheduleRefresh() }
  }
}
function scheduleRefresh() {
  // One transaction can update orders, customers and several history rows.
  // Collect these notifications instead of fetching a full snapshot per row.
  if (document.visibilityState !== 'visible' || refreshTimer !== undefined) return
  // Notifications arriving during a fetch must not keep its awaited loop alive.
  // Queue one trailing refresh so writes can finish even during a bulk import.
  if (fetching) { realtimeRefreshPending = true; return }
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined
    if (document.visibilityState === 'visible') void refreshOnlineData().catch(() => {})
  }, 1000)
}
function schedulePoll() {
  if (pollTimer !== undefined) window.clearTimeout(pollTimer)
  pollTimer = undefined
  if (document.visibilityState !== 'visible') return
  pollTimer = window.setTimeout(() => {
    pollTimer = undefined
    if (document.visibilityState === 'visible') void refreshOnlineData().catch(() => {})
  }, connection.realtime && connection.state === 'ready' ? 300000 : 30000)
}
function ensureRealtime() {
  const scope = String(connection.profile?.id)
  if (realtimeChannel && realtimeScope === scope) return
  const previous = realtimeChannel
  realtimeScope = scope
  const channel = db().channel(`printex-board-${crypto.randomUUID()}`)
  realtimeChannel = channel
  if (previous) void db().removeChannel(previous)
  setConnection({realtime:false})
  for (const table of ['orders','customers','process_history','production_steps','profiles']) {
    const filter = table === 'profiles' ? `id=eq.${connection.profile!.id}` : undefined
    const notify = () => { if (realtimeChannel === channel) scheduleRefresh() }
    if (!filter) channel.on('postgres_changes',{event:'*',schema:'public',table},notify)
    else {
      channel.on('postgres_changes',{event:'INSERT',schema:'public',table,filter},notify)
      channel.on('postgres_changes',{event:'UPDATE',schema:'public',table,filter},notify)
      // DELETE may carry only its primary key. Keep this subscription unfiltered,
      // but ignore IDs absent from the authorized snapshot before doing any work.
      channel.on('postgres_changes',{event:'DELETE',schema:'public',table},payload => {
        const id = payload.old.id
        if (table === 'profiles' ? id === connection.profile?.id : rowCache[table]?.some(row => row.id === id)) notify()
      })
    }
  }
  channel.subscribe(status => {
    if (realtimeChannel !== channel) return
    setConnection({realtime:status === 'SUBSCRIBED'})
    schedulePoll()
    if (status === 'SUBSCRIBED') scheduleRefresh()
  })
}
async function start() {
  try {
    // Requests that do not need each other's answer go out together: every round trip delays the first page.
    const [{data:{user},error},{data:ready,error:setupError}]=await Promise.all([readRequest(db().auth.getUser()),readRequest(db().rpc('printex_online_status'))])
    if(error||!user) throw new Error('Silakan login untuk membuka data online.')
    const [profileRead,sync]=await Promise.all([readProfile(user.id),metadataView&&ready?.daily_summaries_enabled===true?null:readChanges(null)])
    const {data:profile,error:profileError}=profileRead
    if(profileError) throw profileError
    if(!profile?.is_active) throw new Error('Akun belum diaktifkan sebagai karyawan. Hubungi admin.')
    const role = normalizeRole(profile.role)
    if (!role) throw new Error('Role akun tidak valid. Hubungi Manager Branch.')
    setConnection({profile:{...profile,role}})
    // An older structure (including the multi-branch one) reports another schema version.
    const outdated=ready?.schema_version===ACCESS_SCHEMA_VERSION-1
    if(setupError||(ready?.schema_version!==ACCESS_SCHEMA_VERSION&&!outdated)) throw new Error('Struktur database Supabase belum diperbarui. Jalankan berkas supabase/schema yang belum dijalankan, berurutan sampai 19_alur_pra_produksi.sql, di Supabase SQL Editor (tidak menghapus data), lalu muat ulang halaman.')
    setConnection({outdated,reportSummariesEnabled:ready.daily_summaries_enabled===true})
    const requiredTables=['orders','customers','production_steps','process_history','profiles']
    if(requiredTables.some(table=>!ready.realtime_tables?.includes(table))) throw new Error('Realtime belum diaktifkan untuk seluruh tabel.')
    realtimeEnabled = true
    const resume = () => { if (document.visibilityState === 'visible') scheduleRefresh() }
    window.addEventListener('online',resume)
    window.addEventListener('offline',()=>{setConnection({state:'error',realtime:false,error:'Koneksi terputus. Perubahan dinonaktifkan sampai terhubung kembali.'});schedulePoll()})
    window.addEventListener('focus',resume)
    document.addEventListener('visibilitychange',()=>{
      if (refreshTimer !== undefined) {clearTimeout(refreshTimer);refreshTimer=undefined}
      schedulePoll()
      resume()
    })
    firstRead={profile:profileRead,sync}
    await refreshOnlineData()
  } catch(error) {setConnection({state:'error',error:errorMessage(error)})}
}
function subscribe(listener:()=>void) {listeners.add(listener);if(!started){started=true;void start()}return()=>{listeners.delete(listener)}}
export function useAllOrders(){return useSyncExternalStore(subscribe,()=>orders,()=>EMPTY_ORDERS)}
export function useBoardOrders(){return useSyncExternalStore(subscribe,()=>active,()=>EMPTY_ORDERS)}
export function useProductionOrders(){return useSyncExternalStore(subscribe,()=>production,()=>EMPTY_ORDERS)}
export function useProcessHistory(){return useSyncExternalStore(subscribe,()=>history,()=>EMPTY_HISTORY)}
export function useOnlineConnection(){return useSyncExternalStore(subscribe,()=>connection,()=>INITIAL_CONNECTION)}

function dropOrder(id: string, deleted: boolean) {
  const others = (list: BoardOrder[]) => list.filter(order => order.id !== id)
  if (deleted) orders = others(orders)
  active = others(active); production = others(production)
  // A reload that started before the save would bring the order back; this makes it start over.
  dataRevision++
}
/** Databases without schema/20 still require this field; newer ones ignore it. */
const OLD_FIELDS = {customerType:'regular'}
async function mutate(action:string,id:string,data:unknown={}) {
  if(connection.state!=='ready'||connection.busy||connection.dataLoading) throw new Error('Tunggu sinkronisasi selesai sebelum mengubah order.')
  const order=orders.find(item=>item.id===id)
  if (action !== 'create' && !order) throw new Error('Order tidak ditemukan. Muat ulang halaman.')
  if (!canManageOrders(connection.profile?.role)) {
    const code = data && typeof data === 'object' && 'code' in data ? data.code : null
    const target = PROCESS_STAGES.find(stage => BOARD_STAGE_META[stage].code === code)
    if (action !== 'move' || !order || !target || !canMoveBetweenStages(connection.profile?.role, order.board_stage, target)) {
      throw new Error('Operator hanya dapat memindahkan order di area Penerbitan SPK, Sublim, Press, dan Order Selesai.')
    }
  }
  const target = data && typeof data === 'object' && 'code' in data ? data.code : null
  if (connection.outdated && (['create','issue','design'].includes(action) || target === 'SPK' || target === 'DESIGN')) throw new Error(FLOW_UPDATE)
  setConnection({busy:true,error:''})
  try {
    const {error}=await db().rpc('printex_mutate_order',{p_action:action,p_order_id:id,p_expected_version:order?.version??null,p_data:data})
    if(error) throw error
    if (order && (action === 'delete' || action === 'finish' || action === 'archive' && data && typeof data === 'object' && 'deliveryMethod' in data && data.deliveryMethod === 'received')) {
      // Saved, and the order leaves the board: take it off now. The photo and the reload follow in the background.
      dropOrder(id, action === 'delete')
      if (order.photo_path) void cleanupOrderPhotos(order.photo_path).catch(() => {})
      void refreshOnlineData().catch(() => {})
      return
    }
    await refreshOnlineData()
  } catch(error) {reloadAfterConflict(error);setConnection({error:errorMessage(error)});throw error} finally {setConnection({busy:false})}
}
/** Someone else changed the order first: fetch their version, so a second try works even without realtime. */
function reloadAfterConflict(error:unknown) { if (error && typeof error === 'object' && 'code' in error && error.code === '40001') scheduleRefresh() }
/** An order that already has its design: starts at Penerbitan SPK. */
export async function addOrder(input:OrderEditInput,id=crypto.randomUUID()){
  // The database numbers the SPK. The empty code makes a database without schema/18 refuse instead of dropping the file title.
  await mutate('create',id,{...input,...OLD_FIELDS,spkCode:''});return orders.find(order=>order.id===id)}
/** An order that still needs a design: starts in Order Masuk of the design board. */
export async function addDesignOrder(input:DesignOrderInput,id=crypto.randomUUID()){
  await mutate('create',id,{...input,design:true});return orders.find(order=>order.id===id)}
export async function updateDesignOrder(id:string,input:DesignOrderInput){await mutate('edit',id,input)}
/** Fills in the production data of a paid design and moves it to Penerbitan SPK under the same SPK code. */
export async function issueSpk(id:string,input:OrderEditInput){await mutate('issue',id,{...input,...OLD_FIELDS})}
export async function setDesignStatus(id:string,status:DesignStatus){await mutate('design',id,{status})}
export async function updateOrder(id:string,input:OrderEditInput){
  if(orders.some(order=>order.id===id&&order.file_title===undefined)&&input.fileTitle)throw new Error(OLD_DATABASE)
  // The code cannot change; it is sent for databases without schema/18, which require it.
  await mutate('edit',id,{...input,...OLD_FIELDS,spkCode:orders.find(order=>order.id===id)?.spk_code})}
export async function deleteOrder(id:string){await mutate('delete',id)}
export function canMoveOrder(from:BoardStageId,to:BoardStageId,productionType:string){
  if(from==='archive'||to==='archive'||from===to)return false
  return Math.abs(PROCESS_STAGES.indexOf(to)-PROCESS_STAGES.indexOf(from))===1
    || (from==='printing'&&to==='done'&&productionType==='DTF')
}
/** Where Selesai on a card sends the order. DTF needs no press. */
export function stageAfter(stage:'design'|'printing'|'press',productionType:string):BoardStageId{
  if(stage==='design')return 'design_done'
  return stage==='printing'&&canMoveOrder(stage,'done',productionType)?'done':stage==='printing'?'press':'done'
}
/** `designStatus` picks the design board column when an order goes back to Proses Desain; otherwise it lands in Revisi. */
export async function moveOrderToStage(id:string,stage:BoardStageId,designStatus?:DesignStatus){
  const order=orders.find(item=>item.id===id)
  if(!order||order.board_stage==='archive'||stage==='archive'||!PROCESS_STAGES.includes(stage)||!canMoveBetweenStages(connection.profile?.role,order.board_stage,stage)||!canMoveOrder(order.board_stage,stage,order.production_type))return false
  await mutate('move',id,{code:BOARD_STAGE_META[stage].code,...(designStatus&&{designStatus})});return true
}
/** Assigns the print machine; with move=true the order enters Proses Sublim in the same transaction. */
export async function setPrintMachine(id:string,machineId:string,move:boolean){
  if(connection.state!=='ready'||connection.busy||connection.dataLoading) throw new Error('Tunggu sinkronisasi selesai sebelum mengubah order.')
  const order=orders.find(item=>item.id===id)
  if(!order) throw new Error('Order tidak ditemukan. Muat ulang halaman.')
  if(move&&(!canMoveBetweenStages(connection.profile?.role,order.board_stage,'printing')||!canMoveOrder(order.board_stage,'printing',order.production_type)))return false
  if(!move&&order.board_stage!=='printing') throw new Error('Mesin hanya dapat dipilih saat order berada di Proses Sublim.')
  setConnection({busy:true,error:''})
  try {
    const {error}=await db().rpc('printex_set_print_machine',{p_order:id,p_expected_version:order.version,p_machine:machineId,p_move:move})
    if(error) throw error
    await refreshOnlineData()
    return true
  } catch(error) {reloadAfterConflict(error);setConnection({error:errorMessage(error)});throw error} finally {setConnection({busy:false})}
}
export async function archiveOrder(id:string,deliveryMethod:DeliveryMethod='received'){
  const order=orders.find(item=>item.id===id)
  if(order?.board_stage==='archive'&&!order.archive?.finalizedAt) await mutate('finish',id)
  else await mutate('archive',id,{deliveryMethod})
  return true
}

// Full process histories of the given orders (for example archives outside the loaded period),
// read through the same RLS-bound snapshot RPC in pages of 5,000 rows.
export async function loadOrderHistories(ids:string[]):Promise<ProcessEvent[]>{
  if(!ids.length)return []
  const steps=await readRequest(db().from('production_steps').select('id,code'))
  if(steps.error)throw steps.error
  const stageOf=new Map((steps.data??[]).map(step=>[String(step.id),PROCESS_STAGES.find(stage=>BOARD_STAGE_META[stage].code===step.code)]))
  const today=jakartaDate(new Date())
  const events:ProcessEvent[]=[]
  for(let index=0;index<ids.length;index+=500){
    const chunk=ids.slice(index,index+500)
    let after:string|null=null
    for(;;){
      const page:{data:{process_history:Record<string,unknown>[];history_more:boolean;history_cursor:string|null}|null;error:unknown}=await readRequest(db().rpc('printex_scoped_snapshot',{p_start:today,p_end:today,p_history_after:after,p_history_only:true,p_history_ids:chunk}))
      if(page.error)throw page.error
      for(const row of page.data?.process_history??[]){
        const stage=stageOf.get(String(row.step_id)), next=row.next_step_id?stageOf.get(String(row.next_step_id)):undefined
        if(!stage)continue
        const event:ProcessEvent={id:String(row.id),orderId:String(row.order_identity),spkCode:String(row.spk_code),customerName:String(row.customer_name??''),
          stage,kind:row.event_kind as ProcessEvent['kind'],occurredAt:String(row.occurred_at),actorName:null}
        events.push(event)
        if(next&&next!=='archive')events.push({...event,id:String(row.next_event_id??`${row.id}:entered`),stage:next,kind:'entered'})
      }
      if(!page.data?.history_more)break
      if(!page.data.history_cursor||page.data.history_cursor===after)throw new Error('Urutan riwayat tidak valid. Silakan coba kembali.')
      after=page.data.history_cursor
    }
  }
  return events
}

// The database claims only unreferenced paths and prevents attaching a claimed file.
// Failed API deletions remain queued and are retried during later online refreshes.
export async function cleanupOrderPhotos(path: string | null = null) {
  const { data, error } = await db().rpc('printex_claim_photo_cleanup', { p_path: path })
  if (error) throw error
  const paths = (data as { path: string }[] | null)?.map(row => row.path) ?? []
  if (!paths.length) return
  const result = await db().storage.from(ORDER_PHOTO_BUCKET).remove(paths)
  if (result.error) throw result.error
}

export async function saveOrderPhoto(id: string, file: File | null) {
  if (connection.state !== 'ready' || connection.busy) throw new Error('Tunggu sinkronisasi selesai sebelum mengubah foto.')
  if (!canManageOrders(connection.profile?.role)) throw new Error('Role Anda tidak dapat mengubah foto order.')
  const order = orders.find(item => item.id === id)
  if (!order || order.board_stage === 'archive') throw new Error('Order tidak tersedia untuk perubahan foto.')
  let path: string | null = null
  const storage = db().storage.from(ORDER_PHOTO_BUCKET)
  setConnection({ busy: true })
  try {
    if (file) {
      file = await compressOrderPhoto(file)
      path = `${id}/${crypto.randomUUID()}.webp`
    }
    if (file && path) {
      const { error } = await storage.upload(path, file, { contentType: file.type, cacheControl: '3600', upsert: false })
      if (error) throw error
    }
    const { error } = await db().rpc('printex_set_order_photo', { p_order_id: id, p_expected_version: order.version, p_path: path })
    if (error) throw error
    // Cleanup is best-effort; the committed order must stay visible even if cleanup fails.
    await Promise.all([order.photo_path && order.photo_path !== path && cleanupOrderPhotos(order.photo_path).catch(() => {}), refreshOnlineData()])
  } catch (error) {
    // Even after a lost RPC response, claim checks the committed reference before deletion.
    if (path) await cleanupOrderPhotos(path).catch(() => {})
    const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
    if (code === 'PGRST202' || /bucket not found/i.test(errorMessage(error))) {
      throw new Error('Penyimpanan foto belum aktif. Jalankan migrasi 0015_order_photos.sql di Supabase.')
    }
    throw error
  } finally { setConnection({ busy: false }) }
}

