import { createHash,randomUUID } from 'node:crypto'
import { mkdir,unlink,writeFile,stat,rename } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { dataHome,readJSON,atomicJSON,getPreferences } from './settings.mjs'

const completed=new Set(['finished','stopped'])
const active=j=>!completed.has(j.status)
const kinds=new Set(['relic','ornament','calyx'])
export const goals=['inspect','daily','stage','du','simulated','currency','weekly','events','adventure','companion','story']
export const playable=['du','simulated','currency','weekly','events','adventure','companion','story']
const count=n=>Number.isSafeInteger(n)&&n>=0
const validId=id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id)
const protect=(ok,code)=>{if(!ok)throw Error(code)}
const digest=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const target=(state,id)=>{
  const j=state.jobs.find(j=>j.id===id)
  protect(validId(id)&&j,'unknown-job')
  return j
}
const summary=j=>j&&({
  id:j.id,goal:j.goal,status:j.status,created:j.created,updated:j.updated,
  budget:j.budget,kinds:j.kinds,spent:j.spent,pending:j.pending?{kind:j.pending.kind,cost:j.pending.cost,runs:j.pending.runs}:null,
  available:j.budget-j.spent-(j.pending?.cost??0),activity:j.activity,claimedTiers:j.claimedTiers,
  jade:j.jade,receipts:j.receipts.length,batches:j.batches,reason:j.reason,
  ...(j.usage?{usage:j.usage}:{}),...(j.rooms!=null?{rooms:j.rooms}:{}),
})
const load=async home=>{
  try{
    const state=await readJSON(join(home,'jobs.json'))
    protect(state?.format===1&&Array.isArray(state.jobs)&&state.jobs.filter(active).length<=1,'invalid-job-store')
    return state
  }catch(e){if(e.code==='ENOENT')return {format:1,jobs:[]};throw e}
}

// Multiple Codex conversations, the panel and Chrome share one small journal.
// Readers see a complete file. Writers serialize via an exclusive short lease.
async function change(home,work) {
  await mkdir(home,{recursive:true,mode:0o700})
  const lock=join(home,'jobs.lock'),owner=randomUUID()
  for(let i=0;;i++){
    try{await writeFile(lock,JSON.stringify(owner),{flag:'wx',mode:0o600});break}
    catch(e){
      if(e.code!=='EEXIST'||i>=60)throw e
      if(i===5){
        const old=await stat(lock).catch(()=>null)
        if(old&&Date.now()-old.mtimeMs>120000){
          const orphan=lock+'.'+owner
          try{await rename(lock,orphan);await unlink(orphan)}catch(e){if(e.code!=='ENOENT')throw e}
        }
      }
      await sleep(25)
    }
  }
  try{
    const state=await load(home)
    const result=work(state)
    protect(await readJSON(lock)===owner,'lease-lost')
    await atomicJSON(join(home,'jobs.json'),state)
    return result
  }finally{
    if(await readJSON(lock).catch(()=>null)===owner)await unlink(lock)
  }
}

