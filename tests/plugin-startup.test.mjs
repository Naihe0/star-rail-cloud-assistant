import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,basename,dirname,resolve} from 'node:path'
import {canSetStartup,saveStartupSetting,startupReport,startupSetting,previewCommand} from '../plugins/star-rail/lib/startup.mjs'
import {tools} from '../plugins/star-rail/lib/tools.mjs'
import {suite} from '../plugins/star-rail/lib/suite.mjs'
import {readJSON} from '../plugins/star-rail/lib/settings.mjs'

async function fixture(t){
  const parent=resolve(tmpdir())
  const dir=await mkdtemp(join(parent,'rail-signin-plugin-'))
  t.after(async()=>{
    assert.equal(dirname(dir),parent)
    assert.match(basename(dir),/^rail-signin-plugin-[a-zA-Z0-9]{6}$/)
    await rm(dir,{recursive:true,force:true})
  })
  return dir
}
const inventory={Run:3,StartupFolder:2,StartupTask:7,Disabled:1,Managed:2,Unknown:0,ReadOnly:true,WouldPause:12}
const clean={protected:true,bound:false,hostBusy:false,worker:false,game:false,userPending:false,steamPending:false,markers:false,inventory}

test('startup setting is device-scoped, defaults off and rejects malformed or wider preferences',async t=>{
  const home=await fixture(t)
  const file=join(home,'startup-protection.json')
  assert.deepEqual(await startupSetting(home),{enabled:false,configured:false})
  await assert.rejects(saveStartupSetting(1,home),/invalid-startup-setting/)
  assert.deepEqual(await saveStartupSetting(true,home),{enabled:true,configured:true})
  assert.deepEqual(await readJSON(file),{version:1,scope:'current-user-sign-in',enabled:true})
  assert.equal((await startupSetting(join(home,'different'))).enabled,false)
  assert.deepEqual(await saveStartupSetting(false,home),{enabled:false,configured:true})
  for(const raw of ['{','null','{"version":1,"scope":"machine","enabled":true}','{"version":1,"scope":"current-user-sign-in","enabled":"true"}']){
    await writeFile(file,raw)
    await assert.rejects(startupSetting(home),/invalid-startup-setting/)
  }
})
test('preview is a count-only report and cannot imply a launch or system write',async()=>{
  const r=startupReport({...clean,inventory:{...inventory,command:'private',names:['private']}},true)
  assert.deepEqual(r.startup,{enabled:true,busy:false,userPending:false,steamPending:false,markers:false,readOnly:true,
    issue:null,gameLaunch:'standard',run:3,folder:2,packages:7,disabled:1,managed:2,unknown:0,wouldPause:12})
  assert.doesNotThrow(()=>canSetStartup(r))
  assert.match(previewCommand,/PreviewStartup -AllUserStartup/)
  assert.doesNotMatch(previewCommand,/\$ctl (Connect|ProtectProfile|Play|Restore)|Set-Item|Start-Process/)
  assert.equal(startupReport(clean,false).startup.issue,'not-selected')
  assert.equal(startupReport({...clean,protected:false},true).startup.issue,'unprotected')
  for(const field of ['worker','game','hostBusy','bound']){
    const busy=startupReport({...clean,[field]:true},true)
    assert.equal(busy.startup.issue,'busy')
    assert.throws(()=>canSetStartup(busy),/desktop-session-active/)
  }
  for(const field of ['userPending','steamPending','markers']){
    const pending=startupReport({...clean,[field]:true},true)
    assert.equal(pending.startup.issue,'pending')
    assert.throws(()=>canSetStartup(pending),/startup-recovery-pending/)
  }
  assert.equal(startupReport({...clean,markers:true,bound:true},true).pending,false)
  assert.equal(startupReport({...clean,markers:true,bound:true,userPending:true},true).pending,true)
  for(const v of [null,{...inventory,ReadOnly:false},{...inventory,Run:-1},{...inventory,Managed:null},{...inventory,WouldPause:11}]){
    const p=startupReport({...clean,inventory:v},true).startup
    assert.equal(p.issue,'unavailable')
    assert.equal(p.wouldPause,undefined)
  }
  for(const v of [{...inventory,Unknown:1},{...inventory,Disabled:1020}])
    assert.equal(startupReport({...clean,inventory:v},true).startup.issue,'unknown')
  assert.throws(()=>startupReport({...clean,bound:undefined},true),/invalid-startup-report/)
  const names=tools.find(t=>t.name==='rail_desktop').inputSchema.properties.action.enum
  assert.ok(['check','startup-on','startup-off'].every(n=>names.includes(n)))
  assert.equal(names.some(n=>/connect|restore|logon|play|pause-app/i.test(n)),false)
  const panel=await readFile(new URL('../plugins/star-rail/panel.html',import.meta.url),'utf8')
  for(const name of ['check','startup-on','startup-off'])assert.ok(panel.includes('data-desktop="'+name+'"'))
})
test('new desktop plus game defaults to one confirmation without changing desktop-only policy',async()=>{
  const vendor={ReadOnly:true,WouldPause:2,Disabled:0,Missing:0,Unknown:0}
  const route=(overrides={},mode='batch')=>startupReport({...clean,vendor,gamePathSaved:true,...overrides},true,mode).startup
  for(const mode of ['once','batch']){
    const result=route({},mode)
    assert.equal(result.gameLaunch,'combined')
    assert.equal(result.vendor.mode,mode)
    assert.equal(route({gamePathSaved:false},mode).gameLaunch,'needs-path')
    assert.equal(route({gamePathSaved:'private'},mode).gameLaunch,'needs-path')
    assert.equal(route({vendor:{...vendor,WouldPause:0,Disabled:1,Missing:1}},mode).gameLaunch,'standard')
    for(const key of ['bound','hostBusy','game','worker','markers','vendorPending','userPending','steamPending'])
      assert.equal(route({[key]:true},mode).gameLaunch,'blocked')
  }
  assert.equal(route({},'off').gameLaunch,'standard')
  assert.equal(route({vendorRunning:true}).gameLaunch,'reuse-guard')
  assert.equal(route({vendorRunning:true},'once').gameLaunch,'blocked')
  assert.equal(route({vendor:null}).gameLaunch,'blocked')
  assert.equal(route({protected:false}).gameLaunch,'blocked')
  assert.equal(startupReport(clean,false).startup.gameLaunch,'blocked')
  assert.match(previewCommand,/Test-Path.*game-path\.txt/)
  assert.doesNotMatch(previewCommand,/Get-Content|ReadAllText|Start-Process/)
  const panel=await readFile(new URL('../plugins/star-rail/panel.html',import.meta.url),'utf8')
  assert.match(panel,/data-send="nativeGame"[^>]*>启动分身和游戏/)
  assert.match(panel,/data-send="native">接入本地分身/)
  assert.match(panel,/tasks\.nativeGame=.*startup\.gameLaunch.*默认合并/)
})
test('refresh preserves native settings and uses only the device preference across fresh component folders',async t=>{
  const dir=await fixture(t)
  const device=join(dir,'device')
  const home=join(dir,'workspace')
  const env={STAR_RAIL_ASSISTANT_HOME:device,STAR_RAIL_VISION_HOME:join(dir,'vision')}
  for(const [key,value] of Object.entries(env)){
    const old=process.env[key]
    process.env[key]=value
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old})
  }
  const location=root=>join(root,'.local','native','features.json')
  const file=location(await suite(home,{sync:true}))
  await writeFile(file,JSON.stringify({pauseSteamStartup:true}))
  await suite(home,{sync:true})
  assert.equal((await readJSON(file)).pauseSteamStartup,true)
  assert.equal((await readJSON(file)).pauseAllUserStartup,undefined)
  const windows=process.platform==='win32'&&process.arch==='x64'
  await saveStartupSetting(true,device)
  await suite(home,{sync:true})
  const configured=await readJSON(file)
  assert.equal(configured.pauseAllUserStartup,windows?true:undefined)
  assert.equal(configured.pauseSteamStartup,windows?undefined:true)
  const fresh=location(await suite(join(dir,'new-version'),{sync:true}))
  assert.equal((await readJSON(fresh)).pauseAllUserStartup,windows?true:undefined)
  assert.equal((await readJSON(fresh)).pauseVendorTasks,undefined)
  await saveStartupSetting(true,device,'batch')
  await suite(home,{sync:true})
  assert.equal((await readJSON(file)).pauseVendorTasks,windows?true:undefined)
  assert.equal((await readJSON(file)).reuseVendorGuard,windows?true:undefined)
  await saveStartupSetting(true,device,'once')
  await suite(home,{sync:true})
  assert.equal((await readJSON(file)).reuseVendorGuard,windows?false:undefined)
  await saveStartupSetting(false,device)
  await suite(home,{sync:true})
  assert.equal((await readJSON(file)).pauseAllUserStartup,windows?false:undefined)
  assert.equal((await readJSON(file)).pauseVendorTasks,undefined)
  assert.equal((await readJSON(file)).reuseVendorGuard,undefined)
  await writeFile(file,'null')
  await assert.rejects(suite(home,{sync:true}),/invalid-native-features/)
  assert.equal(await readFile(file,'utf8'),'null')
})
