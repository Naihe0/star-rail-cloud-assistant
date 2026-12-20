import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { checkStorage, connect, compressViewport, preview, version } from '../plugins/star-rail/cloud.mjs'
import { getPreferences, setKinds, setup } from '../plugins/star-rail/lib/settings.mjs'
import { check } from '../plugins/star-rail/lib/check.mjs'

const homeFor = async t => {
  const home = await mkdtemp(join(tmpdir(),'rail plugin 星 '))
  t.after(()=>rm(home,{recursive:true,force:true}))
  return home
}
const root = new URL('../plugins/star-rail/',import.meta.url)
test('workspace mode uses the same private folder in the CLI and Chrome while preserving device history',async t=>{
  const base=await homeFor(t)
  const normal=join(base,'default')
  const dir=join(base,'.local','plugin-state')
  const run=(...args)=>{
    const r=spawnSync(process.execPath,[fileURLToPath(new URL('cli.mjs',root)),...args],{
      cwd:base,env:{...process.env,STAR_RAIL_ASSISTANT_HOME:normal},encoding:'utf8'})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  assert.equal(run('--workspace','status').job,null)
  assert.deepEqual(await readdir(base),[])
  assert.deepEqual(await checkStorage(dir),{writable:true,status:'ready'})
  assert.deepEqual(await readdir(dir),[])
  await assert.rejects(()=>checkStorage('relative'))
  const reserved=join(base,'file')
  await writeFile(reserved,'original')
  assert.equal((await checkStorage(reserved)).writable,false)
  assert.equal(await readFile(reserved,'utf8'),'original')
  run('--workspace','init-offline')
  const {home,storage}=run('--workspace','entry')
  assert.equal(storage,'workspace')
  assert.equal(home,dir)
  assert.equal(await readFile(join(dir,'.gitignore'),'utf8'),'*\n')
  const {job}=run('--workspace','plan','inspect')
  const jpeg=await compressViewport({width:320,height:180,data:new Uint8Array(320*180*4).fill(62)})
  const tab={getAXState(){return 'mock'},getScreenshot(){return jpeg},click(){assert.fail()}}
  const session=await connect(tab,{home,jobId:job.id,verify:state=>state==='mock'?{
    auth:'ready',blocker:'none',screenVerified:true,sessionId:'test',cycleId:'today'}:null})
  try{
    assert.equal((await session.job.status()).next,'verify-frame')
    await session.observe()
    assert.equal((await session.job.status()).next,'ready')
    assert.equal(run('--workspace','status').job.id,job.id)
    assert.equal(run('status').job,null)
    await session.job.finish()
  }finally{await session.close()}
  assert.equal(run('--workspace','status').job.status,'finished')
})
test('marketplace points to a portable package, onboarding and skill links',async()=>{
  const catalog=JSON.parse(await readFile(new URL('../.agents/plugins/marketplace.json',import.meta.url)))
  const manifest=JSON.parse(await readFile(new URL('plugin.json',root)))
  assert.equal(catalog.plugins[0].name,manifest.name)
  assert.equal(catalog.plugins[0].source.path,'./plugins/star-rail')
  assert.equal(await version(),manifest.version)
  assert.ok((await readFile(new URL(manifest.extensions['com.openai'].onboardingSkill,root),'utf8')).includes('name: setup'))
  for(const skill of await readdir(new URL('skills/',root))) {
    const url=new URL('skills/'+skill+'/SKILL.md',root)
    const body=await readFile(url,'utf8')
    assert.ok(body.startsWith('---\nname: '+skill+'\n'))
    for(const [,path] of body.matchAll(/\]\(([^)]+)\)/g)){
      assert.ok(new URL(path,url).href.startsWith(root.href))
      assert.ok((await readFile(new URL(path,url))).length)
    }
  }
})
test('installation outside a checkout, dry check, and durable personal settings',async t=>{
  const home=await homeFor(t)
  const first=await check(home)
  assert.equal(first.configured,false)
  assert.equal(first.browser,'not-tested')
  assert.equal(first.result,'done')
  assert.deepEqual(await readdir(home),[])
  const run=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('cli.mjs',root)),...args],
    {cwd:home,env:{...process.env,STAR_RAIL_ASSISTANT_HOME:home},encoding:'utf8'})
  assert.equal(run('init-offline').status,0)
  assert.equal(run('prefer','relic','ornament').status,0)
  assert.deepEqual((await setup(home)).preferredStageKinds,['relic','ornament'])
  assert.equal(JSON.parse(run('entry').stdout).entry,new URL('cloud.mjs',root).href)
  await assert.rejects(()=>setKinds(['relic','relic'],home))
  await assert.rejects(()=>setKinds(['refill'],home))
  await writeFile(join(home,'profile.json'),'{bad')
  await assert.rejects(()=>getPreferences(home))
  await assert.rejects(()=>setup(home))
  assert.equal(await readFile(join(home,'profile.json'),'utf8'),'{bad')
})
test('the installed engine performs JPEG capture and never promotes a blank or unverified view',async t=>{
  const home=await homeFor(t)
  const jpeg=await compressViewport({width:1120,height:630,data:new Uint8Array(1120*630*4).fill(64)})
  let state='verified-example',calls=0
  const tab={click(){assert.fail()},getAXState(){return state},getScreenshot(){return jpeg}}
  const {game,observe,close}=await connect(tab,{home,verify:ax=>{
    calls++
    return ax==='verified-example'?{auth:'ready',blocker:'none',sessionId:'test',cycleId:'test-cycle',screenVerified:true}:{auth:'unknown'}
  }})
  const p=await preview(tab)
  assert.equal(p.width,1120)
  const scan=()=>game.scan({observe,sessionId:'test',cycleId:'test-cycle',maxFrames:1,scope:'daily'})
  assert.equal((await scan()).view.kind,'unknown')
  state='other'
  assert.equal((await scan()).mode,'agent')
  state='登录失效'
  assert.equal((await scan()).mode,'stop')
  state='verified-example'
  assert.equal((await scan()).mode,'stop')
  assert.equal(calls,2)
  await close()
})
