import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,readFile,writeFile,mkdir,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL,fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { Script } from 'node:vm'
import { connect,compressViewport } from '../plugins/star-rail/cloud.mjs'
import { goals,planJob,statusJob,controlJob } from '../plugins/star-rail/lib/jobs.mjs'
import { callTool,tools } from '../plugins/star-rail/lib/tools.mjs'
import { modelOptions,selectModel,models,screenFile } from '../plugins/star-rail/lib/models.mjs'
import { prepare } from '../plugins/star-rail/lib/provision.mjs'
import { suite,lookup } from '../plugins/star-rail/lib/suite.mjs'
import { loadScreenModel } from '../plugins/star-rail/runtime/engine.mjs'
import { schedules } from '../plugins/star-rail/lib/operations.mjs'

const fixture=async t=>{
  const dir=await mkdtemp(join(tmpdir(),'rail-09-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}
const identity={sessionId:'sim',cycleId:'past',auth:'ready',blocker:'none',screenVerified:true}
const tab=async()=>{
  const jpeg=await compressViewport({width:960,height:540,data:new Uint8Array(960*540*4).fill(44)})
  return {getScreenshot:()=>jpeg,getAXState:()=> 'example',click(){assert.fail()},pressKey(){assert.fail()}}
}
test('dashboard exposes the same goals as the journal, and no arbitrary operations',async()=>{
  const body=await readFile(new URL('../plugins/star-rail/panel.html',import.meta.url),'utf8')
  new Script(body.split('<script>')[1].split('</script>')[0])
  assert.deepEqual([...body.matchAll(/data-goal="(\w+)"/g)].map(m=>m[1]).sort(),[...goals].sort())
  assert.deepEqual(goals,tools.find(t=>t.name==='rail_plan').inputSchema.properties.goal.enum)
  assert.equal(new Set([...body.matchAll(/\bid="([\w-]+)"/g)].map(m=>m[1])).size,[...body.matchAll(/\bid="([\w-]+)"/g)].length)
  for(const [name,args] of [['rail_lab',{action:'collect',session:'../../bad'}],['rail_prepare',{only:'other'}],
    ['rail_desktop',{action:'Connect'}],['rail_prepare',{url:'https://example.org'}],['rail_behavior',{captureTraining:'on'}],
    ['rail_schedule',{action:'create'}],['rail_library',{query:'a'.repeat(90)}]]){
    await assert.rejects(()=>callTool(name,args),/invalid-tool-or-arguments/)
  }
})

test('distilled public classifier only contains quantized coefficients, no per-image reference vectors',async t=>{
  const home=await fixture(t),root=join(home,'vision')
  const result=await prepare(home,{root,only:'screen'})
  assert.equal(result.state,'ready')
  const pack=await loadScreenModel(screenFile(home))
  assert.equal(pack.refs,undefined)
  assert.equal(pack.codes.length,16)
  assert.equal(pack.coefficients.length,16*3312)
  assert.equal((await modelOptions(home,root)).screenAssist,true)
  await selectModel('screen',false,home,root)
  for(const name of ['du','jade','ui'])await selectModel(name,false,home,root)
  assert.equal((await prepare(home,{root})).state,'ready')
  assert.ok((await models(home,root)).every(m=>!m.enabled))
  const bytes=await readFile(screenFile(home));bytes[820]^=1
  await writeFile(screenFile(home),bytes)
  assert.equal((await prepare(home,{root,only:'screen'})).state,'partial')
  assert.equal((await models(home,root))[0].state,'invalid')
})

test('journal binds each gameplay mode to its own permission and cannot borrow an ordinary power budget',async t=>{
  const home=await fixture(t),gameTab=await tab()
  for(const goal of goals.filter(g=>!['daily','stage','inspect'].includes(g))){
    await assert.rejects(()=>planJob({goal,budget:40,kinds:['relic']},home),/invalid-job-plan/)
    const {job}=await callTool('rail_plan',{goal},home)
    const session=await connect(gameTab,{home,verify:()=>identity,jobId:job.id})
    try{
      await assert.rejects(()=>session.job.checkScope(goal))
      await session.observe()
      assert.equal((await session.job.checkScope(goal)).goal,goal)
      await assert.rejects(()=>session.job.checkScope('claims'))
      await assert.rejects(()=>session.job.checkScope('stage'))
      await assert.rejects(()=>session.job.checkScope(goal==='currency'?'du':'currency'))
      assert.equal(typeof session.game.runDuRooms,goal==='du'?'function':'undefined')
      assert.equal(typeof session.game.currencyIndex,goal==='currency'?'function':'undefined')
      assert.equal(typeof session.game.inspectCurrencyRoster,goal==='currency'?'function':'undefined')
      const book={version:'4.7',season:'Voyage Into the Canvas'}
      if(goal==='currency'){
        const state=await session.game.currencyIndex(book)
        assert.ok(state.firstUse && state.seeded>=189 && state.next==='check-data-bank')
        assert.equal((await session.game.currencyIndex(book)).firstUse,false)
        const journal=JSON.parse(await readFile(join(home,'currency','4.7-voyage.json'),'utf8'))
        assert.deepEqual(journal.entries,[])
        const unit=await session.game.currencyIndex({...book,op:'lookup',kind:'lineup-character',name:'星期日'})
        assert.deepEqual(unit.fields.roles,['support'])
        const active={...book,version:'4.8'}
        assert.equal((await session.game.currencyIndex(active)).firstUse,true)
        const ref={kind:'lineup-character',name:'星期日'}
        assert.equal(await session.game.currencyIndex({...active,op:'lookup',...ref}),null)
        const entry={...ref,fields:{roles:['support']},source:'data-bank'}
        await session.game.currencyIndex({...active,op:'record',confirmed:true,entries:[entry]})
        const live=JSON.parse(await readFile(join(home,'currency','4.8-voyage.json'),'utf8'))
        assert.deepEqual(live.entries,[entry])
        assert.deepEqual(await session.game.currencyIndex({...book,op:'context'}),[])
        await assert.rejects(session.game.currencyIndex({...active,version:'4.9'}))
      }else await assert.rejects(session.game.scan({strategy:{family:'currency',...book}}),/wrong-play-mode/)
      if(session.game.start){
        assert.throws(()=>session.game.start({...identity,flow:'universe',plan:{family:'planar',goal:'planar_extract'}}))
        assert.throws(()=>session.game.start({...identity,flow:'daily'}))
      }
      await controlJob(job.id,'pause',home)
      if(goal==='currency')await assert.rejects(session.game.currencyIndex(book))
      await assert.rejects(()=>session.job.checkScope(goal))
      await controlJob(job.id,'stop',home)
    }finally{await session.close()}
  }
})

test('real inference counts survive close, rebind and finish without double counting',async t=>{
  const home=await fixture(t)
  await prepare(home,{root:join(home,'v'),only:'screen'})
  const job=await planJob({goal:'inspect'},home)
  let total=0
  for(let round=0;round<2;round++){
    if(round)await controlJob(job.id,'resume',home)
    const session=await connect(await tab(),{home,jobId:job.id,verify:()=>identity})
    try{
      assert.equal(session.game.screenModel.status,'ready')
      await session.game.scan({...identity,scope:'daily',maxFrames:1})
      assert.ok(session.game.modelUsage.screen.calls>0)
      total+=session.game.modelUsage.screen.calls
      assert.equal((await statusJob(job.id,home)).usage.screen.calls,total)
      if(round)await session.job.finish()
    }finally{await session.close()}
  }
  assert.equal((await statusJob(job.id,home)).usage.screen.calls,total)
})

test('standalone source components and bilingual records work without checkout and reject modifications',async t=>{
  const home=await fixture(t)
  const root=await suite(home,{sync:true})
  for(const key of ['native/windows/control.ps1','native/lumine/setup.ps1','vision/task.py','docs/playbook.md','vision/ui_review.py']){
    assert.ok((await readFile(join(root,key))).length>100)
  }
  assert.equal(typeof (await import(pathToFileURL(join(root,'native/travel-agent.mjs')))).openTravelAgent,'function')
  const src=await import(pathToFileURL(join(root,'automation/decode-jpeg.mjs')))
  assert.equal((await src.decodeTrainingJpeg((await tab()).getScreenshot())).width,960)
  const result=await lookup({query:'三月七',detail:true},home)
  assert.ok(result.entries>5000&&result.total>0&&result.details.length)
  await writeFile(join(root,'native/windows/control.ps1'),'modified')
  await assert.rejects(()=>suite(home),/component-changed/)
})

test('device and workspace resolve the same record, fail closed on missing link and cannot switch mid-batch',async t=>{
  const base=await fixture(t),other=await fixture(t)
  const cli=fileURLToPath(new URL('../plugins/star-rail/cli.mjs',import.meta.url))
  const env={...process.env,HOME:base,USERPROFILE:base,LOCALAPPDATA:base,XDG_DATA_HOME:base}
  delete env.STAR_RAIL_ASSISTANT_HOME
  const exec=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{env,cwd,encoding:'utf8'})
  assert.equal(JSON.parse(exec(base,'link-workspace').stdout).linked,true)
  const original=JSON.parse(exec(other,'plan','events').stdout)
  assert.equal(JSON.parse(exec(base,'--workspace','status').stdout).job.id,original.job.id)
  assert.match(exec(other,'link-workspace').stderr,/active-job-exists/)
  await writeFile(join(base,'.local/plugin-state/.rail-home'),'{}')
  assert.match(exec(base,'status').stderr,/workspace-unavailable/)
})

test('only this host’s related schedule counts are returned to the panel',async t=>{
  const base=await fixture(t)
  for(const [n,name] of ['星轨助手','星穹铁道','another private title'].entries()){
    const dir=join(base,'automations',String(n))
    await mkdir(dir,{recursive:true})
    await writeFile(join(dir,'automation.toml'),'name = "'+name+'"\nstatus = "'+(n===1?'PAUSED':'ACTIVE')+'"\nprompt = "'+(n===0?'star-rail:daily':'hidden')+'"\n')
  }
  assert.deepEqual(await schedules(base),{active:1,paused:1,linked:1})
})
