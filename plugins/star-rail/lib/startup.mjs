import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { deviceHome, readJSON, atomicJSON } from './settings.mjs'

// This preference belongs to this computer, outside the workspace, package and
// content-addressed runtime. Never discover permission from a checkout's cwd.
const file=base=>join(base,'startup-protection.json')
const scope='current-user-sign-in'
export async function startupSetting(base=deviceHome()){
  let p
  try{p=await readJSON(file(base))}catch(e){
    if(e.code==='ENOENT')return {enabled:false,configured:false}
    throw Error('invalid-startup-setting')
  }
  if(p?.version!==1||p.scope!==scope||typeof p.enabled!=='boolean')throw Error('invalid-startup-setting')
  return {enabled:p.enabled,configured:true}
}
export async function saveStartupSetting(enabled,base=deviceHome()){
  if(typeof enabled!=='boolean')throw Error('invalid-startup-setting')
  await mkdir(base,{recursive:true,mode:0o700})
  await atomicJSON(file(base),{version:1,scope,enabled})
  const result=await startupSetting(base)
  if(result.enabled!==enabled)throw Error('startup-setting-changed')
  return result
}

// The PowerShell bridge returns counts only. The shell itself checks consent,
// inventory, pending journals and the active binding again on every new login.
export const previewCommand=[
  "$ErrorActionPreference='Stop';$ctl=$env:RAIL_STATUS",
  "$p=& $ctl Privacy;$s=& $ctl Status",
  "$hostBusy=[bool]@(Get-Process -Name RailHost -ErrorAction SilentlyContinue | Where-Object {$_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId})",
  "$v=$null;try{$v=& $ctl PreviewStartup -AllUserStartup}catch{$v=$null}",
  "[pscustomobject]@{protected=[bool]$p.ProfileProtected;bound=[bool]$s.Connected;hostBusy=$hostBusy;worker=[bool]$s.WorkerCount;game=[bool]($p.GamePresent -or $s.GamePresent);userPending=[bool]$p.UserStartupPending;steamPending=[bool]$p.SteamStartupPending;markers=[bool]$p.SessionMarkersPending;inventory=$v} | ConvertTo-Json -Compress -Depth 3"
].join(';')

export function startupReport(status,enabled){
  const {protected:guard,bound,hostBusy,worker,game,userPending,steamPending,markers,inventory:v}=status
  if([guard,bound,hostBusy,worker,game,userPending,steamPending,markers,enabled].some(v=>typeof v!=='boolean'))
    throw Error('invalid-startup-report')
  const counts=['Run','StartupFolder','StartupTask','Disabled','Managed','Unknown','WouldPause']
  const valid=v?.ReadOnly===true && counts.every(k=>Number.isSafeInteger(v[k])&&v[k]>=0) &&
    v.Run+v.StartupFolder+v.StartupTask===v.WouldPause
  const pending=userPending||steamPending||(!bound&&markers)
  const busy=bound||hostBusy||worker||game
  const issue=pending?'pending':busy?'busy':!guard?'unprotected':!enabled?'not-selected':
    !valid?'unavailable':v.Unknown>0||v.WouldPause+v.Disabled+v.Managed>1024?'unknown':null
  return {protected:guard,pending,bound,worker,game,
    startup:{enabled,busy,userPending,steamPending,markers,issue,readOnly:true,
      ...(valid?{run:v.Run,folder:v.StartupFolder,packages:v.StartupTask,disabled:v.Disabled,
        managed:v.Managed,unknown:v.Unknown,wouldPause:v.WouldPause}:{})}}
}
export function canSetStartup(report){
  if(report.pending)throw Error('startup-recovery-pending')
  if(report.startup.busy)throw Error('desktop-session-active')
}
