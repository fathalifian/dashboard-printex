import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const codes=['DESIGN','DESIGN_DONE','SPK','PRINTING','PRESS','DONE','ARCHIVE']
function backend(incremental = false, scoped = false, summaries = false) {
  const state={orders:[],customers:[],production_steps:codes.map((code,index)=>({id:String(index),code})),process_history:[],profiles:[{id:'user',full_name:'Admin',role:'manager',is_active:true}]}
  let revision=0
  const seen=new Map(), changes=new Map()
  const subscriptions=[], channels=[]
  const photos = new Map()
  const emit=()=>subscriptions.filter(item=>!item.channel.removed && item.filter.event!=='DELETE').forEach(item=>item.callback())
  const client={
    storage: { from(bucket) {
      assert.equal(bucket, 'order-photos')
      return {
        async upload(path, file) { photos.set(path, file); return { error: null } },
        async remove(paths) { paths.forEach(path => photos.delete(path)); return { error: null } },
      }
    } },
    auth:{getUser:async()=>({data:{user:{id:'user'}}})},
    from(table) {
      return {select() {
        let ids, after
        return {
          eq() {return {maybeSingle:async()=>({data:state.profiles[0]})}},
          in(_key,value) {ids=value;return this},
          gt(_key,value) {after=value;return this},
          order() {return {limit:async(limit)=>({data:structuredClone(state[table].filter(row=>(!ids||ids.includes(row.id))&&(!after||row.id>after)).sort((a,b)=>a.id.localeCompare(b.id)).slice(0,limit))})}},
        }
      }}
    },
    async rpc(name,args){
      if(name==='printex_scoped_snapshot') {
        if(!scoped) return {error:{code:'PGRST202'}}
        const date=value=>String(value??'').slice(0,10)
        const eligible=new Set(state.orders.filter(row=>
          !row.archive_finalized_at || row.id===args.p_order || date(row.order_date)>=args.p_start&&date(row.order_date)<=args.p_end
          || date(row.archive_finalized_at)>=args.p_start&&date(row.archive_finalized_at)<=args.p_end).map(row=>row.id))
        for(const event of state.process_history) if(date(event.occurred_at)>=args.p_start&&date(event.occurred_at)<=args.p_end) eligible.add(event.order_identity??event.order_id)
        const rows=state.orders.filter(row=>eligible.has(row.id))
        const customers=new Set(rows.map(row=>row.customer_id))
        const data={orders:rows,customers:state.customers.filter(row=>customers.has(row.id)),production_steps:state.production_steps,
          process_history:state.process_history.filter(row=>eligible.has(row.order_identity??row.order_id))}
        for(const table of Object.keys(data)) if(args.p_changes!==null) data[table]=data[table].filter(row=>args.p_changes.some(change=>change.table===table&&change.id===row.id))
        const histories=data.process_history.filter(row=>!args.p_history_after||row.id>args.p_history_after).sort((a,b)=>a.id.localeCompare(b.id))
        data.process_history=histories.slice(0,5000)
        data.history_more=histories.length>5000
        data.history_cursor=data.process_history.at(-1)?.id
        data.identities=[...eligible]
        if(args.p_history_only) for(const table of ['orders','customers','production_steps']) data[table]=[]
        return {data:structuredClone(data)}
      }
      if(name==='printex_sync_changes') {
        if(!incremental) return {error:{code:'PGRST202'}}
        const current=new Map()
        for(const table of ['orders','customers','production_steps','process_history']) for(const row of state[table]) {
          const key=table+':'+row.id, value=JSON.stringify(row)
          current.set(key,value)
          if(seen.get(key)!==value) changes.set(key,{table,id:row.id,revision:++revision})
        }
        for(const [key,value] of seen) if(!current.has(key)) {const row=JSON.parse(value);changes.set(key,{table:key.split(':')[0],id:row.id,revision:++revision})}
        seen.clear();for(const [key,value] of current)seen.set(key,value)
        return {data:{cursor:String(revision),changes:args.p_after===null?[]:[...changes.values()].filter(change=>change.revision>Number(args.p_after))}}
      }
      if(name==='printex_online_status')return {data:{schema_version:12,daily_summaries_enabled:summaries,realtime_tables:Object.keys(state)}}
      if (name === 'printex_claim_photo_cleanup') return { data: [...photos.keys()].filter(path => (!args.p_path || args.p_path === path) && !state.orders.some(order => order.photo_path === path)).map(path => ({ path })) }
      const row=state.orders.find(row=>row.id===args.p_order_id)
      if (name === 'printex_set_order_photo') {
        if (row.version !== args.p_expected_version) return { error: { message: 'Order sudah diubah perangkat lain', code: '40001' } }
        row.photo_path = args.p_path; row.version++; emit(); return { error: null }
      }
      if(args.p_action==='create'){
        state.customers.push({id:'customer',name:args.p_data.customerName})
        const design=args.p_data.design===true
        state.orders.push({id:args.p_order_id,spk_code:'SPK-1100',customer_id:'customer',current_step_id:design?'0':'2',design_status:'incoming',production_type:design?'':'DTF',meter:design?0:1,order_date:'2026-09-07',due_at:'2026-09-08',created_at:'2026-09-07T00:00:00Z',version:1})
      }else{
        if(row.version!==args.p_expected_version)return {error:{message:'Order sudah diubah perangkat lain',code:'40001'}}
        if (args.p_action === 'delete') state.orders.splice(state.orders.indexOf(row), 1)
        else if (args.p_action === 'finish') { row.archive_finalized_at = '2026-09-25T12:00:00Z'; row.photo_path = null; row.version++ }
        else if (args.p_action === 'design') { row.design_status=args.p_data.status;row.version++ }
        else if (args.p_action === 'issue') { row.production_type=args.p_data.productionType;row.meter=args.p_data.meter;row.current_step_id='2';row.version++ }
        else { row.current_step_id=String(codes.indexOf(args.p_data.code));if(args.p_data.designStatus)row.design_status=args.p_data.designStatus;row.version++ }
      }
      emit();return {data:args.p_order_id}
    },
    removeChannel(channel){channel.removed=true;return Promise.resolve('ok')},
    channel(){const channel={removed:false,on(_event,filter,callback){subscriptions.push({channel,filter,callback});return this},subscribe(callback){this.status=callback;callback('SUBSCRIBED');return this}};channels.push(channel);return channel},
  }
  return {state,client,emit,photos,subscriptions,channels}
}
function device(client) {
  const cache={};let storageWrites=0;const events={};const polls=new Map();let pollId=0
  const document={visibilityState:'visible',addEventListener(name,callback){events[name]=callback}}
  function load(name) {
    if(name==='react')return {useEffect(callback){callback()},useRef(current){return {current}},useSyncExternalStore(subscribe,getSnapshot){subscribe(()=>{});return getSnapshot()}}
    if(name==='@/lib/supabase/client')return {createClient:()=>client}
    if(name==='@/lib/order-photo')return {ORDER_PHOTO_BUCKET:'order-photos',compressOrderPhoto:async file=>{
      if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Pilih foto JPG, PNG, atau WebP.')
      return { ...file, type: 'image/webp' }
    }}
    if(cache[name])return cache[name]
    const file=new URL(name.replace('@/lib/','')+'.ts',import.meta.url)
    const source=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
    const exports={};cache[name]=exports
    runInNewContext(source,{exports,require:load,crypto,Intl,Date,setTimeout,clearTimeout,document,window:{addEventListener(name,callback){events[name]=callback},setTimeout(callback,delay){polls.set(++pollId,{callback,delay});return pollId},clearTimeout(id){polls.delete(id)},localStorage:{getItem(){storageWrites++;throw new Error('Local storage is forbidden')},setItem(){storageWrites++;throw new Error('Local storage is forbidden')}}}})
    return exports
  }
  return {board:load('@/lib/production-board'),writes:()=>storageWrites,events,document,polls}
}
async function waitFor(check){for(let i=0;i<100;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5))}assert.fail('State did not synchronize')}

