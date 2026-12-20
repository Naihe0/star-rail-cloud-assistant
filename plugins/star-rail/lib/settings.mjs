import { homedir, platform } from 'node:os'
import { join, resolve, isAbsolute,basename,dirname } from 'node:path'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { readProfile } from '../runtime/engine.mjs'

export const defaults = new URL('../runtime/config/profile.example.json', import.meta.url)
export const manifest = new URL('../plugin.json', import.meta.url)
export async function version() {
  return JSON.parse(await readFile(manifest, 'utf8')).version
}

// Never store private state in the versioned plugin cache. No cwd-dependent paths.
export function deviceHome() {
  const env = globalThis.process?.env
  if (env?.STAR_RAIL_ASSISTANT_HOME) return resolve(env.STAR_RAIL_ASSISTANT_HOME)
  if (platform() === 'win32') return join(env?.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'StarRailAssistant')
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Application Support', 'StarRailAssistant')
  return join(env?.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'star-rail-assistant')
}

// An explicit, paired device preference keeps the panel and the browser in
// the same journal when the latter can only write in its workspace.
export function dataHome() {
  const base=deviceHome()
  if(globalThis.process?.env?.STAR_RAIL_ASSISTANT_HOME)return base
  let pointer
  try{pointer=JSON.parse(readFileSync(join(base,'workspace.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return base;throw Error('invalid-workspace-link')}
  const {directory,id}=pointer
  if(!isAbsolute(directory)||basename(directory)!=='plugin-state'||basename(dirname(directory))!=='.local'||
     !/^[a-f0-9-]{36}$/.test(id))throw Error('invalid-workspace-link')
  try{if(JSON.parse(readFileSync(join(directory,'.rail-home'),'utf8'))===id)return directory}catch{}
  throw Error('workspace-unavailable')
}

export async function linkWorkspace(base=process.cwd()){
  if(process.env.STAR_RAIL_ASSISTANT_HOME)throw Error('explicit-home-active')
  const home=resolve(base,'.local','plugin-state')
  const device=deviceHome()
  const {statusJob}=await import('./jobs.mjs')
  for(const folder of new Set([dataHome(),device,home])){
    const job=await statusJob(undefined,folder)
    if(job&&!['finished','stopped'].includes(job.status))throw Error('active-job-exists')
  }
  await setupWorkspace(home)
  await mkdir(device,{recursive:true,mode:0o700})
  const marker=join(home,'.rail-home')
  let id
  try{id=await readJSON(marker)}catch(e){
    if(e.code!=='ENOENT')throw e
    id=randomUUID()
    await writeFile(marker,JSON.stringify(id),{flag:'wx',mode:0o600})
  }
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('invalid-workspace-link')
  await atomicJSON(join(device,'workspace.json'),{directory:home,id})
  return {linked:dataHome()===home,home}
}

export async function readJSON(file) {
  return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/, ''))
}

export async function atomicJSON(path, value) {
  const tmp = path+'.'+randomUUID()+'.tmp'
  await writeFile(tmp, JSON.stringify(value,null,2)+'\n', { flag:'wx', mode:0o600 })
  try { await rename(tmp,path) }
  finally { await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e}) }
}

// Probe from the browser's own runtime. A successfully installed CLI or MCP
// service can have different write access from the tab-bound environment.
export async function checkStorage(home=dataHome()) {
  if(typeof home!=='string'||!isAbsolute(home))throw Error('absolute-home-required')
  const probe=join(home,'.probe-'+randomUUID())
  let written=false
  try {
    await mkdir(home,{recursive:true,mode:0o700})
    await writeFile(probe,'1',{flag:'wx',mode:0o600})
    written=true
    await unlink(probe)
    return {status:'ready',writable:true}
  }catch(e){
    if(written)await unlink(probe).catch(()=>{})
    const denied=['EACCES','EPERM','EROFS'].includes(e.code)||/sandbox|permission denied|not permitted/i.test(e.message)
    return {status:denied?'restricted':'unavailable',writable:false}
  }
}

export async function setupWorkspace(home) {
  await mkdir(home,{recursive:true,mode:0o700})
  try{await writeFile(join(home,'.gitignore'),'*\n',{flag:'wx',mode:0o600})}
  catch(e){if(e.code!=='EEXIST')throw e}
  return setup(home)
}

export async function setup(home=dataHome()) {
  await mkdir(home,{recursive:true,mode:0o700})
  const file = join(home,'profile.json')
  try {
    await writeFile(file, await readFile(defaults), {flag:'wx',mode:0o600})
  } catch(e) { if(e.code!=='EEXIST') throw e }
  return readProfile(file)
}

export async function getPreferences(home=dataHome()) {
  const file = join(home,'profile.json')
  try { return {file, profile:await readProfile(file),configured:true} }
  catch(e) {
    if(e.code!=='ENOENT')throw e
    return {file:defaults,profile:await readProfile(defaults),configured:false}
  }
}

export async function setKinds(kinds,home=dataHome()) {
  if (!Array.isArray(kinds)||kinds.some(x=>!['relic','ornament','calyx'].includes(x))||
      new Set(kinds).size!==kinds.length) throw Error('invalid-stage-kinds')
  const profile=await setup(home)
  await atomicJSON(join(home,'profile.json'),{...profile, preferredStageKinds:kinds})
  return kinds
}
export async function setBehavior(changes,home=dataHome()){
  if(!changes||!Object.keys(changes).length||Object.keys(changes).some(k=>
      k==='captureTraining'?typeof changes[k]!=='boolean':k!=='duStrategyMode'||!['hybrid','agent','default'].includes(changes[k])))
    throw Error('invalid-behavior')
  const current=await setup(home)
  await atomicJSON(join(home,'profile.json'),{...current,...changes})
  return changes
}
