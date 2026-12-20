import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect,compressViewport } from '../plugins/star-rail/cloud.mjs'
import { planJob,controlJob,statusJob } from '../plugins/star-rail/lib/jobs.mjs'
import { mkdtemp,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const plan={sessionId:'one',cycleId:'today',stageId:'stage',kind:'relic',teamPresetId:'roster',runs:1,budget:40}
const stamps={stageId:'stage',kind:'relic',at:[390,245],anchors:[[20,20,50,20],[120,160,32,16]]}
const quote={...stamps,phase:'setup',ordinaryPower:130,selectedRuns:1,quotedCost:40,powerSource:'ordinary',quickRefill:false,doubleRemaining:0}
const makeJPEG=async inverted=>{
  const width=480,height=270,data=new Uint8Array(width*height*4)
  for(let n=0;n<width*height;n++)data.fill((Math.floor(n/6)%2===0)!==inverted?230:13,4*n,4*n+4)
  return compressViewport({width,height,data})
}
const [jpeg,other]=await Promise.all([makeJPEG(false),makeJPEG(true)])
async function mock(t,options={}) {
  const home=await mkdtemp(join(tmpdir(),'rail-stage-'))
  const clicks=[],state={jpeg,ax:'game'}
  const tab={getAXState:()=>state.ax,getScreenshot:()=>state.jpeg,click:point=>{clicks.push(point);if(state.fault)throw Error('lost')}}
  const jobId=options.managed?(await planJob({goal:'daily',budget:40,kinds:['relic']},home)).id:undefined
  const rail=await connect(tab,{home,jobId,verify:ax=>({auth:'ready',screenVerified:true,blocker:'none',width:960,height:540,
    sessionId:ax==='game'?'one':'other',cycleId:'today'}),...options})
  const batch=rail.batch(plan)
  t.after(rail.close)
  t.after(()=>rm(home,{recursive:true,force:true}))
  return {rail,batch,state,clicks,home,jobId}
}

test('reviewed stage uses current click geometry, enforces order and cannot repeat a ticket',async t=>{
  const {batch,clicks}=await mock(t)
  const one=await batch.review()
  assert.equal(one.phase,'setup')
  assert.equal((await batch.submit({...quote,reviewId:one.reviewId})).action,'daily.startStage')
  assert.equal((await batch.submit({...quote,reviewId:one.reviewId})).mode,'agent')
  const party={...stamps,phase:'party',sameQuote:true,teamVerified:true,selectedPresetId:'roster'}
  for(const change of [{teamVerified:false},{selectedPresetId:'unknown'},{quotedCost:80},{quickRefill:true}]){
    assert.equal((await batch.submit({...party,...change,reviewId:(await batch.review()).reviewId})).mode,'agent')
  }
  assert.equal((await batch.submit({...party,reviewId:(await batch.review()).reviewId})).action,'daily.enterStage')
  assert.deepEqual(clicks,[[780,490],[780,490]])
  const contact=await batch.review()
  assert.equal(contact.phase,'encounter')
  assert.equal((await batch.submit({...stamps,phase:'encounter',enemyVerified:true,reviewId:contact.reviewId})).action,'daily.engageEnemy')
  assert.equal((await batch.review()).mode,'agent')
  assert.equal(clicks.length,3)
})

test('budget, source, login, frame changes and unverified controls cannot enter a stage',async t=>{
  const {rail,batch,clicks,state}=await mock(t)
  for(const change of [{runs:2},{kind:'jade'},{budget:39},{stageId:''}])assert.throws(()=>rail.batch({...plan,...change}))
  for(const change of [{selectedRuns:2},{quotedCost:60},{quickRefill:true},{quickRefill:undefined},
    {powerSource:'reserved'},{ordinaryPower:39},{anchors:[]},{stageId:'other'},{at:[10,3]}]){
    assert.equal((await batch.submit({...quote,...change,reviewId:(await batch.review()).reviewId})).mode,'agent')
  }
  const first=await batch.review()
  state.jpeg=other
  assert.equal((await batch.submit({...quote,reviewId:first.reviewId})).reason,'frame-changed')
  const next=await batch.review()
  state.ax='other'
  assert.equal((await batch.submit({...quote,reviewId:next.reviewId})).reason,'unverified')
  state.ax='game'
  const login=await batch.review()
  state.ax='请完成安全验证'
  assert.equal((await batch.submit({...quote,reviewId:login.reviewId})).mode,'stop')
  state.ax='game'
  assert.equal((await rail.batch(plan).review()).mode,'stop')
  assert.deepEqual(clicks,[])
})

test('lost click acknowledgement leaves the reviewed batch closed',async t=>{
  const {batch,clicks,state}=await mock(t)
  const one=await batch.review()
  state.fault=true
  await assert.rejects(()=>batch.submit({...quote,reviewId:one.reviewId}),/lost/)
  assert.equal((await batch.review()).mode,'agent')
  assert.equal(clicks.length,1)
})

test('pause between review and click invalidates the Chrome binding after a resume',async t=>{
  const {batch,home,jobId,clicks,rail}=await mock(t,{managed:true})
  const first=await batch.review()
  assert.equal((await rail.job.status()).status,'running')
  await controlJob(jobId,'pause',home)
  await controlJob(jobId,'resume',home)
  await assert.rejects(()=>batch.submit({...quote,reviewId:first.reviewId}),/job-inactive/)
  assert.equal((await statusJob(jobId,home)).pending,null)
  assert.deepEqual(clicks,[])
})

test('Windows and Mac cold connection can check job.status before the first verified frame',async t=>{
  const {rail,state,clicks}=await mock(t,{managed:true})
  const first=await rail.job.status()
  assert.equal(first.status,'queued')
  assert.equal(first.bound,false)
  assert.equal(first.next,'verify-frame')
  assert.equal(first.pending,null)
  state.ax='game'
  await rail.observe()
  const bound=await rail.job.status()
  assert.equal(bound.id,first.id)
  assert.equal(bound.bound,true)
  assert.equal(bound.status,'running')
  assert.equal(bound.next,'ready')
  assert.deepEqual(clicks,[])
})

test('managed cloud connector records a single quoted batch and verified settlement',async t=>{
  const {batch,home,jobId,clicks,rail}=await mock(t,{managed:true})
  assert.equal(rail.game.start,undefined)
  const r=await batch.review()
  assert.equal((await batch.submit({...quote,reviewId:r.reviewId})).action,'daily.startStage')
  assert.equal((await statusJob(jobId,home)).pending.cost,40)
  const party={...stamps,phase:'party',sameQuote:true,teamVerified:true,selectedPresetId:'roster'}
  assert.equal((await batch.submit({...party,reviewId:(await batch.review()).reviewId})).action,'daily.enterStage')
  await rail.job.settle({before:130,after:90,victory:true})
  const again=rail.batch(plan)
  const next=await again.review()
  await assert.rejects(()=>again.submit({...quote,reviewId:next.reviewId}),/budget-or-pending/)
  assert.equal(clicks.length,2)
  assert.equal((await rail.job.finish()).spent,40)
})
