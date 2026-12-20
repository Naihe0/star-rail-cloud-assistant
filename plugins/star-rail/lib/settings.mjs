import { homedir, platform } from 'node:os'
import { join, resolve } from 'node:path'
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { readProfile } from '../runtime/engine.mjs'

export const defaults = new URL('../runtime/config/profile.example.json', import.meta.url)
export const manifest = new URL('../plugin.json', import.meta.url)
export async function version() {
  return JSON.parse(await readFile(manifest, 'utf8')).version
}

// Never store private state in the versioned plugin cache. No cwd-dependent paths.
export function dataHome() {
  const env = globalThis.process?.env
  if (env?.STAR_RAIL_ASSISTANT_HOME) return resolve(env.STAR_RAIL_ASSISTANT_HOME)
  if (platform() === 'win32') return join(env?.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'StarRailAssistant')
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Application Support', 'StarRailAssistant')
  return join(env?.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'star-rail-assistant')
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
