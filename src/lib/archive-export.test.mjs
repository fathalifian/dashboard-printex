import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import ExcelJS from 'exceljs'
const modules={}
function load(name){
  if(modules[name])return modules[name]
  const exports={};modules[name]=exports
  const source=readFileSync(new URL(name+'.ts',import.meta.url),'utf8')
  new Function('exports','require',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(exports,load)
  return exports
}
const {archiveRecords}=load('./archive-export')
const {buildArchiveWorkbook}=load('./archive-xlsx')
const {transitionEvents}=load('./process-metrics')
const order={id:'a',spk_code:'SPK-1',customer:{name:'Bu Nisa'},production_type:'Sublim',meter:12.5,paper_width:'1.6',customer_type:'priority',
  order_date:'2026-10-19',due_at:'2026-10-20',archive:{archivedAt:'2026-10-19T09:00:00Z',deliveryMethod:'pickup',finalizedAt:'2026-10-19T10:00:00Z'}}
const at=hours=>new Date(Date.parse('2026-10-19T00:00:00Z')+hours*3600000).toISOString()
const move=(from,to,hours)=>transitionEvents(order,from,to,at(hours))
const HOUR=3600000
const history=[...move(null,'design',0),...move('design','design_done',2),
  ...move('design_done','spk',2.5),...move('spk','printing',3),...move('printing','spk',4),...move('spk','printing',5),
  ...move('printing','press',6),...move('press','done',8)]

test('records hold order data, first entry per stage, durations with revisits and one trail row per stage visit',()=>{
  const {summaries:[row],visits}=archiveRecords([order],history)
  assert.deepEqual([row.spk,row.customer,row.meter,row.paperWidth,row.priority,row.delivery,row.returns],['SPK-1','Bu Nisa',12.5,1.6,true,'Diambil',1])
  assert.equal(row.entries.printing,at(3),'First entry, not the revisit')
  assert.deepEqual(row.durations,{design:2*HOUR,design_done:HOUR/2,spk:1.5*HOUR,printing:2*HOUR,press:2*HOUR})
  assert.equal(row.productionMilliseconds,8*HOUR,'Design entry to Done')
  assert.equal(row.totalMilliseconds,9*HOUR,'Order in to received')
  assert.deepEqual(visits.map(v=>v.stage),['Desain','Menunggu Pembayaran','Penerbitan SPK','Cetak','Penerbitan SPK','Cetak','Press','Order Selesai','Diterima Customer'])
  assert.equal(visits[3].returned,true,'The first print visit ended by returning to Penerbitan SPK')
  assert.equal(visits[7].milliseconds,HOUR,'Done until received')
  assert.equal(visits.at(-1).leftAt,null)
})

test('design stages stay empty for a direct DTF order',()=>{
  const dtf={...order,production_type:'DTF',paper_width:0.6,customer_type:'regular',archive:{...order.archive,deliveryMethod:'received'}}
  const {summaries:[row]}=archiveRecords([dtf],[...move(null,'spk',0),...move('spk','printing',2),...move('printing','done',3)])
  assert.deepEqual([row.entries.design,row.entries.press,row.durations.design,row.durations.press,row.delivery],[null,null,null,null,'Diterima'])
  assert.equal(row.totalMilliseconds,9*HOUR,'Counted from Penerbitan SPK')
})

test('the workbook has formatted summary, trail and notes sheets with Jakarta times and real durations',async()=>{
  const buffer=await buildArchiveWorkbook(ExcelJS,archiveRecords([order],history),{start:'2026-10-01',end:'2026-10-19'})
  const book=new ExcelJS.Workbook();await book.xlsx.load(buffer)
  assert.deepEqual(book.worksheets.map(s=>s.name),['Ringkasan Order','Jejak Proses','Keterangan'])
  const summary=book.getWorksheet('Ringkasan Order')
  const headers=summary.getRow(4).values.slice(1)
  const cell=name=>summary.getRow(5).getCell(headers.indexOf(name)+1)
  assert.equal(cell('SPK').value,'SPK-1')
  assert.equal(cell('Meter').value,12.5)
  assert.equal(cell('Desain').value.toISOString(),'2026-10-19T07:00:00.000Z','UTC midnight is 07:00 WIB')
  assert.equal(cell('Desain').numFmt,'dd/mm/yyyy hh:mm')
  assert.equal(cell('Cetak (jam:mnt)').value.toISOString(),'1899-12-30T02:00:00.000Z','2 hours stored as an Excel duration')
  assert.equal(cell('Cetak (jam:mnt)').numFmt,'[h]:mm')
  assert.equal(summary.getRow(6).getCell(5).value.formula,'SUM(E5:E5)')
  assert.equal(summary.views[0].state,'frozen')
  assert.ok(summary.autoFilter)
  const trail=book.getWorksheet('Jejak Proses')
  assert.equal(trail.getRow(8).getCell(8).value,'Dikembalikan ke tahap sebelumnya')
  assert.equal(trail.rowCount,4+9)
})
