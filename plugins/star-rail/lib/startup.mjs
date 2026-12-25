import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { deviceHome, readJSON, atomicJSON } from './settings.mjs'

// This preference belongs to this computer, outside the workspace, package and
// content-addressed runtime. Never discover permission from a checkout's cwd.
const file=base=>join(base,'startup-protection.json')
const scope='current-user-sign-in'
const validVendor=(enabled,mode)=>mode==='off'||(enabled&&['once','batch'].includes(mode))
export async function startupSetting(base=deviceHome()){
  let p
  try{p=await readJSON(file(base))}catch(e){
    if(e.code==='ENOENT')return {enabled:false,configured:false}
    throw Error('invalid-startup-setting')
  }
  if(p?.version!==1||p.scope!==scope||typeof p.enabled!=='boolean'||
     !validVendor(p.enabled,p.vendor===undefined?'off':p.vendor))throw Error('invalid-startup-setting')
  return {enabled:p.enabled,configured:true,...(p.vendor&&p.vendor!=='off'?{vendor:p.vendor}:{})}
}
export async function saveStartupSetting(enabled,base=deviceHome(),vendor='off'){
  if(typeof enabled!=='boolean'||!validVendor(enabled,vendor))throw Error('invalid-startup-setting')
  await mkdir(base,{recursive:true,mode:0o700})
  await atomicJSON(file(base),{version:1,scope,enabled,...(vendor==='off'?{}:{vendor})})
  const result=await startupSetting(base)
  if(result.enabled!==enabled||(result.vendor??'off')!==vendor)throw Error('startup-setting-changed')
  return result
}

// Return counts and flags only. The saved path stays on the device. Connect
// verifies the actual game, signature and inventory again before asking for UAC.
export const previewCommand=[
  "$ErrorActionPreference='Stop';$ctl=$env:RAIL_STATUS",
  "$p=& $ctl Privacy;$s=& $ctl Status",
  "$hostBusy=[bool]@(Get-Process -Name RailHost -ErrorAction SilentlyContinue | Where-Object {$_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId})",
  "$v=$null;try{$v=& $ctl PreviewStartup -AllUserStartup}catch{$v=$null}",
  "$t=$null;try{$t=& $ctl PreviewVendorStartup}catch{$t=$null}",
  "$saved=Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'StarRailNative/active/game-path.txt') -PathType Leaf",
  "$service=& (Join-Path (Split-Path $ctl) 'service.ps1') Check",
  "$live=$null;try{$live=& (Join-Path (Split-Path $ctl) 'preview.ps1') Status}catch{$live=$null}",
  "[pscustomobject]@{protected=[bool]$p.ProfileProtected;bound=[bool]$s.Connected;hostBusy=$hostBusy;worker=[bool]$s.WorkerCount;game=[bool]($p.GamePresent -or $s.GamePresent);gamePathSaved=$saved;service=$service;livePreview=$live;userPending=[bool]$p.UserStartupPending;steamPending=[bool]$p.SteamStartupPending;markers=[bool]$p.SessionMarkersPending;inventory=$v;vendor=$t;vendorPending=[bool]$p.VendorStartupPending;vendorRunning=[bool]$p.VendorGuardRunning} | ConvertTo-Json -Compress -Depth 3"
].join(';')

export function startupReport(status,enabled,mode='off'){
  const {protected:guard,bound,hostBusy,worker,game,userPending,steamPending,markers,inventory:v}=status
  if([guard,bound,hostBusy,worker,game,userPending,steamPending,markers,enabled].some(v=>typeof v!=='boolean'))
    throw Error('invalid-startup-report')
  const counts=['Run','StartupFolder','StartupTask','Disabled','Managed','Unknown','WouldPause']
  const valid=v?.ReadOnly===true && counts.every(k=>Number.isSafeInteger(v[k])&&v[k]>=0) &&
    v.Run+v.StartupFolder+v.StartupTask===v.WouldPause
  const {vendor:t,vendorPending=false,vendorRunning=false}=status
  if(!validVendor(enabled,mode)||typeof vendorPending!=='boolean'||typeof vendorRunning!=='boolean')
    throw Error('invalid-startup-report')
  const values=['WouldPause','Disabled','Missing','Unknown']
  const known=t?.ReadOnly===true&&values.every(k=>Number.isSafeInteger(t[k])&&t[k]>=0)&&
    values.reduce((n,k)=>n+t[k],0)===2
  const vendor={mode,pending:vendorPending,running:vendorRunning,available:known&&!t.Unknown,
    ...(known?{wouldPause:t.WouldPause,disabled:t.Disabled,missing:t.Missing,unknown:t.Unknown}:{})}
  // Preview failure is local to the viewer. Never use it to authorize a launch.
  const live=status.livePreview
  const livePreview=live?.ReadOnly===true&&live.Width===1280&&live.Height===720&&live.TargetFps===30&&
    typeof live.Enabled==='boolean'&&typeof live.Running==='boolean'?
    {enabled:live.Enabled,running:live.Running,width:1280,height:720,targetFps:30,readOnly:true}:null
  const pending=vendorPending||userPending||steamPending||(!bound&&markers)
  const busy=bound||hostBusy||worker||game
  const issue=pending?'pending':busy?'busy':!guard?'unprotected':!enabled?'not-selected':
    !valid?'unavailable':v.Unknown>0||v.WouldPause+v.Disabled+v.Managed>1024?'unknown':
    mode!=='off'&&!vendor.available?'vendor-unavailable':null
  // This recommendation applies only when a new desktop AND game were requested.
  // A desktop-only request keeps its separate once/batch choice.
  const service='service' in status?status.service:'absent'
  const gameLaunch=issue?'blocked':service!=='absent'?
    (service==='ready'&&mode!=='off'&&vendor.wouldPause>0&&!vendor.running&&status.gamePathSaved===true?'service':'blocked'):
    mode==='off'||vendor.wouldPause===0?'standard':
    vendor.running?(mode==='batch'?'reuse-guard':'blocked'):
    status.gamePathSaved===true?'combined':'needs-path'
  return {protected:guard,pending,bound,worker,game,
    startup:{enabled,busy,userPending,steamPending,markers,issue,gameLaunch,readOnly:true,
      ...('livePreview' in status?{livePreview}:{}),
      ...('service' in status?{service:['absent','ready','incomplete','incompatible','changed','other-user','selection-changed','update-required'].includes(service)?service:'unavailable'}:{}),
      ...('vendor' in status||vendorPending||vendorRunning||mode!=='off'?{vendor}:{}),
      ...(valid?{run:v.Run,folder:v.StartupFolder,packages:v.StartupTask,disabled:v.Disabled,
        managed:v.Managed,unknown:v.Unknown,wouldPause:v.WouldPause}:{})}}
}
export function canSetStartup(report){
  if(report.pending)throw Error('startup-recovery-pending')
  if(report.startup.busy)throw Error('desktop-session-active')
}
