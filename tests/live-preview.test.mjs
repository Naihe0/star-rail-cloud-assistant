import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp,readFile,rmdir,unlink } from 'node:fs/promises'
import { dirname,join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { startupReport,previewCommand } from '../plugins/star-rail/lib/startup.mjs'
import { psEnv } from '../plugins/star-rail/lib/suite.mjs'
import { tools } from '../plugins/star-rail/lib/tools.mjs'

const load=path=>readFile(new URL('../'+path,import.meta.url),'utf8')
const run=promisify(execFile)
const live={Enabled:true,Running:true,Width:1280,Height:720,TargetFps:30,ReadOnly:true}
const idle={protected:true,bound:false,hostBusy:false,worker:false,game:false,userPending:false,
  steamPending:false,markers:false,inventory:{ReadOnly:true,Run:3,StartupFolder:0,StartupTask:0,
    WouldPause:3,Managed:0,Unknown:0,Disabled:0}}

test('preview telemetry is optional and never authorizes a desktop or an input',async()=>{
  const report=livePreview=>startupReport({...idle,livePreview},true).startup
  const data=report({...live,Path:'private',Sid:'private'})
  assert.deepEqual(data.livePreview,{enabled:true,running:true,width:1280,height:720,targetFps:30,readOnly:true})
  assert.equal(report({...live,Enabled:false,Running:false}).livePreview.enabled,false)
  for(const invalid of [null,{},...Object.keys(live).map(k=>({...live,[k]:'invalid'})),
    {...live,Width:1920},{...live,TargetFps:60},{...live,ReadOnly:false}]){
    assert.equal(report(invalid).livePreview,null)
    assert.equal(report(invalid).gameLaunch,data.gameLaunch)
  }
  assert.equal(startupReport({...idle,livePreview:live,bound:true},true).startup.gameLaunch,'blocked')
  assert.match(previewCommand,/preview\.ps1'\) Status/)
  assert.doesNotMatch(previewCommand,/\) (Attach|Enable|Disable)|Start-Process/)
  const panel=await load('plugins/star-rail/panel.html')
  const actions=tools.find(t=>t.name==='rail_desktop').inputSchema.properties.action.enum
  for(const name of ['preview-on','preview-open','preview-off']){
    assert.ok(actions.includes(name))
    assert.ok(panel.includes('data-desktop="'+name+'"'))
  }
})

test('only a matched ordinary child can stream to a non-activating local viewer',async()=>{
  const [cs,ps,control]=await Promise.all(['LivePreview.cs','preview.ps1','control.ps1'].map(x=>load('native/windows/'+x)))
  for(const term of ['W=1280,H=720,Rate=30','Check(!new WindowsPrincipal','Isolation.Id==child',
    'Isolation.Id!=Isolation.ConsoleId()','Isolation.CheckPair(parent,child,epoch)','Isolation.CheckParent()',
    'Isolation.LatestReady','GetNamedPipeClientProcessId','GetNamedPipeServerProcessId','NetworkSid',
    'PipeDirection.In,1','PipeDirection.Out','WinSta0','OpenInputDesktop','owner.StartTime.ToFileTimeUtc()==birth',
    'RunLevel=0','RunEx(null,4,child','finally{root.DeleteTask(name,0);}','ShowWithoutActivation',
    'if(LivePreview.Done || owner.HasExited)','viewer-closed frames='])assert.ok(cs.includes(term),term)
  assert.doesNotMatch(cs,/PipeDirection.InOut|SetForegroundWindow|SendInput|SendKeys|keybd_event|mouse_event|\.Save\(|HttpListener|TcpListener|UdpClient/)
  assert.doesNotMatch(ps,/-Verb RunAs|Stop-Process|Restart-Service|Set-ItemProperty/)
  assert.match(ps,/\$active\.Manual -or \$active\.HostPid -ne \$owner\.Id/)
  assert.match(control,/\$Mode -in @\('Connect','Reconnect'\)[^\r\n]*live-preview\.v1[\s\S]*?preview\.ps1'\) Start -HostProcess \$process.Id/)
  const paint=cs.slice(cs.indexOf('protected override void OnPaint'))
  assert.doesNotMatch(paint,/image\.Width|image\.Height/)
  for(const term of ['ClientSize.Width<=0 || ClientSize.Height<=0','LivePreview.W','LivePreview.H',
    'if(disposed || LivePreview.Done)return;','paint-error ','CompositingMode.SourceCopy',
    'InterpolationMode.Low','lock(sync){disposed=true;image.Dispose();}'])assert.ok(cs.includes(term),term)
})

test('a PowerShell child uses one module path even with uppercase inherited keys',()=>{
  const base={OS:'Windows_NT',PSMODULEPATH:'inherited',PSModulePath:'other',KEEP:'value'}
  const env=psEnv(join('shell','powershell.exe'),base)
  assert.deepEqual(env,{OS:'Windows_NT',KEEP:'value',PSModulePath:join('shell','Modules')})
  assert.equal(base.PSMODULEPATH,'inherited')
  assert.equal(base.PSModulePath,'other')
})

test('Windows preview builds and toggles in an isolated profile without a login',
  {skip:process.platform!=='win32'||process.arch!=='x64'},async()=>{
    const root=await mkdtemp(join(tmpdir(),'rail-preview-check-'))
    const profile=join(root,'StarRailNative')
    const dir=join(profile,'preview')
    const setting=join(profile,'live-preview.v1')
    const script=fileURLToPath(new URL('../native/windows/preview.ps1',import.meta.url))
    const powershell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    let exe
    try{
      const {stdout}=await run(powershell,['-NoProfile','-NonInteractive','-Command',[
        "$ErrorActionPreference='Stop'; $program=$env:RAIL_PREVIEW_FIXTURE",
        '$off=& $program Status',
        'if($null -ne (& $program Start -HostProcess 0)){throw "disabled viewer started"}',
        '$on=& $program Enable; $again=& $program Enable',
        '$refused=$false; try{& $program Start -HostProcess 0} catch {$refused=$true}',
        '$disabled=& $program Disable',
        "$file=Join-Path $env:LOCALAPPDATA 'StarRailNative/live-preview.v1'",
        "[IO.File]::WriteAllText($file,'unknown')",
        '$bad=$false; try{& $program Enable} catch {$bad=$true}',
        '$intact=[IO.File]::ReadAllText($file)',
        '$exe=& $program Build',
        '[pscustomobject]@{before=$off;enabled=$on;again=$again;after=$disabled;invalidHost=$refused;invalidSetting=$bad;unchanged=$intact;build=(Split-Path (Split-Path $exe) -Leaf)} | ConvertTo-Json -Compress'
      ].join(';')],{windowsHide:true,timeout:30000,env:{...psEnv(powershell),LOCALAPPDATA:root,RAIL_PREVIEW_FIXTURE:script}})
      const r=JSON.parse(stdout)
      assert.match(r.build,/^[A-F0-9]{20}$/)
      exe=join(dir,r.build,'RailPreview.exe')
      assert.equal((await readFile(exe)).subarray(0,2).toString(),'MZ')
      assert.deepEqual(r.before,{...live,Enabled:false,Running:false})
      assert.deepEqual(r.enabled,{...live,Running:false})
      assert.deepEqual(r.again,r.enabled)
      assert.deepEqual(r.after,r.before)
      assert.ok(r.invalidSetting&&r.invalidHost)
      assert.equal(r.unchanged,'unknown')
    }finally{
      const missing=e=>{if(e.code!=='ENOENT')throw e}
      if(exe){await unlink(exe).catch(missing);await rmdir(dirname(exe)).catch(missing)}
      await unlink(setting).catch(missing)
      for(const folder of [dir,profile,root])await rmdir(folder).catch(missing)
    }
})
