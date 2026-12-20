import { createHash,randomUUID } from 'node:crypto'
import { homedir,platform } from 'node:os'
import { dirname,isAbsolute,join } from 'node:path'
import { mkdir,readFile,stat,copyFile,unlink,writeFile } from 'node:fs/promises'
import { dataHome,atomicJSON,readJSON } from './settings.mjs'
import { loadScreenModel } from '../runtime/engine.mjs'

export const ids=['screen','ui','du','jade']
const catalog=new URL('../runtime/vision/packs.json',import.meta.url)
const packs=()=>readJSON(catalog)
export const config=(home,id)=>join(home,'models',id+'.json')
export const screenFile=home=>join(home,'models','screen-model.bin')
const digest=raw=>createHash('sha256').update(raw).digest('hex')
const limit=8*1024*1024
function check(id){
  if(!ids.includes(id))throw Error('unknown-model')
}
export function visionHome(){
  const env=globalThis.process?.env
  const base=platform()==='win32'?join(homedir(),'AppData','Local'):homedir()
  return env?.STAR_RAIL_VISION_HOME||join(env?.LOCALAPPDATA||base,'StarRailVision')
}
export const python=root=>join(root,'venv',platform()==='win32'?'Scripts/python.exe':'bin/python')
const weight=(root,id,dir='v0.3.0')=>join(root,'pretrained',dir,id+'-yolo11n.npz')
export const exists=async file=>stat(file).then(s=>s.isFile(),()=>false)
async function selected(home,id){
  try{return await readJSON(config(home,id))}catch(e){return {enabled:false}}
}
async function inspect(id,home,root,spec){
  const saved=await selected(home,id)
  const result={id,enabled:saved.enabled===true,state:'missing',...(saved.device?{device:saved.device}:{}),...(id==='jade'?{offline:true}:{})}
  try{
    if(id==='screen'){
      if(!await exists(screenFile(home)))return result
      const model=await loadScreenModel(screenFile(home))
      const changed=result.enabled&&saved.modelId!==model.modelId
      return {...result,state:changed?'changed':'verified',source:model.coefficients?'built-in':'private',classes:model.codes.length}
    }
    let path=weight(root,id)
    if(!await exists(path))path=weight(root,id,id==='ui'?'ui-pack-v1':'v0.2.0')
    if(!await exists(path))return result
    if((await stat(path)).size>limit||digest(await readFile(path))!==spec.sha256)return {...result,state:'invalid'}
    if(!await exists(python(root)))return {...result,state:'needs-runtime'}
    const changed=result.enabled&&(saved.run!==spec.run||saved.sha256!==spec.sha256)
    return {...result,state:changed?'changed':'verified'}
  }catch{return {...result,state:'invalid'}}
}
export async function models(home=dataHome(),root=visionHome()){
  const specs=await packs()
  return Promise.all(ids.map(id=>inspect(id,home,root,specs[id])))
}

export async function selectModel(id,enabled,home=dataHome(),root=visionHome()){
  check(id)
  if(typeof enabled!=='boolean')throw Error('invalid-model-setting')
  const spec=(await packs())[id]
  const path=config(home,id)
  await mkdir(dirname(path),{recursive:true,mode:0o700})
  let save={enabled}
  if(enabled){
    const state=await inspect(id,home,root,spec)
    if(!['verified','changed'].includes(state.state))throw Error('model-'+state.state)
    if(id==='screen'){save.modelId=(await loadScreenModel(screenFile(home))).modelId;save.device='cpu'}
    else{
      const test=join(home,'models',randomUUID()+'.json')
      save={enabled,run:spec.run,sha256:spec.sha256}
      await atomicJSON(test,save)
      try{
        const api=await import('../runtime/vision/du-detector.mjs')
        const open=({du:api.createDuDetector,ui:api.createUiDetector,jade:api.createJadeDetector})[id]
        const worker=await open({home:root,config:test})
        save.device=worker.device
        worker.close()
      }catch{throw Error('model-probe-failed')}
      finally{await unlink(test).catch(()=>{})}
    }
  }
  await atomicJSON(path,save)
  return inspect(id,home,root,spec)
}
export async function modelOptions(home=dataHome(),root=visionHome()){
  const out={screenAssist:false,uiObjectAssist:false,duObjectAssist:false,trainingHome:root}
  const specs=await packs()
  for(const id of ['screen','ui','du']){
    if((await selected(home,id)).enabled!==true)continue
    const result=await inspect(id,home,root,specs[id])
    if(result.state!=='verified')continue
    if(id==='screen'){
      out.screenAssist=true
      out.screenModelFile=screenFile(home)
    }else{
      out[id+'ObjectAssist']=true
      out[id+'ModelFile']=config(home,id)
    }
  }
  return out
}

// Private file selection stays CLI-only. MCP and the widget accept
// neither a path nor a URL. Never fetch a checkpoint with executable pickle data.
export async function importScreen(source,home=dataHome()){
  if(!isAbsolute(source))throw Error('absolute-path-required')
  const dest=screenFile(home)
  if(await exists(dest))throw Error('model-already-installed')
  await loadScreenModel(source)
  await mkdir(dirname(dest),{recursive:true,mode:0o700})
  const tmp=dest+'.'+randomUUID()+'.tmp'
  try{
    await copyFile(source,tmp)
    await loadScreenModel(tmp)
    await writeFile(dest,await readFile(tmp),{flag:'wx',mode:0o600})
  }finally{await unlink(tmp).catch(()=>{})}
  return {id:'screen',installed:true,enabled:false}
}
export async function fetchPack(id,root=visionHome()){
  if(!['ui','du','jade'].includes(id))throw Error('unknown-model')
  const spec=(await packs())[id],dest=weight(root,id)
  const state=await inspect(id,dataHome(),root,spec)
  if(state.state!=='missing'){
    if(!['verified','needs-runtime'].includes(state.state))throw Error('check-existing-model')
    return {id,installed:true,downloaded:false}
  }
  const url='https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.4.0/'+id+'-yolo11n.npz'
  const response=await fetch(url,{signal:AbortSignal.timeout(60000)})
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit)throw Error('model-download-failed')
  const chunks=[]
  let length=0
  for await(const part of response.body){
    if((length+=part.length)>limit)throw Error('model-too-large')
    chunks.push(part)
  }
  const {Buffer}=await import('node:buffer')
  const raw=Buffer.concat(chunks)
  if(digest(raw)!==spec.sha256)throw Error('model-integrity-failed')
  await mkdir(dirname(dest),{recursive:true,mode:0o700})
  await writeFile(dest,raw,{flag:'wx',mode:0o600})
  return {id,installed:true,downloaded:true}
}