test('scoped client avoids old archives, loads full historical details on demand and reuses unchanged data',async()=>{
 const api=backend(true,true),a=device(api.client)
 for(let i=0;i<1000;i++) api.state.orders.push({id:'old-'+i,spk_code:'OLD-'+i,current_step_id:'6',version:1,production_type:'DTF',meter:1,order_date:'2020-01-01',archived_at:'2020-01-02T00:00:00Z',archive_finalized_at:'2020-01-02T00:00:00Z'})
 api.state.orders.push({id:'active',spk_code:'ACTIVE',current_step_id:'0',version:1,production_type:'DTF',meter:1,order_date:'2020-01-01'})
 api.state.process_history.push({id:'old-event',order_identity:'old-0',order_id:'old-0',step_id:'3',event_kind:'completed',occurred_at:'2020-01-02T00:00:00Z'})
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 assert.equal(a.board.useOnlineConnection().scopedLoading,true)
 assert.deepEqual(Array.from(a.board.useAllOrders(),row=>row.id),['active'])
 assert.equal(a.board.useProcessHistory().length,0)
 const initial=a.board.useAllOrders()
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders(),initial)
 a.board.selectDataOrder('old-0')
 await waitFor(()=>!a.board.useOnlineConnection().dataLoading)
 assert.equal(a.board.useAllOrders().length,2)
 assert.equal(a.board.useProcessHistory().length,1)
 a.board.selectDataOrder(null)
 a.board.useDataRange('2020-01-01','2020-01-02')
 await waitFor(()=>a.board.useOnlineConnection().dataRange.start==='2020-01-01'&&!a.board.useOnlineConnection().dataLoading)
 assert.equal(a.board.useAllOrders().length,1001)
})

test('compact history restores exact destination entries for timing and report calculations',async()=>{
 const api=backend(true,true),a=device(api.client)
 api.state.orders.push({id:'active',spk_code:'ACTIVE',current_step_id:'2',version:1,production_type:'DTF',meter:1,order_date:'2020-01-01'})
 api.state.process_history.push(
  {id:'initial',order_identity:'active',step_id:'0',event_kind:'entered',occurred_at:'2020-01-01T00:00:00Z'},
  {id:'transition-1',order_identity:'active',step_id:'0',event_kind:'completed',occurred_at:'2020-01-01T01:00:00Z',next_step_id:'1',next_event_id:'payment-entry'},
  {id:'transition-2',order_identity:'active',step_id:'1',event_kind:'completed',occurred_at:'2020-01-01T02:00:00Z',next_step_id:'2',next_event_id:'spk-entry'},
 )
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 const history=Array.from(a.board.useProcessHistory())
 assert.equal(history.length,5)
 assert.deepEqual(history.filter(e=>e.kind==='entered').map(e=>[e.id,e.stage,e.occurredAt]).sort(),[
  ['payment-entry','design_done','2020-01-01T01:00:00Z'],['initial','design','2020-01-01T00:00:00Z'],['spk-entry','spk','2020-01-01T02:00:00Z'],
 ].sort())
})

