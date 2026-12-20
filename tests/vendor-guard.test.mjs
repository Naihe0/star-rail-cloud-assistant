import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,writeFile,copyFile,readdir,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {saveStartupSetting,startupSetting,startupReport,canSetStartup} from '../plugins/star-rail/lib/startup.mjs'
import {tools} from '../plugins/star-rail/lib/tools.mjs'
import {validateFeatures} from '../native/lumine-toggle.mjs'

const src=n=>fileURLToPath(new URL('../native/windows/'+n,import.meta.url))
const run=promisify(execFile)
const windows=process.platform==='win32' && process.arch==='x64'
const healthy={protected:true,bound:false,hostBusy:false,worker:false,game:false,userPending:false,
  steamPending:false,markers:false,inventory:{ReadOnly:true,Run:1,StartupFolder:0,StartupTask:0,
  Disabled:2,Managed:0,Unknown:0,WouldPause:1},vendor:{ReadOnly:true,WouldPause:1,Disabled:0,Missing:1,Unknown:0}}

test('vendor setting is optional, device-scoped and cannot imply consent to other tasks',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'rail-vendor-pref-'))
  const path=join(dir,'startup-protection.json')
  try{
    await saveStartupSetting(true,dir)
    assert.equal((await startupSetting(dir)).vendor,undefined)
    for(const mode of ['once','batch']){
      await saveStartupSetting(true,dir,mode)
      assert.equal((await startupSetting(dir)).vendor,mode)
      await assert.rejects(saveStartupSetting(false,dir,mode))
    }
    await saveStartupSetting(false,dir)
    assert.equal((await startupSetting(dir)).vendor,undefined)
    await assert.rejects(saveStartupSetting(true,dir,'other'))
    await writeFile(path,'{"version":1,"scope":"current-user-sign-in","enabled":true,"vendor":null}')
    await assert.rejects(startupSetting(dir))
    for(const bad of [{pauseVendorTasks:true},{pauseAllUserStartup:true,reuseVendorGuard:true},{pauseVendorTasks:'1'}])
      assert.throws(()=>validateFeatures(bad))
    validateFeatures({pauseAllUserStartup:true,pauseVendorTasks:true,reuseVendorGuard:true})
  }finally{await unlink(path);await rmdir(dir)}
})
test('inventory is sanitized and only required for opt-in, unresolved restoration always blocks',async()=>{
  const report=startupReport({...healthy,vendor:{...healthy.vendor,cmd:'private'}},true,'batch')
  assert.equal(report.startup.vendor.available,true)
  assert.equal(report.startup.vendor.wouldPause,1)
  assert.ok(!JSON.stringify(report).includes('private'))
  for(const vendor of [null,{...healthy.vendor,Unknown:1},{...healthy.vendor,ReadOnly:false},{...healthy.vendor,Unknown:1,Missing:0}]){
    assert.equal(startupReport({...healthy,vendor},true,'once').startup.issue,'vendor-unavailable')
    assert.equal(startupReport({...healthy,vendor},true,'off').startup.issue,null)
  }
  const pending=startupReport({...healthy,vendorPending:true},true)
  assert.ok(pending.pending)
  assert.throws(()=>canSetStartup(pending))
  const names=tools.find(t=>t.name==='rail_desktop').inputSchema.properties.action.enum
  const ui=await readFile(new URL('../plugins/star-rail/panel.html',import.meta.url),'utf8')
  for(const action of ['vendor-once','vendor-batch','vendor-stop','vendor-off']){
    assert.ok(names.includes(action))
    assert.ok(ui.includes('data-desktop="'+action+'"'))
  }
})
test('guard starts only during protected new sign-in, restores before publishing and has no arbitrary command interface',async()=>{
  const [host,guard,tasks,client,ctl,worker]=await Promise.all(['Host.cs','VendorGuard.cs','VendorTasks.cs',
    'Host.Vendor.cs','control.ps1','Worker.cs'].map(n=>readFile(src(n),'utf8')))
  assert.ok(host.includes('if (!allUserStartup || !trial)'))
  assert.ok(host.indexOf('vendors.Begin(')<host.indexOf('account.Begin();'))
  const shell=host.indexOf('Note("child-shell-startup-complete')
  assert.ok(host.indexOf('vendors.VerifyPaused();',shell)<host.indexOf('RestoreStartup();',shell))
  assert.ok(host.indexOf('RestoreStartup();',shell)<host.indexOf('Note(ready);'))
  assert.match(host,/finally \{ if\(vendors.Active\)vendors.Restore\(\);/)
  for(const s of [worker,ctl,client])assert.ok(s.includes('vendor-startup.pending'))
  assert.match(client,/Verb="runas"/)
  assert.doesNotMatch(guard+tasks,/Process\.Start|Start-Process|Registry\.|WriteAll|RegisterTask|SetSecurityDescriptor|\.Delete\(|PowerShell\.exe|\bcmd\.exe|SetAccessControl\(/i)
  assert.match(guard,/finally \{\s*restored=changes.Restore\(\);/)
  assert.match(guard,/SequenceEqual\(original\)/)
  assert.ok(!tasks.includes('ArmourySocketServer')&&!tasks.includes('GCC.exe'))
})
test('Windows in-memory fixture exercises exact identity, rollback, dropped host, bounded reuse and early release',
  {skip:!windows},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'rail-vendor-test-'))
    const source=['VendorTasks.cs','VendorLink.cs','VendorGuard.cs','Host.Vendor.cs']
    const exe=join(dir,'FixtureHost.exe')
    try{
      for(const name of source){
        // Keep the fixture independent of any real plugin process, pipe or task.
        const raw=(await readFile(src(name),'utf8')).replaceAll('RailVendorGuard','FixtureGuard')
          .replaceAll('RailHost.exe','FixtureHost.exe').replaceAll('"RailHost"','"FixtureHost"')
          .replaceAll('StarRail.VendorGuard.v1.',basename(dir)+'.')
        await writeFile(join(dir,name),raw)
      }
      const csc=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')
      await run(csc,['/nologo','/target:exe','/platform:x64','/main:VendorTests','/out:'+exe,
        ...source.map(n=>join(dir,n)),fileURLToPath(new URL('windows/VendorTests.cs',import.meta.url))],{windowsHide:true})
      await copyFile(exe,join(dir,'FixtureGuard.exe'))
      const {stdout}=await run(exe,[],{windowsHide:true,timeout:35000})
      assert.ok(/^verified \d+$/.test(stdout.trim()) && +stdout.trim().split(' ')[1]>=40)
    }finally{
      const allowed=[...source,'FixtureHost.exe','FixtureGuard.exe','pending']
      for(const name of await readdir(dir))if(allowed.includes(name))await unlink(join(dir,name))
      await rmdir(dir)
    }
  })
