import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { mkdtemp,rm,mkdir,readFile,writeFile,readdir } from 'node:fs/promises'
import { localPanel } from '../plugins/star-rail/lib/panel.mjs'
import { panelURI,panelMime,callTool } from '../plugins/star-rail/lib/tools.mjs'
import { models,selectModel,modelOptions,fetchPack } from '../plugins/star-rail/lib/models.mjs'
const tmp=async t=>{
  const home=await mkdtemp(join(tmpdir(),'rail-panel-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  return home
}

test('loopback dashboard has a private bearer, origin checks and an exact typed tool surface',async t=>{
  const home=await tmp(t)
  const panel=await localPanel({home})
  t.after(panel.close)
  const url=new URL(panel.url)
  const key=url.hash.slice(1)
  assert.equal(url.hostname,'127.0.0.1')
  assert.equal(key.length,64)
  const page=await fetch(url)
  assert.equal(page.status,200)
  assert.ok(page.headers.get('content-security-policy').includes("frame-ancestors 'none'"))
  const html=await page.text()
  assert.ok(!html.includes(key))
  assert.ok(!html.includes(home))
  const request=async(name,args,headers={})=>fetch(url.origin+'/api',{method:'POST',
    headers:{origin:url.origin,'x-rail':key,'content-type':'application/json',...headers},body:JSON.stringify({name,args})})
  assert.equal((await request('rail_overview',{}, {origin:'https://example.com'})).status,403)
  assert.equal((await request('rail_overview',{}, {'x-rail':'x'})).status,403)
  assert.equal((await request('rail_overview',{}, {'content-type':'text/plain'})).status,403)
  assert.equal((await request('install-model',{id:'du'})).status,400)
  assert.equal((await request('rail_set_model',{id:'screen',enabled:true,path:'private'})).status,400)
  assert.equal((await request('rail_preferences',{kinds:['relic','ornament']})).status,200)
  const plan=await (await request('rail_plan',{goal:'daily',budget:40})).json()
  const active=await (await request('rail_overview',{})).json()
  assert.deepEqual(active.job,plan.job)
  assert.equal(active.job.available,40)
  assert.deepEqual(active.kinds,['relic','ornament'])
  assert.ok(!JSON.stringify(active).includes(home))
  const replay=await request('rail_control',{id:plan.job.id,action:'pause'})
  assert.equal((await replay.json()).job.status,'paused')
  assert.equal((await callTool('rail_panel',{},home)).job.status,'paused')
})

test('MCP Apps resource is discoverable and served intact with real structured output',async t=>{
  const home=await tmp(t)
  const file=fileURLToPath(new URL('../plugins/star-rail/server.mjs',import.meta.url))
  const init=['initialize',{protocolVersion:'2025-11-25'}]
  const input=[init,['tools/list'],['resources/list'],['resources/read',{uri:panelURI}],
    ['tools/call',{name:'rail_panel'}],['resources/read',{uri:'file:///private'}]]
    .map(([method,params={}],i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,method,params})).join('\n')+'\n'
  const out=spawnSync(process.execPath,[file],{cwd:home,env:{...process.env,STAR_RAIL_ASSISTANT_HOME:home},encoding:'utf8',input})
  assert.equal(out.status,0,out.stderr)
  const [hello,list,resources,read,result,blocked]=out.stdout.trim().split(/\r?\n/).map(x=>JSON.parse(x))
  assert.ok(hello.result.capabilities.resources)
  assert.deepEqual(list.result.tools.filter(x=>x._meta?.ui).map(x=>x._meta.ui.resourceUri),[panelURI])
  assert.equal(resources.result.resources[0].mimeType,panelMime)
  assert.equal(read.result.contents[0].text,await readFile(new URL('../plugins/star-rail/panel.html',import.meta.url),'utf8'))
  assert.equal(result.result.structuredContent.job,null)
  assert.ok(blocked.error)
  assert.deepEqual(await readdir(home),[])
})

test('model toggles reject unverified files and never allow arbitrary URL or path selection',async t=>{
  const home=await tmp(t),root=join(home,'vision')
  const initial=await models(home,root)
  assert.ok(initial.every(e=>!e.enabled&&e.state==='missing'))
  await assert.rejects(()=>selectModel('du',true,home,root),/missing/)
  await assert.rejects(()=>fetchPack('https://example.org/test',root))
  await assert.rejects(()=>selectModel('jade',true,home,root))
  await assert.rejects(()=>callTool('rail_set_model',{id:'du',enabled:'true'},home))
  await mkdir(join(root,'pretrained','v0.3.0'),{recursive:true})
  await writeFile(join(root,'pretrained','v0.3.0','ui-yolo11n.npz'),'invalid')
  await writeFile(join(home,'models','screen-model.bin'),'invalid')
  assert.deepEqual((await models(home,root)).map(x=>x.state),['invalid','invalid','missing','missing'])
  await assert.rejects(()=>selectModel('ui',true,home,root))
  await assert.rejects(()=>fetchPack('ui',root))
  const off=await modelOptions(home,root)
  assert.equal(off.uiObjectAssist||off.duObjectAssist||off.screenAssist,false)
  await selectModel('ui',false,home,root)
  assert.equal((await models(home,root))[1].enabled,false)
})