test('paged histories publish atomically and a failed later page can be retried without advancing sync',async()=>{
 const api=backend(true,true),a=device(api.client)
 api.state.orders.push({id:'active',spk_code:'ACTIVE',current_step_id:'0',version:1,production_type:'DTF',meter:1,order_date:'2020-01-01'})
 for(let i=0;i<5002;i++) api.state.process_history.push({id:String(i).padStart(6,'0'),order_identity:'active',step_id:'3',event_kind:'entered',occurred_at:'2020-01-01T00:00:00Z'})
 const rpc=api.client.rpc
 let fail=true,pages=0
 api.client.rpc=async(name,args)=>{
  if(name==='printex_scoped_snapshot'&&args.p_history_only){
   pages++
   assert.equal(a.board.useProcessHistory().length,0,'Partial pages are never published')
   if(fail) return {error:{message:'Page temporarily unavailable'}}
  }
  return rpc(name,args)
 }
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='error')
 assert.equal(a.board.useAllOrders().length,0)
 fail=false
 await a.board.refreshOnlineData()
 assert.equal(a.board.useOnlineConnection().state,'ready')
 assert.equal(a.board.useProcessHistory().length,5002)
 assert.equal(pages,2)
})

test('realtime covers every business row and only the own profile, ignores unknown deletes, and keeps one channel per account',async()=>{
 const b=backend(true);b.state.profiles[0].role='customer_service'
 const a=device(b.client);a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().realtime)
 let reads=0;const rpc=b.client.rpc;b.client.rpc=async(...args)=>{if(args[0]==='printex_sync_changes')reads++;return rpc(...args)}
 await new Promise(resolve=>setTimeout(resolve,350));reads=0
 const current=b.channels.at(-1)
 const subscriptions=b.subscriptions.filter(item=>item.channel===current)
 assert.ok(subscriptions.some(item=>item.filter.table==='orders'&&item.filter.event==='*'&&!item.filter.filter))
 assert.equal(subscriptions.find(item=>item.filter.table==='profiles'&&item.filter.event==='UPDATE').filter.filter,'id=eq.user')
 const deletion=subscriptions.find(item=>item.filter.table==='profiles'&&item.filter.event==='DELETE')
 deletion.callback({old:{id:'unknown-order'}})
 await new Promise(resolve=>setTimeout(resolve,350));assert.equal(reads,0)
 b.state.profiles[0].role='manager';await a.board.refreshOnlineData()
 assert.ok(!current.removed,'A role change keeps the same channel')
 assert.equal(b.channels.length,1)
})

test('a primary-key-only delete removes a cached order through incremental sync',async()=>{
 const b=backend(true);b.state.profiles[0].role='customer_service'
 const a=device(b.client);a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().realtime)
 await a.board.addOrder({customerName:'Test',productionType:'DTF',meter:1,orderDate:'2026-10-01',dueDate:'2026-10-02',notes:''},'delete-me')
 assert.equal(a.board.useAllOrders().length,1)
 b.state.orders=[]
 b.subscriptions.find(item=>item.channel===b.channels.at(-1)&&item.filter.table==='orders'&&item.filter.event==='*').callback({old:{id:'delete-me'}})
 await waitFor(()=>a.board.useAllOrders().length===0)
})

test('healthy realtime reduces polling, hidden tabs make no automatic reads and reopening catches up',async()=>{
 const b=backend(true),a=device(b.client);a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().realtime)
 await new Promise(resolve=>setTimeout(resolve,350))
 assert.deepEqual([...a.polls.values()].map(p=>p.delay),[300000])
 b.channels.at(-1).status('CHANNEL_ERROR')
 assert.deepEqual([...a.polls.values()].map(p=>p.delay),[30000])
 b.channels.at(-1).status('SUBSCRIBED')
 let reads=0;const rpc=b.client.rpc;b.client.rpc=async(...args)=>{if(args[0]==='printex_sync_changes')reads++;return rpc(...args)}
 a.document.visibilityState='hidden';a.events.visibilitychange()
 assert.equal(a.polls.size,0)
 b.emit();a.events.focus();a.events.online()
 await new Promise(resolve=>setTimeout(resolve,350));assert.equal(reads,0)
 a.document.visibilityState='visible';a.events.visibilitychange();a.events.focus()
 await waitFor(()=>reads===1)
 assert.deepEqual([...a.polls.values()].map(p=>p.delay),[300000])
})

