import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp,rm,readFile,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { jobDriver,planJob,statusJob,controlJob,recentJobs } from '../plugins/star-rail/lib/jobs.mjs'
import { callTool } from '../plugins/star-rail/lib/tools.mjs'
const homeFor=async t=>{
  const home=await mkdtemp(join(tmpdir(),'rail-jobs-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  return home
}
const plan={goal:'daily',budget:40,kinds:['relic','ornament']}
const evidence={auth:'ready',blocker:'none',screenVerified:true,sessionId:'local-nickname',cycleId:'test-cycle'}
const batch={...evidence,batchId:randomUUID(),phase:'setup',stageId:'secret-stage',runs:1,cost:40,kind:'relic'}
test('early status never claims a queued job or confuses its owner with another chat',async t=>{
  const home=await homeFor(t)
  const planState=await planJob(plan,home)
  const {id}=planState
  const first=jobDriver(id,home),second=jobDriver(id,home)
  assert.deepEqual(await first.status(),{...planState,bound:false,next:'verify-frame'})
  await first.verify({...evidence,screenVerified:false})
  assert.deepEqual(await first.status(),{...planState,bound:false,next:'verify-frame'})
  await assert.rejects(()=>first.guard('claims'))
  await assert.rejects(()=>first.reserve(batch))
  await second.verify(evidence)
  assert.equal((await first.status()).next,'in-use')
  assert.equal((await first.status()).bound,false)
  assert.equal((await second.status()).next,'ready')
  await second.verify({...evidence,blocker:'unknown'})
  assert.equal((await second.status()).next,'verify-frame')
  await assert.rejects(()=>second.guard('claims'),/verify-frame/)
  await assert.rejects(()=>second.reserve(batch))
  await second.verify(evidence)
  assert.equal((await second.status()).next,'ready')
  await controlJob(id,'pause',home)
  assert.equal((await second.status()).next,'paused')
  await controlJob(id,'resume',home)
  assert.equal((await second.status()).next,'reconnect')
  await first.verify(evidence)
  assert.equal((await first.status()).bound,true)
  await first.finish()
  assert.equal((await first.status()).next,'closed')
  assert.equal((await second.status()).next,'closed')
})
test('one active plan and one bound controller across competing processes',async t=>{
  const home=await homeFor(t)
  const attempts=await Promise.allSettled(Array.from({length:5},()=>planJob(plan,home)))
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1)
  const {id}=await statusJob(undefined,home)
  const a=jobDriver(id,home),b=jobDriver(id,home)
  await a.verify(evidence)
  await assert.rejects(()=>b.verify(evidence),/inactive/)
  assert.equal((await a.guard()).status,'running')
  await controlJob(id,'pause',home)
  await assert.rejects(()=>a.guard('claims'),/inactive/)
  await controlJob(id,'resume',home)
  await assert.rejects(()=>a.verify(evidence),/inactive/)
  await assert.rejects(()=>b.verify({...evidence,cycleId:'tomorrow'}),/identity/)
  await b.verify(evidence)
  await a.detach()
  assert.equal((await b.guard()).status,'running')
  await b.detach()
  assert.equal((await statusJob(id,home)).status,'paused')
  await controlJob(id,'stop',home)
  await assert.rejects(()=>controlJob(id,'resume',home),/terminal/)
})

test('a pending click reserves the budget across disconnects, settlement is single-use',async t=>{
  const home=await homeFor(t)
  const {id}=await planJob(plan,home)
  const a=jobDriver(id,home)
  await a.verify(evidence)
  await assert.rejects(()=>a.guard('stage'))
  await assert.rejects(()=>a.reserve({...batch,kind:'calyx',cost:10}))
  await a.reserve(batch)
  await assert.rejects(()=>a.reserve({...batch,phase:'party',stageId:'other'}))
  await a.reserve({...batch,phase:'party'})
  await assert.rejects(()=>a.reserve({...batch,phase:'party'}))
  await a.detach()
  await controlJob(id,'resume',home)
  const b=jobDriver(id,home)
  await b.verify(evidence)
  assert.equal((await b.guard('stage')).available,0)
  await assert.rejects(()=>b.reserve({...batch,batchId:randomUUID()}))
  await assert.rejects(()=>b.finish(),/unsettled/)
  for(const v of [{before:130,after:91,victory:true},{before:130,after:90,victory:false}]){
    await assert.rejects(()=>b.settle(v))
  }
  const settled={before:130,after:91,regenerated:1,victory:true}
  assert.equal((await b.settle(settled)).spent,40)
  await assert.rejects(()=>b.settle(settled))
  await assert.rejects(()=>b.reserve({...batch,batchId:randomUUID()}))
  const now=Date.now(),r={source:'activityTier',jade:60,capturedAt:now-1}
  await b.receipt(r)
  await b.receipt(r)
  await b.receipt({source:'expressSupply',jade:90,capturedAt:now})
  await b.progress({activity:500,claimedTiers:5})
  await assert.rejects(()=>b.progress({activity:400,claimedTiers:4}))
  await assert.rejects(()=>b.receipt({...r,capturedAt:now-2}))
  assert.equal((await b.finish()).jade,150)
  const raw=await readFile(join(home,'jobs.json'),'utf8')
  for(const text of ['local-nickname','test-cycle','secret-stage',batch.batchId])assert.ok(!raw.includes(text))
  assert.equal((await recentJobs(1,home))[0].batches,1)
  await assert.rejects(()=>b.guard())
})
test('read-only, login failures, malicious arguments and invalid storage fail closed',async t=>{
  const home=await homeFor(t)
  for(const bad of [{...plan,budget:2},{...plan,kinds:['jade']},{...plan,goal:'inspect'},
    {goal:'stage'},{...plan,kinds:['relic','relic']},{...plan,path:'any'},{...plan,budget:-10}])
    await assert.rejects(()=>callTool('rail_plan',bad,home))
  const j=await planJob({},home)
  const d=jobDriver(j.id,home)
  await d.verify(evidence)
  await assert.rejects(()=>d.guard('claims'))
  await assert.rejects(()=>d.reserve(batch))
  await d.verify({auth:'remoteLogin'})
  assert.equal((await statusJob(j.id,home)).status,'stopped')
  await assert.rejects(()=>d.verify(evidence))
  await writeFile(join(home,'jobs.json'),'{')
  await assert.rejects(()=>planJob({},home))
  assert.equal(await readFile(join(home,'jobs.json'),'utf8'),'{')
})

test('actual stdio server negotiates MCP, executes local jobs and rejects unrelated commands',async t=>{
  const home=await homeFor(t)
  const server=fileURLToPath(new URL('../plugins/star-rail/server.mjs',import.meta.url))
  const rpc=(id,method,params={})=>JSON.stringify({jsonrpc:'2.0',id,method,params})
  const input=[rpc(1,'initialize',{protocolVersion:'2025-06-18'}),rpc(undefined,'notifications/initialized'),
    rpc(2,'tools/list'),rpc(3,'tools/call',{name:'rail_plan',arguments:plan}),
    rpc(4,'tools/call',{name:'rail_history'}),rpc(5,'tools/call',{name:'shell'}),
    rpc(6,'tools/call',{name:'rail_control',arguments:{id:'freeform',action:'run'}}),'?',rpc(7,'ping')].join('\n')+'\n'
  const out=spawnSync(process.execPath,[server],{cwd:home,input,encoding:'utf8',env:{...process.env,STAR_RAIL_ASSISTANT_HOME:home}})
  assert.equal(out.status,0,out.stderr)
  const msgs=out.stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s))
  assert.equal(msgs.length,8)
  assert.equal(msgs[0].result.protocolVersion,'2025-06-18')
  assert.ok(msgs[1].result.tools.find(s=>s.name==='rail_status').annotations.readOnlyHint)
  assert.equal(msgs[2].result.structuredContent.job.id,msgs[3].result.structuredContent.history[0].id)
  assert.equal(msgs[4].error.code,-32602)
  assert.equal(msgs[5].result.isError,true)
  assert.equal(msgs[6].error.code,-32700)
  assert.deepEqual(msgs[7].result,{})
})
