import { readFile,writeFile,mkdir,rename,lstat,copyFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { createHash,randomUUID } from 'node:crypto'
import { dirname,join,resolve,sep } from 'node:path'
import { type as osType } from 'node:os'
import { pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dataHome,readJSON,atomicJSON,getPreferences } from './settings.mjs'
import { exists,visionHome,models,config,screenFile,python } from './models.mjs'
import { machine,supported,download } from './provision.mjs'
import { startupSetting,saveStartupSetting,previewCommand,startupReport,canSetStartup } from './startup.mjs'
import { searchCurrency } from './currency-library.mjs'

const run=promisify(execFile)
const meta=await readJSON(new URL('../runtime/suite.json',import.meta.url))
const digest=data=>createHash('sha256').update(data).digest('hex')
const folder=home=>join(home,'components',meta.sha256.slice(0,20))
const state=home=>join(home,'desktop.json')
const moduleAt=(root,relative)=>import(pathToFileURL(join(root,relative)).href)
const valid=name=>/^[\w./-]+$/.test(name)&&name.split('/').every(n=>n&&n!=='.'&&n!=='..'&&n!=='.local')
const win=machine()==='win32-x64'
const taskFile=home=>join(home,'lab.json')
const modelsAt=home=>join(home,'.local')
const powershell=()=>join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
// Codex MCP can omit OS and pass a PowerShell 7 module path to 5.1.
// Supply the actual platform only to the child. Keep explicit values for the native check.
export function psEnv(shell=powershell(),base=process.env){
  // Windows resolves environment names case-insensitively. Node can pass
  // an inherited PSMODULEPATH ahead of PSModulePath if both are present.
  const child={...base,OS:base.OS??osType()}
  for(const key of Object.keys(child))if(key.toUpperCase()==='PSMODULEPATH')delete child[key]
  child.PSModulePath=join(dirname(shell),'Modules')
  return child
}
const command=(cwd,script,args=[],timeout=60000)=>run(powershell(),['-NoProfile','-NonInteractive','-File',join(cwd,script),...args],
  {cwd,timeout,windowsHide:true,maxBuffer:4*1024*1024,env:psEnv()})

async function unpack(home){
  const dest=folder(home)
  const manifest=Object.entries(meta.files)
  if(await exists(join(dest,'manifest.sha256'))){
    // Never execute a modified extracted .ps1, .py or .mjs.
    for(const [name,hash] of manifest){
      if(!valid(name))throw Error('invalid-component-path')
      const file=join(dest,name)
      if(!(await lstat(file)).isFile()||digest(await readFile(file))!==hash)throw Error('component-changed')
    }
    return dest
  }
  const bytes=gunzipSync(await readFile(new URL('../runtime/suite.json.gz',import.meta.url)),{maxOutputLength:64*1024*1024})
  if(digest(bytes)!==meta.sha256)throw Error('component-checksum')
  const files=JSON.parse(bytes)
  const tmp=dest+'-'+randomUUID()
  await mkdir(tmp,{recursive:true,mode:0o700})
  for(const [name,hash] of manifest){
    const file=resolve(tmp,name)
    if(!valid(name)||!file.startsWith(tmp+sep)||digest(files[name])!==hash)throw Error('invalid-component-path')
    await mkdir(dirname(file),{recursive:true,mode:0o700})
    await writeFile(file,files[name],{flag:'wx',mode:0o600})
  }
  if(!await exists(join(tmp,'session.mjs')))throw Error('component-checksum')
  await writeFile(join(tmp,'manifest.sha256'),meta.sha256,{flag:'wx'})
  try{await rename(tmp,dest)}catch(e){
    if(!await exists(join(dest,'manifest.sha256')))throw e
    return unpack(home)
  }
  return dest
}
export async function suite(home=dataHome(),{sync=false}={}){
  const root=await unpack(home)
  if(sync){
    const local=modelsAt(root)
    const {profile}=await getPreferences(home)
    const flags=await readJSON(state(home)).catch(()=>({}))
    const modes=await models(home)
    const enabled=id=>modes.some(m=>m.id===id&&m.enabled&&m.state==='verified')
    for(const dir of ['native','ui','du','vision'])await mkdir(join(local,dir),{recursive:true,mode:0o700})
    await atomicJSON(join(local,'profile.json'),{...profile,screenAssist:enabled('screen'),uiObjectAssist:enabled('ui'),duObjectAssist:enabled('du')})
    const features=join(local,'native','features.json')
    const previous=await readJSON(features).catch(e=>{if(e.code==='ENOENT')return {};throw e})
    const {validateFeatures}=await moduleAt(root,'native/lumine-toggle.mjs')
    validateFeatures(previous)
    const protection=win?await startupSetting():{configured:false}
    // Retain native-only choices on refresh. A configured device choice
    // replaces the retired Steam-only preference, never copies login consent.
    if(protection.configured){
      previous.pauseAllUserStartup=protection.enabled
      delete previous.pauseSteamStartup
    }
    // Only an explicit device choice can enable the two machine-wide tasks.
    delete previous.pauseVendorTasks
    delete previous.reuseVendorGuard
    if(protection.enabled&&protection.vendor){
      previous.pauseVendorTasks=true
      previous.reuseVendorGuard=protection.vendor==='batch'
    }
    const current={...previous,uiObjectAssist:enabled('ui'),lumineTakeover:win&&flags.enabled===true}
    await atomicJSON(features,validateFeatures(current))
    for(const id of ['ui','du'])if(enabled(id))await atomicJSON(join(local,id,'model.json'),await readJSON(config(home,id)))
    if(enabled('screen'))await copyFile(screenFile(home),join(local,'vision','screen-model.bin'))
  }
  return root
}
export async function lookup(options={},home=dataHome()){
  const {source='wiki',query='',offset=0,detail=false}=options
  if(source==='currency48'){
    const {createCurrencyIndex,currencyIndexFile}=await import('../runtime/engine.mjs')
    const file=currencyIndexFile(undefined,home,'4.8')
    return searchCurrency(createCurrencyIndex(file,'4.8'),options)
  }
  if(source!=='wiki'||options.items!==undefined||options.category!==undefined)throw Error('invalid-search')
  if(typeof query!=='string'||query.length>80||!Number.isSafeInteger(offset)||offset<0)throw Error('invalid-search')
  const lib=await moduleAt(await suite(home),'automation/content/search.mjs')
  const summary=lib.contentOverview()
  const result=lib.searchContent(query,{limit:10,offset})
  return {...result,entries:summary.wikiEntries+summary.localOnly,asOf:summary.dates,
    ...(detail?{details:lib.contentDetails(query).slice(0,3)}:{})}
}
async function autoPreview(){
  const file=join(process.env.LOCALAPPDATA,'StarRailNative','live-preview.v1')
  try{
    const state=await lstat(file)
    return state.isFile()&&state.size===6&&await readFile(file,'utf8')==='720p30'?true:null
  }catch(e){return e.code==='ENOENT'?false:null}
}
export async function platformInfo(home=dataHome()){
  const root=visionHome()
  const flags=await readJSON(state(home)).catch(()=>({}))
  const native=win?join(process.env.LOCALAPPDATA,'StarRailNative','active'):null
  const files=win&&await exists(join(root,'lumine2','upstream','server','.venv-windows','Scripts','python.exe'))&&
    await exists(join(root,'lumine2','model','model-00004-of-00004.safetensors'))
  return {machine:machine(),autoInstall:supported(),runtime:await exists(python(root)),
    components:await exists(join(folder(home),'manifest.sha256')),
    desktop:win,autoPreview:win?await autoPreview():null,
    startup:win?await startupSetting().catch(()=>({enabled:false,invalid:true})):null,installedGamePath:win&&await exists(join(native,'game-path.txt')),
    lumine:{available:win,present:!!files,enabled:!!files&&flags.enabled===true,checked:files?flags.checked??null:null},
    lab:await readJSON(taskFile(home)).catch(()=>null)}
}
export async function desktop(action,home=dataHome()){
  if(!win)throw Error('windows-only')
  const root=await suite(home,{sync:true})
  if(['check','startup-on','startup-off','vendor-once','vendor-batch','vendor-off','vendor-stop',
    'preview-on','preview-off','preview-open'].includes(action)){
    const ctl=join(root,'native','windows','control.ps1')
    const inspect=async()=>{
      const {stdout}=await run(powershell(),['-NoProfile','-NonInteractive','-Command',previewCommand],
        {env:{...psEnv(),RAIL_STATUS:ctl},windowsHide:true,cwd:root,timeout:45000})
      const settings=await startupSetting()
      return startupReport(JSON.parse(stdout.trim()),settings.enabled,settings.vendor)
    }
    const first=await inspect()
    if(action==='check')return first
    if(action.startsWith('preview-')){
      const view=first.startup.livePreview
      if(!view)throw Error('preview-unavailable')
      const open=action==='preview-open'
      if(open){
        if(!view.enabled)throw Error('preview-disabled')
        if(!first.bound||first.pending)throw Error('preview-unbound')
        if(view.running)return first
      }
      await command(root,'native/windows/preview.ps1',[open?'Attach':action==='preview-on'?'Enable':'Disable'])
      const checked=await inspect()
      const current=checked.startup.livePreview
      if(current?.enabled!==(action!=='preview-off')||(open&&!current.running))throw Error('preview-unavailable')
      return checked
    }
    const vendor=first.startup.vendor
    if(action==='vendor-stop'){
      if(vendor.pending)throw Error('startup-recovery-pending')
      if(vendor.running)await command(root,'native/windows/control.ps1',['StopVendorGuard'])
      return inspect()
    }
    canSetStartup(first)
    const enabled=action.startsWith('vendor-')?first.startup.enabled:action==='startup-on'
    const mode=!enabled||action==='vendor-off'?'off':action==='vendor-once'?'once':
      action==='vendor-batch'?'batch':vendor.mode
    if(['vendor-once','vendor-batch'].includes(action)){
      if(!enabled||!first.protected)throw Error('vendor-needs-protection')
      if(!vendor.available||first.startup.issue)throw Error('vendor-unavailable')
    }
    if(vendor.running&&mode!=='batch')await command(root,'native/windows/control.ps1',['StopVendorGuard'])
    // ProtectProfile writes the project's own no-login marker, not any
    // Windows startup settings. Turning pausing off never removes that guard.
    if(enabled&&!first.protected){
      await command(root,'native/windows/control.ps1',['ProtectProfile'])
      const guarded=await inspect()
      if(!guarded.protected)throw Error('profile-guard-unverified')
      canSetStartup(guarded)
    }
    await saveStartupSetting(enabled,undefined,mode)
    await suite(home,{sync:true})
    const local=await readJSON(join(root,'.local','native','features.json'))
    if(local.pauseAllUserStartup!==enabled||!!local.pauseVendorTasks!==(mode!=='off')||
       !!local.reuseVendorGuard!==(mode==='batch'))throw Error('startup-setting-changed')
    return inspect()
  }
  if(action==='build'){
    await command(root,'native/windows/build.ps1')
    return {compiled:true}
  }
  if(!['verify','on','off','install'].includes(action))throw Error('invalid-desktop-operation')
  const previous=await readJSON(state(home)).catch(()=>({}))
  if(action==='install'){
    const {stdout}=await run('nvidia-smi.exe',['--query-gpu=compute_cap,memory.total','--format=csv,noheader,nounits'],{windowsHide:true,timeout:10000})
    const [cc,mem]=stdout.split(/\r?\n/)[0].split(',').map(Number)
    if(!(cc>=8.9&&mem>=14336))throw Error('gpu-insufficient')
  }
  if(action!=='off'){
    await command(root,'native/lumine/setup.ps1',action==='install'?['-Install']:[],action==='install'?7200000:300000)
    previous.checked=Date.now()
  }
  if(['on','off'].includes(action))previous.enabled=action==='on'
  await atomicJSON(state(home),previous)
  await suite(home,{sync:true})
  return {verified:action!=='off',enabled:previous.enabled===true}
}
const labActions=['status','collect','triage','train','validate']
const safeSession=/^\d{4}-\d\d-\d\d(?:-[a-z0-9_-]{1,48})?$/
const baseSha='0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1'
async function trainBase(root){
  const file=join(root,'base','yolo11n.pt')
  if(!await exists(file)){
    const bytes=await download('https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt',baseSha,12*1024*1024)
    await mkdir(dirname(file),{recursive:true,mode:0o700})
    await writeFile(file,bytes,{flag:'wx',mode:0o600})
  }
  if(digest(await readFile(file))!==baseSha)throw Error('initial-model-checksum')
}
export async function lab({action='status',session}={},home=dataHome()){
  if(!labActions.includes(action)||session!==undefined&&!safeSession.test(session))throw Error('invalid-lab-request')
  const root=visionHome(),py=python(root)
  if(!await exists(py))throw Error('needs-runtime')
  const cwd=await suite(home)
  if(action==='validate'){
    const result=await readJSON(join(root,'last-completed.json')).catch(()=>null)
    if(!result||!/^[a-zA-Z0-9_-]{1,100}$/.test(result.run_id))throw Error('no-validation-report')
    const base=join(root,'runs',result.run_id)
    const report=await readJSON(join(base,'validation_report.json'))
    if(digest(await readFile(join(base,'weights','best.pt')))!==report.checkpoint_sha256)throw Error('validation-mismatch')
    return {status:'validated',classes:report.classes?.length,imgsz:report.imgsz,confidence:report.operating_confidence,
      metrics:{ap50:report.mean_ap50_supported_classes,images:report.validation_images,
        precision:report.classes?.[0]?.precision,recall:report.classes?.[0]?.recall},automaticDeployment:false}
  }
  if(action==='triage'&&!(await models(home)).find(m=>m.id==='jade'&&m.enabled&&m.state==='verified'))throw Error('audit-disabled')
  if(action==='train')await trainBase(root)
  const script=action==='triage'?['vision/triage.py']:['vision/task.py',action==='train'?'after-task':action]
  const args=['-X','utf8',...script,'--home',root,...(session?['--session',session]:[])]
  const {stdout}=await run(py,args,{cwd,windowsHide:true,timeout:action==='train'?21600000:600000,maxBuffer:2**22,
    env:{...process.env,PYTHONUTF8:'1',YOLO_OFFLINE:'true',YOLO_AUTOINSTALL:'false'}})
  const obj=JSON.parse(stdout)
  const summary={action,updated:Date.now(),status:obj.status??'complete',automaticDeployment:false}
  for(const record of [obj,obj.intake,obj.dataset]){
    for(const [key,value] of Object.entries(record??{})){
      if(typeof value==='number'&&/^[a-z_]{1,40}$/.test(key))summary[key]=value
    }
  }
  await atomicJSON(taskFile(home),summary)
  return summary
}