test('photo upload, replacement and removal synchronize while failure preserves the existing photo', async () => {
  const api = backend(), a = device(api.client), b = device(api.client)
  a.board.useOnlineConnection(); b.board.useOnlineConnection()
  await waitFor(() => a.board.useOnlineConnection().state === 'ready' && b.board.useOnlineConnection().state === 'ready')
  await a.board.addOrder({ customerName: 'Photo', productionType: 'DTF', meter: 1, orderDate: '2026-09-25', dueDate: '2026-09-26', notes: '' }, 'photo-order')
  assert.equal(a.board.useAllOrders()[0].photo_path, null)
  await a.board.saveOrderPhoto('photo-order', { type: 'image/jpeg', size: 100 })
  const first = a.board.useAllOrders()[0].photo_path
  assert.match(first, /^photo-order\/.*\.webp$/)
  await waitFor(() => b.board.useAllOrders()[0]?.photo_path === first)
  await assert.rejects(() => a.board.saveOrderPhoto('photo-order', { type: 'image/svg+xml', size: 100 }), /JPG/)
  assert.equal(a.board.useAllOrders()[0].photo_path, first)
  const from = api.client.storage.from
  api.client.storage.from = () => ({ upload: async () => ({ error: { message: 'Upload gagal' } }) })
  await assert.rejects(() => a.board.saveOrderPhoto('photo-order', { type: 'image/png', size: 100 }), { message: 'Upload gagal' })
  assert.equal(a.board.useOnlineConnection().busy, false)
  assert.equal(a.board.useAllOrders()[0].photo_path, first)
  api.client.storage.from = from
  await a.board.saveOrderPhoto('photo-order', { type: 'image/png', size: 100 })
  assert.equal(api.photos.has(first), false)
  assert.match(a.board.useAllOrders()[0].photo_path, /\.webp$/)
  await a.board.saveOrderPhoto('photo-order', null)
  await waitFor(() => b.board.useAllOrders()[0]?.photo_path === null)
  assert.equal(api.photos.size, 0)
  api.state.profiles[0].role = 'operator'; api.emit()
  await waitFor(() => a.board.useOnlineConnection().profile.role === 'operator')
  await assert.rejects(() => a.board.saveOrderPhoto('photo-order', { type: 'image/png', size: 100 }), /tidak dapat mengubah foto/)
})

test('failed photo links clean orphan uploads, lost responses preserve committed photos, and deletion removes files', async () => {
  const api = backend(), a = device(api.client)
  a.board.useOnlineConnection()
  await waitFor(() => a.board.useOnlineConnection().state === 'ready')
  await a.board.addOrder({ customerName: 'Cleanup', productionType: 'DTF', meter: 1, orderDate: '2026-09-25', dueDate: '2026-09-26', notes: '' }, 'cleanup-order')
  const rpc = api.client.rpc
  api.client.rpc = async (name, args) => name === 'printex_set_order_photo' ? { error: { message: 'Version conflict', code: '40001' } } : rpc(name, args)
  await assert.rejects(() => a.board.saveOrderPhoto('cleanup-order', { type: 'image/png', size: 100 }), { message: 'Version conflict' })
  assert.equal(api.photos.size, 0)
  api.client.rpc = async (name, args) => {
    const result = await rpc(name, args)
    if (name === 'printex_set_order_photo') throw new Error('Lost response')
    return result
  }
  await assert.rejects(() => a.board.saveOrderPhoto('cleanup-order', { type: 'image/png', size: 100 }), /Lost response/)
  assert.equal(api.photos.size, 1)
  assert.ok(api.photos.has(api.state.orders[0].photo_path))
  api.client.rpc = rpc
  await a.board.refreshOnlineData()
  const from = api.client.storage.from
  api.client.storage.from = () => ({ remove: async () => ({ error: { message: 'Offline' } }) })
  await a.board.deleteOrder('cleanup-order')
  assert.equal(api.state.orders.length, 0)
  assert.equal(api.photos.size, 1)
  api.client.storage.from = from
  await a.board.cleanupOrderPhotos()
  assert.equal(api.photos.size, 0)
})

test('two devices refresh from realtime, never write offline data, reject stage skips',async()=>{
  const api=backend(),a=device(api.client),b=device(api.client)
  a.board.useOnlineConnection();b.board.useOnlineConnection()
  await waitFor(()=>a.board.useOnlineConnection().state==='ready'&&b.board.useOnlineConnection().state==='ready')
  await a.board.addOrder({customerName:'Online',productionType:'DTF',meter:1,orderDate:'2026-09-07',dueDate:'2026-09-08',notes:''},'order-1')
  await waitFor(()=>b.board.useAllOrders().length===1)
  assert.equal(a.writes(),0);assert.equal(b.writes(),0)
  assert.equal(await a.board.moveOrderToStage('order-1','done'),false)
  assert.equal(await a.board.moveOrderToStage('order-1','printing'),true)
  await waitFor(()=>b.board.useAllOrders()[0].board_stage==='printing')
  api.state.orders[0].current_step_id='6';api.state.orders[0].archived_at='2026-09-07T01:00:00Z';api.state.orders[0].delivery_method='pickup';api.emit()
  await waitFor(()=>b.board.useProductionOrders()[0]?.board_stage==='archive')
  api.state.orders[0].archive_finalized_at='2026-09-08T01:00:00Z';api.emit()
  await waitFor(()=>b.board.useProductionOrders().length===0)
  assert.equal(b.board.useAllOrders().length,1)
  a.events.offline()
  assert.equal(a.board.useOnlineConnection().state,'error')
  await assert.rejects(()=>a.board.addOrder({customerName:'Blocked'},'offline-order'),/sinkronisasi/)
  assert.equal(api.state.orders.length,1)
  a.events.online()
  await waitFor(()=>a.board.useOnlineConnection().state==='ready')
  assert.equal(a.writes(),0)
})