export async function planJob({goal='inspect',budget=0,kinds:requested}={},home=dataHome()){
  protect(goals.includes(goal)&&count(budget)&&budget%10===0&&
    (['daily','stage'].includes(goal)||budget===0)&&(goal!=='stage'||budget>0),'invalid-job-plan')
  const choices=requested??(await getPreferences(home)).profile.preferredStageKinds
  protect(Array.isArray(choices)&&choices.every(x=>kinds.has(x))&&new Set(choices).size===choices.length,'invalid-job-kinds')
  protect(!budget||choices.some(x=>budget>=(x==='calyx'?10:40)),'choose-authorized-kind')
  return change(home,state=>{
    protect(!state.jobs.some(active),'active-job-exists')
    const now=Date.now()
    const job={id:randomUUID(),goal,budget,kinds:budget?[...choices]:[],created:now,updated:now,status:'queued',
      owner:null,identity:null,pending:null,spent:0,batches:0,activity:null,claimedTiers:null,jade:0,receipts:[],reason:null}
    state.jobs.unshift(job)
    state.jobs.length=Math.min(50,state.jobs.length)
    return summary(job)
  })
}
export async function statusJob(id,home=dataHome()){
  const state=await load(home)
  return summary(id===undefined?state.jobs[0]:target(state,id))??null
}
export async function recentJobs(limit=8,home=dataHome()){
  protect(count(limit)&&limit>0&&limit<=50,'invalid-limit')
  return (await load(home)).jobs.slice(0,limit).map(summary)
}
export async function controlJob(id,action,home=dataHome()){
  return change(home,state=>{
    const job=target(state,id)
    protect(active(job),'terminal-job')
    const next=action==='pause'&&['running','queued'].includes(job.status)?'paused':
      action==='resume'&&job.status==='paused'?'queued':action==='stop'?'stopped':null
    protect(next,'invalid-transition')
    job.status=next
    job.owner=null
    job.updated=Date.now()
    job.reason=action==='resume'?null:'operator'
    return summary(job)
  })
}

