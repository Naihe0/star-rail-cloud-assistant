import { homedir } from 'node:os'
import { join } from 'node:path'
import { readdir,readFile,mkdir,writeFile,unlink,stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { atomicJSON,readJSON } from './settings.mjs'
import { desktop,lab } from './suite.mjs'

// Scheduling is owned by Codex. Display only a status count for this plugin.
// No prompts, automation IDs, file locations or unrelated job names leave the host.
export async function schedules(base=process.env.CODEX_HOME||join(homedir(),'.codex')){
  const root=join(base,'automations')
  const summary={active:0,paused:0,linked:0}
  try{
    for(const d of await readdir(root,{withFileTypes:true})){
      if(!d.isDirectory())continue
      const file=join(root,d.name,'automation.toml')
      const data=await stat(file).catch(()=>null)
      if(!data?.isFile()||data.size>512000)continue
      const body=await readFile(file,'utf8')
      const title=body.match(/^name\s*=\s*["'](.*)["']\s*$/m)?.[1]
      if(!/星轨助手|星穹铁道|star[- ]rail/i.test(title??''))continue
      const status=body.match(/^status\s*=\s*["'](ACTIVE|PAUSED)["']/m)?.[1]
      if(!status)continue
      summary[status.toLowerCase()]++
      if(/star-rail@star-rail-tools|star-rail:daily|star-rail-tools\/star-rail/.test(body))summary.linked++
    }
    return summary
  }catch(e){return e.code==='ENOENT'?summary:{unavailable:true}}
}
const log=home=>join(home,'operation.json')
const lock=home=>join(home,'operation.lock')
async function live(home){
  const marker=await readJSON(lock(home)).catch(()=>null)
  if(!marker)return false
  try{process.kill(marker.pid,0);return true}catch(e){return e.code!=='ESRCH'}
}
export async function latest(home){
  const item=await readJSON(log(home)).catch(()=>null)
  if(item?.state==='running'&&!await live(home))return {...item,state:'interrupted'}
  return item
}
export async function operate(type,args,home,background=false){
  if(!['lab','desktop'].includes(type))throw Error('unknown-component')
  const id=randomUUID(),file=lock(home)
  await mkdir(home,{recursive:true,mode:0o700})
  const prior=await stat(file).catch(()=>null)
  if(prior&&prior.mtimeMs<Date.now()-10000&&!await live(home))await unlink(file).catch(()=>{})
  try{await writeFile(file,JSON.stringify({id,pid:process.pid}),{flag:'wx',mode:0o600})}
  catch(e){if(e.code==='EEXIST')throw Error('component-busy');throw e}
  const initial={type,action:args.action,started:Date.now(),state:'running'}
  const work=async()=>{
    try{
      await atomicJSON(log(home),initial)
      const result=type==='lab'?await lab(args,home):await desktop(args.action,home)
      const summary={...initial,result,state:'done',updated:Date.now()}
      await atomicJSON(log(home),summary)
      return summary
    }catch(e){
      const error=/^[a-z][a-z-]{1,56}$/.test(e.message)?e.message:'component-failed'
      await atomicJSON(log(home),{...initial,state:'failed',error,updated:Date.now()})
      throw Error(error,{cause:e})
    }finally{if((await readJSON(file).catch(()=>null))?.id===id)await unlink(file)}
  }
  if(!background)return work()
  work().catch(()=>{})
  return initial
}