test('a live demotion removes create/edit/archive permissions and restricts both move endpoints',async()=>{
  const api=backend(),a=device(api.client)
  a.board.useOnlineConnection()
  await waitFor(()=>a.board.useOnlineConnection().state==='ready')
  const input={customerName:'Operator Test',productionType:'DTF',meter:1,orderDate:'2026-09-07',dueDate:'2026-09-08',notes:''}
  await a.board.addOrder(input,'restricted')
  api.state.profiles[0].role='operator';api.emit()
  await waitFor(()=>a.board.useOnlineConnection().profile.role==='operator')
  for(const attempt of [
    ()=>a.board.addOrder(input,'forged'),()=>a.board.updateOrder('restricted',{...input,spkCode:'forged'}),
    ()=>a.board.deleteOrder('restricted'),()=>a.board.archiveOrder('restricted','pickup'),
  ]) await assert.rejects(attempt,/Operator/)
  assert.equal(await a.board.moveOrderToStage('restricted','design_done'),false)
  assert.equal(a.board.useProductionOrders()[0].board_stage,'spk')
  for(const attempt of [()=>a.board.issueSpk('restricted',input),()=>a.board.setDesignStatus('restricted','process'),()=>a.board.addDesignOrder({customerName:'x',dueDate:'2026-09-08'},'forged')]) await assert.rejects(attempt,/Operator/)
  assert.equal(await a.board.moveOrderToStage('restricted','printing'),true)
  assert.equal(await a.board.moveOrderToStage('restricted','done'),true) // DTF skip remains available.
  assert.equal(await a.board.moveOrderToStage('restricted','archive'),false)
  assert.equal(await a.board.moveOrderToStage('restricted','press'),true)
  assert.equal(api.state.orders.length,1)
  assert.equal(a.writes(),0)
})

test('a design order goes through its statuses, payment and the SPK under one code',async()=>{
  const api=backend(),a=device(api.client),calls=[]
  const rpc=api.client.rpc
  api.client.rpc=(name,args)=>{if(name==='printex_mutate_order')calls.push([args.p_action,JSON.parse(JSON.stringify(args.p_data))]);return rpc(name,args)}
  a.board.useOnlineConnection()
  await waitFor(()=>a.board.useOnlineConnection().state==='ready')
  const row=()=>a.board.useAllOrders()[0]
  await a.board.addDesignOrder({customerName:'Sinar',dueDate:'2026-09-08'},'design-1')
  assert.deepEqual([row().board_stage,row().design_status,row().production_type],['design','incoming',''])
  for(const status of ['process','review','revision']){await a.board.setDesignStatus('design-1',status);assert.equal(row().design_status,status)}
  assert.equal(await a.board.moveOrderToStage('design-1','spk'),false,'Payment cannot be skipped')
  assert.equal(await a.board.moveOrderToStage('design-1','design_done'),true)
  assert.equal(await a.board.moveOrderToStage('design-1','design','review'),true)
  assert.equal(row().design_status,'review')
  await a.board.moveOrderToStage('design-1','design_done')
  await a.board.updateDesignOrder('design-1',{customerName:'Sinar Jaya',dueDate:'2026-09-09'}).catch(()=>{})
  assert.deepEqual(calls.at(-1),['edit',{customerName:'Sinar Jaya',dueDate:'2026-09-09'}])
  api.state.orders[0].current_step_id='1';await a.board.refreshOnlineData()
  const code=row().spk_code
  await a.board.issueSpk('design-1',{customerName:'Sinar Jaya',productionType:'DTF',meter:4,orderDate:'2026-09-07',dueDate:'2026-09-09',notes:''})
  assert.deepEqual([row().board_stage,row().spk_code,row().production_type,row().meter],['spk',code,'DTF',4])
  assert.deepEqual(calls[0],['create',{customerName:'Sinar',dueDate:'2026-09-08',design:true}])
})

test('a database without the new flow still reads and moves orders, and names the file to run for the rest',async()=>{
  const api=backend()
  api.state.production_steps=['ORDER_IN','DESIGN','DESIGN_DONE','PRINTING','PRESS','DONE','ARCHIVE'].map((code,index)=>({id:'old-'+index,code}))
  const order=(id,step)=>({id,spk_code:id,customer_id:'customer',current_step_id:'old-'+step,production_type:'DTF',meter:1,order_date:'2026-09-07',due_at:'2026-09-08',created_at:'2026-09-07T00:00:00Z',version:1})
  api.state.orders.push(order('waiting',0),order('paid',2),order('printed',3))
  const rpc=api.client.rpc,moves=[]
  api.client.rpc=(name,args)=>{
    if(name==='printex_online_status')return Promise.resolve({data:{schema_version:11,realtime_tables:Object.keys(api.state)}})
    if(name==='printex_mutate_order'){moves.push(args.p_data.code);return Promise.resolve({data:args.p_order_id})}
    return rpc(name,args)
  }
  const a=device(api.client)
  a.board.useOnlineConnection()
  await waitFor(()=>a.board.useOnlineConnection().state==='ready')
  assert.equal(a.board.useOnlineConnection().outdated,true)
  assert.deepEqual(Array.from(a.board.useAllOrders(),row=>[row.id,row.board_stage,row.design_status]).sort(),[['paid','design_done','incoming'],['printed','printing','incoming'],['waiting','design','incoming']])
  assert.equal(await a.board.moveOrderToStage('printed','press'),true)
  assert.deepEqual(moves,['PRESS'])
  for(const attempt of [()=>a.board.addDesignOrder({customerName:'x',dueDate:'2026-09-08'}),()=>a.board.addOrder({customerName:'x'}),()=>a.board.moveOrderToStage('paid','spk'),()=>a.board.setDesignStatus('waiting','process')]) await assert.rejects(attempt,/19_alur_pra_produksi\.sql/)
  assert.deepEqual(moves,['PRESS'])
})