// Bind a single verified session. Resume always issues another owner ID.
// User aliases, account IDs, prompts, raw inputs and pictures stay out of the file.
export function jobDriver(id,home=dataHome()){
  protect(validId(id),'invalid-job-id')
  const owner=randomUUID()
  let identity,closed=false,verified=false
  const identify=(sessionId,cycleId)=>{
    protect([sessionId,cycleId].every(v=>typeof v==='string'&&v.trim()&&v.length<180),'unverified-identity')
    return digest(id,sessionId,cycleId)
  }
  const owns=j=>!closed&&!!identity&&j.identity===identity&&j.status==='running'&&j.owner===owner
  const assertOwner=j=>protect(owns(j),'job-inactive')
  // A status query is observational. Only verify() can claim a queued job.
  // Distinguish this connection from another conversation's running job.
  async function status(){
    const j=target(await load(home),id)
    const bound=owns(j)
    const next=bound?(verified?'ready':'verify-frame'):closed||completed.has(j.status)?'closed':
      j.status==='paused'?'paused':identity?'reconnect':j.status==='queued'?'verify-frame':'in-use'
    return {...summary(j),bound,next}
  }
  const update=fn=>change(home,state=>{
    const j=target(state,id)
    assertOwner(j)
    fn(j)
    j.updated=Date.now()
    return summary(j)
  })
  async function verify(evidence){
    verified=false
    const {sessionId,cycleId,auth,blocker,screenVerified}=evidence??{}
    if(['expired','captcha','remoteLogin'].includes(auth)){
      await change(home,state=>{
        const j=target(state,id)
        if(active(j)&&(j.owner===owner||(!identity&&!j.owner&&j.status==='queued'))){
          j.status='stopped';j.owner=null;j.reason='login';j.updated=Date.now()
        }
      })
      closed=true
      return
    }
    if(auth!=='ready'||blocker!=='none'||screenVerified!==true)return
    const key=identify(sessionId,cycleId)
    if(identity){
      assertOwner(target(await load(home),id))
      protect(key===identity,'identity-changed')
      verified=true
      return
    }
    await change(home,state=>{
      const j=target(state,id)
      protect(!closed&&j.status==='queued'&&!j.owner,'job-inactive')
      protect(!j.identity||j.identity===key,'identity-changed')
      j.identity=key;j.owner=owner;j.status='running';j.updated=Date.now()
    })
    identity=key
    verified=true
  }
  async function guard(permission='read'){
    const j=target(await load(home),id)
    assertOwner(j)
    protect(verified,'verify-frame')
    if(permission==='claims')protect(j.goal==='daily'&&!j.pending,'claims-not-allowed')
    else if(permission==='stage')protect(j.budget>0&&['daily','stage'].includes(j.goal)&&j.pending,'stage-not-reserved')
    else if(playable.includes(permission))protect(j.goal===permission&&!j.pending,'wrong-play-mode')
    else protect(permission==='read','input-not-allowed')
    return summary(j)
  }
  async function reserve({phase,stageId,kind,cost,runs,sessionId,cycleId,batchId}){
    protect(verified&&identity===identify(sessionId,cycleId)&&validId(batchId),'batch-identity')
    const key=digest(id,batchId,stageId,kind,runs,cost)
    return update(j=>{
      protect(j.kinds.includes(kind)&&['daily','stage'].includes(j.goal)&&count(runs)&&runs>0&&cost===runs*(kind==='calyx'?10:40),'stage-not-allowed')
      if(phase==='setup'){
        protect(!j.pending&&j.spent+cost<=j.budget,'budget-or-pending')
        j.pending={key,kind,cost,runs,phase}
      }else{
        protect(j.pending?.key===key&&(phase==='party'&&j.pending.phase==='setup'||
          phase==='encounter'&&j.pending.phase==='party'),'batch-mismatch')
        j.pending.phase=phase
      }
    })
  }
  const settle=({before,after,regenerated=0,victory}={})=>update(j=>{
    protect(j.pending&&victory===true&&[before,after,regenerated].every(count)&&before>=j.pending.cost&&
      before+regenerated-after===j.pending.cost,'balance-or-receipt-mismatch')
    j.spent+=j.pending.cost;j.batches++;j.pending=null
  })
  const progress=({activity,claimedTiers}={})=>update(j=>{
    protect(['inspect','daily','stage'].includes(j.goal),'wrong-play-mode')
    protect(count(activity)&&activity<=500&&activity%100===0&&count(claimedTiers)&&
      claimedTiers<=activity/100&&claimedTiers>=(j.claimedTiers??0)&&activity>=(j.activity??0),'invalid-progress')
    j.activity=activity;j.claimedTiers=claimedTiers
  })
  const receipt=({source,jade,capturedAt})=>update(j=>{
    protect(j.goal==='daily'&&count(capturedAt)&&capturedAt>0&&capturedAt<=Date.now()&&
      ((source==='assignment'&&jade===null)||(source==='expressSupply'&&jade===90)||
      (source==='activityTier'&&count(jade)&&jade>0&&jade<=60)),'invalid-receipt')
    if(j.receipts.some(r=>r.capturedAt===capturedAt))return
    const sum=j.receipts.filter(r=>r.source===source).reduce((n,r)=>n+(r.jade??0),0)
    protect(sum+(jade??0)<=(source==='expressSupply'?90:60)&&j.receipts.length<24,'duplicate-receipt')
    j.receipts.push({source,jade,capturedAt});j.jade+=jade??0
  })
  async function finish(){
    const s=await update(j=>{
      protect(!j.pending,'unsettled-batch')
      j.status='finished';j.owner=null;j.reason=null
    })
    closed=true
    return s
  }
  async function detach(){
    if(identity&&!closed)await change(home,state=>{
      const j=target(state,id)
      if(j.status==='running'&&j.owner===owner){
        j.status='paused';j.owner=null;j.reason='disconnected';j.updated=Date.now()
      }
    })
    closed=true
  }
  // A session reports deltas from successful inference, never inferred clicks or rewards.
  const prior={}
  const recordUsage=(usage,rooms=0)=>update(j=>{
    protect(count(rooms)&&(!rooms||j.goal==='du'),'invalid-room-count')
    if(rooms)j.rooms=(j.rooms??0)+rooms
    j.usage??={}
    for(const key of ['screen','ui','du']){
      const {calls,status}=usage[key]
      protect(count(calls)&&calls>=(prior[key]??0)&&['ready','idle','off','unavailable'].includes(status),'invalid-model-usage')
      j.usage[key]={calls:(j.usage[key]?.calls??0)+calls-(prior[key]??0),status}
      prior[key]=calls
    }
  })
  return {verify,status,guard,reserve,settle,progress,receipt,finish,detach,recordUsage}
}
