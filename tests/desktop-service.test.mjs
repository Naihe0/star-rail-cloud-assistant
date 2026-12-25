import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rmdir,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {startupReport} from '../plugins/star-rail/lib/startup.mjs'

const native=fileURLToPath(new URL('../native/windows/',import.meta.url))
const read=name=>readFile(join(native,name),'utf8')
const windows=process.platform==='win32'&&process.arch==='x64'
const run=promisify(execFile)
const idle={protected:true,bound:false,hostBusy:false,worker:false,game:false,userPending:false,steamPending:false,
  markers:false,gamePathSaved:true,service:'ready',vendorRunning:false,vendorPending:false,
  inventory:{ReadOnly:true,Run:1,StartupFolder:0,StartupTask:2,Disabled:2,Managed:0,Unknown:0,WouldPause:3},
  vendor:{ReadOnly:true,WouldPause:2,Disabled:0,Missing:0,Unknown:0}}

test('only a verified, owner-bound service can replace an ordinary combined launch',()=>{
  const launch=(fields={},mode='batch')=>startupReport({...idle,...fields},true,mode).startup.gameLaunch
  assert.equal(launch(),'service')
  assert.equal(launch({},'once'),'service')
  assert.equal(launch({service:'absent'}),'combined')
  for(const service of ['other-user','incomplete','selection-changed','changed','incompatible','update-required','unavailable','',true,null])
    assert.equal(launch({service}),'blocked')
  for(const flag of ['game','bound','worker','hostBusy','userPending','steamPending','vendorPending','markers','vendorRunning'])
    assert.equal(launch({[flag]:true}),'blocked',flag)
  assert.equal(launch({gamePathSaved:false}),'blocked')
  assert.equal(launch({},'off'),'blocked')
  assert.equal(launch({vendor:{...idle.vendor,WouldPause:0,Disabled:2}}),'blocked')
  assert.equal(launch({inventory:{...idle.inventory,Unknown:1}}),'blocked')
})

test('a changed client is blocked before login and only explicit maintenance can replace its inventory',async()=>{
  const report=startupReport({...idle,service:'update-required'},true,'batch').startup
  assert.equal(report.service,'update-required')
  assert.equal(report.gameLaunch,'blocked')
  const [ps,setup,ctl]=await Promise.all(['service.ps1','service/Setup.cs','control.ps1'].map(read))
  const review=setup.slice(setup.indexOf('static void ReviewUpdate()'),setup.indexOf('static void Remove()'))
  assert.match(ps,/game-catalog\.txt[\s\S]*return 'update-required'/)
  assert.match(ps,/Mode -in 'Verify','ReviewUpdate'[\s\S]*'ready','update-required'/)
  assert.match(ps,/SessionMarkersPending[\s\S]*-Verb RunAs/)
  assert.doesNotMatch(ctl,/ReviewUpdate/i)
  assert.match(review,/ReadOwner\(\)==RailInstall.Current[\s\S]*ServiceControllerStatus.Stopped/)
  assert.match(review,/GameTrust.Inventory\(true,true,true\)[\s\S]*RequireIdle\(\)[\s\S]*changed-during-review/)
  assert.match(review,/File.Replace\(temp,GameTrust.Catalog,backup\)[\s\S]*GameTrust.Verify\(true\)[\s\S]*File.Replace\(backup,GameTrust.Catalog,null\)/)
  assert.doesNotMatch(review,/Registration\.|GameFolders\.(Protect|Restore)\(|SetAccessControl\(|Process.Start\(/)
})

test('broker has a single installed action, no generic input, triggers or automatic fallback',async()=>{
  const [broker,install,registration,ps,client,worker,bridge]=await Promise.all([
    'service/Broker.cs','service/Setup.cs','service/Registration.cs','control.ps1','Host.Vendor.cs',
    'service/Approved.cs','service/Bridge.cs'].map(read))
  assert.match(broker,/args.Length==0 && RailInstall.Current==RailInstall.LocalService/)
  assert.match(broker,/def.Triggers.Count==0 && \(int\)def.Actions.Count==1/)
  assert.match(broker,/session==RailInstall.ConsoleSession\(\)/)
  assert.match(broker,/task.RunEx\(null,4,session,""\)/)
  assert.doesNotMatch(broker,/Process\.Start|RegisterTask|NamedPipe|Http|Tcp|Script|DeleteTask|RunAs/i)
  assert.match(registration,/NT AUTHORITY\\LocalService/)
  assert.match(registration,/task.Principal.UserId=RailInstall.Current/)
  assert.match(registration,/task.Principal.LogonType=3/)
  assert.match(registration,/launch.Path=RailInstall.Worker/)
  assert.doesNotMatch(registration,/Triggers.Create|\.bat|\.ps1|powershell\.exe|cmd\.exe/i)
  assert.ok(install.indexOf('GameTrust.Verify(true)')<install.indexOf('Registration.Create()'))
  assert.match(install,/Registration.RemoveAction\(\)[\s\S]*Registration.Remove\(\)[\s\S]*GameFolders.Restore\(\)/)
  assert.match(ps,/elseif \(\$UseService -or \$serviceState -ne 'absent'\)/)
  assert.match(client,/#if RAIL_SERVICE[\s\S]*return DesktopRelay.Request\(\);\s*#else/)
  assert.match(worker,/GameTrust.Verify\(true\)[\s\S]*PrepareGame\(/)
  assert.match(bridge,/service.Start\(\)/)
  assert.doesNotMatch(bridge,/RunAs|Process.Start|RegisterTask/i)
})

test('a verified child notice has a separate explicit close, no input and no process termination',async()=>{
  const [ctl,game]=await Promise.all(['control.ps1','Worker.Game.cs'].map(read))
  assert.ok(ctl.includes("if (($Mode -eq 'CloseCiscoNotice') -ne [bool]$ConfirmChildNotice)"))
  assert.match(ctl,/\$notice\.Count -ne 1[\s\S]*Get-AuthenticodeSignature -LiteralPath \$expected/)
  const code=game.slice(game.indexOf('if(notice) {'),game.indexOf('if(other==pid || name.ToString()'))
  for(const term of ['IsElevated()', 'owner.SessionId!=child','owner.MainWindowHandle!=fg',
    'client.Width!=415','client.Height!=140','Cisco Systems, Inc.','owner.CloseMainWindow()',
    'Isolation.GetForegroundWindow()!=fg','IsWindowVisible(fg)'])assert.ok(code.includes(term),term)
  assert.doesNotMatch(code,/\.Kill\(|SendInput|DownUp\(|SetForegroundWindow\(|Registry|ServiceController/)
  assert.match(game,/if\(other==pid \|\| name.ToString\(\)=="#32770"[\s\S]*"dialog-needs-review"/)
})
test('Windows fixture proves restricted inputs, unchanged sibling permissions and three rollback points',
  {skip:!windows},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'rail-service-fixture-'))
    const exe=join(dir,'Fixture.exe')
    try{
      const csc=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')
      await run(csc,['/nologo','/codepage:65001','/platform:x64','/out:'+exe,
        ...['Contract.cs','GameTrust.cs','Folders.cs'].map(name=>join(native,'service',name)),
        fileURLToPath(new URL('windows/DesktopServiceTests.cs',import.meta.url))],{windowsHide:true})
      const {stdout}=await run(exe,[],{windowsHide:true,timeout:30000})
      assert.equal(stdout.trim(),'limited-actions,three-rollbacks,siblings-unchanged')
    }finally{
      await unlink(exe).catch(e=>{if(e.code!=='ENOENT')throw e})
      await rmdir(dir)
    }
})