test('old database permissions never enable the new UI',async()=>{
  const api=backend()
  const rpc=api.client.rpc
  api.client.rpc=(name,args)=>name==='printex_online_status'?Promise.resolve({data:{schema_version:7,realtime_tables:Object.keys(api.state)}}):rpc(name,args)
  const a=device(api.client)
  a.board.useOnlineConnection()
  await waitFor(()=>a.board.useOnlineConnection().state==='error')
  assert.match(a.board.useOnlineConnection().error,/19_alur_pra_produksi.sql/)
  await assert.rejects(()=>a.board.addOrder({},'forged'),/sinkronisasi/)
  assert.equal(api.state.orders.length,0)
})

test('a database still on the multi-branch schema explains the rebuild instead of a login error',async()=>{
  const api=backend()
  const rpc=api.client.rpc
  api.client.rpc=(name,args)=>name==='printex_online_status'?Promise.resolve({data:{schema_version:8,branches_enabled:true,realtime_tables:Object.keys(api.state)}}):rpc(name,args)
  const a=device(api.client)
  a.board.useOnlineConnection()
  await waitFor(()=>a.board.useOnlineConnection().state==='error')
  assert.match(a.board.useOnlineConnection().error,/belum diperbarui.*19_alur_pra_produksi.sql/)
})


test('a burst of realtime notifications shares one snapshot refresh', async () => {
  const api = backend(); let snapshots = 0;
  const from = api.client.from;
  api.client.from = table => { if (table === 'orders') snapshots++; return from(table); };
  const a = device(api.client);
  a.board.useOnlineConnection();
  await waitFor(() => a.board.useOnlineConnection().realtime);
  await a.board.refreshOnlineData();
  snapshots = 0;
  for (let i = 0; i < 20; i++) api.emit();
  await waitFor(() => snapshots > 0);
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(snapshots, 1);
});


test('finalizing archives removes photos and retries failed storage deletion without losing the order', async () => {
  for (const failDelete of [false, true]) {
    const api = backend(), a = device(api.client)
    a.board.useOnlineConnection()
    await waitFor(() => a.board.useOnlineConnection().state === 'ready')
    await a.board.addOrder({ customerName: 'Archive', productionType: 'DTF', meter: 1, orderDate: '2026-09-25', dueDate: '2026-09-26', notes: '' }, 'archive-photo')
    await a.board.saveOrderPhoto('archive-photo', { type: 'image/png', size: 100 })
    api.state.orders[0].current_step_id = '6'
    api.state.orders[0].archived_at = '2026-09-25T11:00:00Z'
    await a.board.refreshOnlineData()
    assert.equal(api.photos.size, 1)
    const from = api.client.storage.from
    if (failDelete) api.client.storage.from = () => ({ remove: async () => ({ error: { message: 'Offline' } }) })
    await a.board.archiveOrder('archive-photo')
    assert.equal(a.board.useProductionOrders().length, 0, 'Off the board as soon as it is saved')
    assert.equal(a.board.useOnlineConnection().busy, false)
    await waitFor(() => a.board.useAllOrders()[0]?.photo_path === null)
    assert.equal(a.board.useAllOrders().length, 1)
    assert.equal(a.board.useProductionOrders().length, 0)
    if (!failDelete) await waitFor(() => api.photos.size === 0)
    assert.equal(api.photos.size, failDelete ? 1 : 0)
    api.client.storage.from = from
    await a.board.cleanupOrderPhotos()
    assert.equal(api.photos.size, 0)
  }
})


test('incremental sync skips unchanged tables and merges edits and deletions',async()=>{
 const api=backend(true),a=device(api.client),reads=[]
 const from=api.client.from
 api.client.from=table=>{reads.push(table);return from(table)}
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 const input={customerName:'Delta',productionType:'DTF',meter:1,orderDate:'2026-09-25',dueDate:'2026-09-26',notes:''}
 await a.board.addOrder(input,'delta')
 reads.length=0
 await a.board.refreshOnlineData()
 assert.deepEqual(reads,['profiles'])
 api.state.orders[0].meter=25
 api.state.orders[0].version++
 reads.length=0
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders()[0].meter,25)
 assert.deepEqual(reads,['profiles','orders'])
 await a.board.deleteOrder('delta')
 assert.equal(a.board.useAllOrders().length,0)
})

test('failed incremental read does not advance cursor and retry recovers changes',async()=>{
 const api=backend(true),a=device(api.client)
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 await a.board.addOrder({customerName:'Retry',productionType:'DTF',meter:1,orderDate:'2026-09-25',dueDate:'2026-09-26',notes:''},'retry')
 api.state.orders[0].meter=42
 const from=api.client.from
 api.client.from=table=>table==='orders'?{select(){throw new Error('Network failed')}}:from(table)
 await assert.rejects(()=>a.board.refreshOnlineData(),/Network/)
 assert.equal(a.board.useOnlineConnection().state,'error')
 api.client.from=from
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders()[0].meter,42)
})

