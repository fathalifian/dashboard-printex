import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const modules={}
function load(name){
  if(modules[name])return modules[name]
  const exports={};modules[name]=exports
  const source=readFileSync(new URL(name+'.ts',import.meta.url),'utf8')
  new Function('exports','require',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(exports,load)
  return exports
}
const {orderTiming,formatDuration}=load('./process-timing')
const {transitionEvents}=load('./process-metrics')
const base={id:'a',spk_code:'A',customer:{name:'Customer'},created_at:'2026-09-08T00:00:00Z',board_stage:'design',archive:null}
const at=hours=>new Date(Date.parse(base.created_at)+hours*3600000).toISOString()
const move=(from,to,hours)=>transitionEvents(base,from,to,at(hours))
test('production starts at Design and freezes at Done before handover or archive finalization',()=>{
  let events=move(null,'design',0)
  const stages=['design','design_done','spk','printing','press','done','archive']
  for(let i=1;i<stages.length;i++)events.push(...move(stages[i-1],stages[i],i))
  const result=orderTiming({...base,board_stage:'archive',archive:{archivedAt:at(6),finalizedAt:at(20)}},events,Date.parse(at(30)))
  assert.equal(result.totalMilliseconds,5*3600000)
  for(const stage of stages.slice(0,-2))assert.equal(result.stages[stage].milliseconds,3600000)
  assert.equal(result.stages.archive.milliseconds,0)
  assert.equal(result.finished,true)
})
test('a direct SPK order has no design; skipped Press stays absent, elapsed time is attributed only to actual stages',()=>{
  const events=[...move(null,'spk',2),...move('spk','printing',3),...move('printing','done',5)]
  const result=orderTiming({...base,board_stage:'done'},events,Date.parse(at(7)))
  assert.equal(result.totalMilliseconds,3*3600000)
  assert.equal(result.stages.design.visited,false)
  assert.equal(result.stages.press.visited,false)
  assert.equal(result.stages.spk.milliseconds,3600000)
  assert.equal(result.stages.done.milliseconds,0)
  assert.equal(result.stages.done.running,false)
})
test('revisits sum all actual residence intervals without inflating total',()=>{
  const events=[...move(null,'design',1),...move('design','design_done',2),...move('design_done','design',3),...move('design','design_done',5)]
  const result=orderTiming({...base,board_stage:'design_done'},events,Date.parse(at(6)))
  assert.equal(result.stages.design.milliseconds,3*3600000)
  assert.equal(result.stages.design_done.milliseconds,2*3600000)
  assert.equal(result.totalMilliseconds,5*3600000)
  assert.equal(Object.values(result.stages).reduce((sum,s)=>sum+s.milliseconds,0),result.totalMilliseconds)
})
test('duplicate and unordered events do not double duration; missing history is not fabricated',()=>{
  const events=[...move(null,'design',1)]
  const result=orderTiming({...base,board_stage:'design'},[...events,...events].reverse(),Date.parse(at(2)))
  assert.equal(result.stages.design.milliseconds,3600000)
  const missing=orderTiming({...base,board_stage:'printing'},[],Date.parse(at(3)))
  assert.equal(missing.stages.printing.visited,false)
  assert.equal(missing.totalMilliseconds,null)
  assert.equal(formatDuration(90061000),'1 hari 1 jam 1 mnt 1 dtk')
})

test('the first Done freezes totals even after later movement',()=>{
  const events=[...move(null,'design_done',2),...move('design_done','printing',3),...move('printing','done',5),...move('done','press',8),...move('press','done',10)]
  for(const clock of [12,24,72]) {
    const result=orderTiming({...base,board_stage:'done'},events,Date.parse(at(clock)))
    assert.equal(result.totalMilliseconds,3*3600000)
    assert.equal(result.completedAt,at(5))
    assert.equal(result.stages.press.visited,false)
  }
})
test('finished orders missing a start or completion timestamp do not get fabricated totals',()=>{
  assert.equal(orderTiming({...base,board_stage:'done'},move('printing','done',5),Date.parse(at(12))).totalMilliseconds,null)
  assert.equal(orderTiming({...base,board_stage:'done'},move(null,'design',2),Date.parse(at(12))).totalMilliseconds,null)
})
const {workVisits}=load('./process-timing')
const run=(stage,start,end=null)=>({orderId:'a',stage,startedAt:at(start),endedAt:end===null?null:at(end)})
test('waiting runs until Mulai, work runs until the order leaves the stage',()=>{
  const events=[...move(null,'design',1),...move('design','design_done',4),...move('design_done','printing',5)]
  const [design,printing]=workVisits('a',events,[run('design',2,4)],Date.parse(at(8)))
  assert.deepEqual([design.stage,design.waitingMilliseconds,design.workMilliseconds],['design',3600000,2*3600000])
  assert.deepEqual([printing.stage,printing.exitedAt,printing.startedAt,printing.waitingMilliseconds,printing.workMilliseconds],['printing',null,null,3*3600000,0])
  const [,started]=workVisits('a',events,[run('design',2,4),run('printing',6)],Date.parse(at(8)))
  assert.deepEqual([started.waitingMilliseconds,started.workMilliseconds],[3600000,2*3600000])
})
test('payment, SPK and done are never timed; a revisit gets its own waiting and work time',()=>{
  const events=[...move(null,'design',1),...move('design','design_done',2),...move('design_done','design',3),...move('design','design_done',6)]
  const visits=workVisits('a',events,[run('design',1.5,2),run('design',4,6)],Date.parse(at(9)))
  assert.deepEqual(visits.map(v=>[v.stage,v.waitingMilliseconds/3600000,v.workMilliseconds/3600000]),[['design',0.5,0.5],['design',1,2]])
})
test('a design pauses during the customer review: several runs in one visit are added up',()=>{
  const events=move(null,'design',1)
  const at9=Date.parse(at(9))
  const [paused]=workVisits('a',events,[run('design',2,4)],at9)
  assert.deepEqual([paused.running,paused.waitingMilliseconds/3600000,paused.workMilliseconds/3600000],[false,1,2])
  const [revising]=workVisits('a',events,[run('design',8),run('design',2,4)],at9)
  assert.deepEqual([revising.running,revising.waitingMilliseconds/3600000,revising.workMilliseconds/3600000],[true,1,3],'The review from 4 to 8 counts as neither')
})
test('a running order counts as started whatever the clock of the computer or the dates in the history say',()=>{
  const events=[...move(null,'printing',2)]
  const [slow]=workVisits('a',events,[run('printing',5)],Date.parse(at(4)),'printing')
  assert.deepEqual([slow.running,slow.startedAt!==null],[true,true],'This computer is an hour behind the server')
  const [later]=workVisits('a',move(null,'printing',9),[run('printing',5)],Date.parse(at(6)),'printing')
  assert.deepEqual([later.running,later.waitingMilliseconds,later.workMilliseconds],[true,0,0],'The stage was entered in the future')
  const mixed=[...move(null,'printing',9),...move('printing','press',5)]
  const press=runs=>workVisits('a',mixed,runs,Date.parse(at(7)),'press').find(visit=>visit.stage==='press'&&visit.exitedAt===null)
  assert.deepEqual([press([]).startedAt,press([run('press',6)]).workMilliseconds],[null,3600000],'The current stage stays open')
  const [unrecorded]=workVisits('a',[],[run('press',6)],Date.parse(at(7)),'press')
  assert.equal(unrecorded.workMilliseconds,3600000,'Work is shown when the history is missing')
})