test('initial keyset pagination loads more than 1000 rows without losing boundary rows',async()=>{
 const api=backend(true),a=device(api.client)
 for(let i=0;i<1105;i++) api.state.orders.push({id:String(i).padStart(6,'0'),spk_code:'SPK-'+i,current_step_id:'0',version:1,production_type:'DTF',meter:1})
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 assert.equal(a.board.useAllOrders().length,1105)
 assert.equal(new Set(a.board.useAllOrders().map(row=>row.id)).size,1105)
})

test('incremental updates retain unaffected order objects and history arrays',async()=>{
 const api=backend(true),a=device(api.client)
 for(const id of ['a','b'])api.state.orders.push({id,spk_code:id,current_step_id:'0',version:1,production_type:'DTF',meter:1})
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 await a.board.refreshOnlineData()
 assert.equal(a.board.useOnlineConnection().syncMode,'incremental')
 const initial=a.board.useAllOrders(),history=a.board.useProcessHistory()
 api.state.orders[0].meter=10
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders().find(row=>row.id==='b'),initial.find(row=>row.id==='b'))
 assert.notEqual(a.board.useAllOrders().find(row=>row.id==='a'),initial.find(row=>row.id==='a'))
 assert.equal(a.board.useProcessHistory(),history)
 const orders=a.board.useAllOrders()
 api.state.process_history.push({id:'event-a',order_id:'a',step_id:'0',event_kind:'entered',occurred_at:'2026-10-01T00:00:00Z'})
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders(),orders)
 assert.notEqual(a.board.useProcessHistory(),history)
})
test('incremental capability recovers after migration becomes available without page reload',async()=>{
 const api=backend(true),a=device(api.client),rpc=api.client.rpc
 let installed=false
 api.client.rpc=async(name,args)=>name==='printex_sync_changes'&&!installed?{error:{code:'PGRST202'}}:rpc(name,args)
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 assert.equal(a.board.useOnlineConnection().syncMode,'full')
 installed=true
 await a.board.refreshOnlineData()
 assert.equal(a.board.useOnlineConnection().syncMode,'incremental')
 const orders=a.board.useAllOrders()
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders(),orders)
})


test('saved reports and settings avoid raw snapshots; returning to board restores live data',async()=>{
 const api=backend(true,true,true)
 api.state.orders.push({id:'active',spk_code:'ACTIVE',current_step_id:'0',version:1,production_type:'DTF',meter:1,order_date:'2026-10-02'})
 let scopedReads=0
 const original=api.client.rpc.bind(api.client)
 api.client.rpc=(name,args)=>{if(name==='printex_scoped_snapshot')scopedReads++;return original(name,args)}
 const a=device(api.client)
 a.board.selectDataView(true)
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 assert.equal(a.board.useOnlineConnection().reportSummariesEnabled,true)
 assert.equal(scopedReads,0)
 assert.equal(a.board.useAllOrders().length,0)
 await a.board.refreshOnlineData()
 assert.equal(scopedReads,0)
 a.board.selectDataView(false)
 await waitFor(()=>!a.board.useOnlineConnection().dataLoading)
 assert.equal(a.board.useAllOrders()[0].spk_code,'ACTIVE')
 assert.equal(scopedReads,1)
 // The rows stay for the next page: a visit to a report costs no reload and never hides the board again.
 const orders=a.board.useAllOrders()
 a.board.selectDataView(true)
 assert.equal(a.board.useOnlineConnection().dataLoading,false)
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders(),orders)
 api.state.orders[0].meter=7
 a.board.selectDataView(false)
 assert.equal(a.board.useOnlineConnection().dataLoading,false)
 await waitFor(()=>a.board.useAllOrders()[0].meter===7)
 assert.equal(a.board.useOnlineConnection().syncMode,'incremental')
 // Another role must not keep rows it was not given itself.
 a.board.selectDataView(true)
 api.state.profiles[0]={...api.state.profiles[0],role:'operator'}
 await a.board.refreshOnlineData()
 assert.equal(a.board.useAllOrders().length,0)
})

test('switching pages reuses the loaded rows; only an old archive or an earlier period is fetched',async()=>{
 const api=backend(true,true,true),reads=[]
 const now=new Date().toISOString()
 api.state.orders.push({id:'active',spk_code:'ACTIVE',current_step_id:'0',version:1,production_type:'DTF',meter:1,order_date:now.slice(0,10)})
 for(const id of ['old','older'])api.state.orders.push({id,spk_code:id,current_step_id:'6',version:1,production_type:'DTF',meter:1,order_date:'2020-01-01',archived_at:'2020-01-02T00:00:00Z',archive_finalized_at:'2020-01-02T00:00:00Z'})
 const rpc=api.client.rpc.bind(api.client)
 let hold
 api.client.rpc=async(name,args)=>{const result=await rpc(name,args);if(name==='printex_scoped_snapshot'){reads.push(args);await hold}return result}
 const a=device(api.client),pending=()=>a.board.useOnlineConnection().dataLoading===true
 a.board.useOnlineConnection()
 await waitFor(()=>a.board.useOnlineConnection().state==='ready')
 await a.board.refreshOnlineData()
 assert.equal(reads.length,1)
 const {start,end}=a.board.useOnlineConnection().dataRange
 assert.equal((Date.parse(end)-Date.parse(start))/86400000,6)
 // The dashboard period and the details of a loaded order.
 a.board.useDataRange(start,end)
 a.board.selectDataOrder('active')
 await new Promise(resolve=>setTimeout(resolve,10))
 assert.equal(pending(),false)
 await a.board.refreshOnlineData()
 assert.equal(reads.length,1)
 // An old archive opened while another load is under way still arrives.
 let release;hold=new Promise(resolve=>{release=resolve})
 a.board.useDataRange('2021-01-01',end,true)
 await waitFor(()=>reads.length===2)
 assert.equal(pending(),false,'A background period leaves the page usable')
 a.board.selectDataOrder('old')
 assert.equal(pending(),true)
 hold=undefined;release()
 await waitFor(()=>!pending())
 assert.ok(a.board.useAllOrders().some(order=>order.id==='old'))
 a.board.selectDataOrder(null)
 hold=new Promise(resolve=>{release=resolve})
 a.board.useDataRange('2019-01-01',end)
 await waitFor(pending)
 hold=undefined;release()
 await waitFor(()=>!pending())
 assert.equal(a.board.useAllOrders().length,3)
})

test('archiving and deleting finish on the save itself; a reload already under way cannot bring the order back', async () => {
  for (const action of ['archiveOrder', 'deleteOrder']) {
    const api = backend(false, true), a = device(api.client)
    a.board.useOnlineConnection()
    await waitFor(() => a.board.useOnlineConnection().state === 'ready')
    await a.board.addOrder({ customerName: 'Leaving', productionType: 'DTF', meter: 1, orderDate: '2026-09-25', dueDate: '2026-09-26', notes: '' }, 'leaving')
    api.state.orders[0].current_step_id = '6'
    api.state.orders[0].archived_at = '2026-09-25T11:00:00Z'
    await a.board.refreshOnlineData()
    assert.equal(a.board.useProductionOrders().length, 1)
    // The rows are read before the save but arrive after it, as on a slow connection.
    const rpc = api.client.rpc, late = []
    let read = 0
    api.client.rpc = async (name, args) => {
      const result = await rpc(name, args)
      if (name === 'printex_scoped_snapshot') { read++; if (read === 1) await new Promise(resolve => late.push(resolve)) }
      return result
    }
    const reload = a.board.refreshOnlineData()
    await waitFor(() => late.length === 1)
    await a.board[action]('leaving')
    assert.equal(a.board.useProductionOrders().length, 0)
    assert.equal(a.board.useOnlineConnection().busy, false, 'The next order can be saved right away')
    api.client.rpc = async (name, args) => {
      if (name === 'printex_scoped_snapshot') assert.equal(a.board.useProductionOrders().length, 0, 'The late rows were dropped')
      return rpc(name, args)
    }
    late[0]()
    await reload
    assert.equal(a.board.useProductionOrders().length, 0)
  }
})

test('a refusal from the database is shown as it is; only missing rights mean an expired session', () => {
  const { errorMessage } = device(backend().client).board
  const refused = message => errorMessage({ code: '42501', message })
  assert.equal(refused('Operator hanya dapat memindahkan order antara Penerbitan SPK, Sublim, Press, dan Order Selesai'), 'Operator hanya dapat memindahkan order antara Penerbitan SPK, Sublim, Press, dan Order Selesai')
  assert.equal(refused('Akun belum diberi akses oleh admin'), 'Akun belum diberi akses oleh admin')
  for (const message of ['permission denied for function printex_mutate_order', 'permission denied for table profiles', 'new row violates row-level security policy for table "orders"']) assert.match(refused(message), /Sesi login telah berakhir/)
  assert.match(errorMessage({ code: 'PGRST301', message: 'JWT expired' }), /Sesi login telah berakhir/)
})

test('after a conflict the newer order is fetched, so the second try is saved', async () => {
  const api = backend(), a = device(api.client)
  a.board.useOnlineConnection()
  await waitFor(() => a.board.useOnlineConnection().state === 'ready')
  await a.board.addOrder({ customerName: 'Bentrok', productionType: 'DTF', meter: 1, orderDate: '2026-09-25', dueDate: '2026-09-26', notes: '' }, 'conflict')
  // Another computer changed it, and no realtime message arrived.
  api.state.orders[0].version++
  await assert.rejects(() => a.board.moveOrderToStage('conflict', 'printing'), { message: 'Order sudah diubah perangkat lain' })
  for (let i = 0; i < 300 && a.board.useAllOrders()[0].version !== api.state.orders[0].version; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(await a.board.moveOrderToStage('conflict', 'printing'), true)
})

test('Selesai sends an order to the stage after it; DTF skips Proses Press', () => {
  const { stageAfter, canMoveOrder } = device(backend().client).board
  assert.equal(stageAfter('design', ''), 'design_done')
  assert.equal(stageAfter('printing', 'Batik'), 'press')
  assert.equal(stageAfter('printing', 'DTF'), 'done')
  assert.equal(stageAfter('press', 'Batik'), 'done')
  for (const [stage, type] of [['design', ''], ['printing', 'Batik'], ['printing', 'DTF'], ['press', 'Batik']]) assert.ok(canMoveOrder(stage, stageAfter(stage, type), type))
})
