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
import { createCurrencyIndex,currencyIndexFile } from '../plugins/star-rail/runtime/engine.mjs'
const tmp=async t=>{
  const home=await mkdtemp(join(tmpdir(),'rail-panel-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  return home
}

test('currency library reads the right device, tolerates repeated offers, keeps namespaced effects and never writes',async t=>{
  const home=await tmp(t),other=await tmp(t)
  const file=currencyIndexFile(undefined,home,'4.8'),reader=createCurrencyIndex(file,'4.8')
  const scope={version:'4.8',runMode:'standard',season:'Voyage Into the Canvas',confirmed:true}
  const source='currency48'
  const ask=async(options,path=home)=>(await callTool('rail_library',{source,...options},path)).library
  await reader({...scope,op:'record',entries:[
    {kind:'lineup-character',name:'测试角色',fields:{bondsZh:['畅游'],positions:['back'],shopCost:3},source:'in-game'},
    {kind:'investment-environment',name:'棋盘',fields:{startingBond:'畅游'},source:'data-bank'}
  ]})
  await reader({...scope,op:'observe',seen:[{kind:'investment',name:'只有线索'}]})
  await reader({...scope,op:'recordEffects',entries:[
    {kind:'node-rule',name:'一鼓作气',effect:'敌方再行动。'},
    {kind:'investment-environment',name:'棋盘',effect:'开局额外获得畅游。'},
    ...Array.from({length:14},(_,i)=>({kind:'investment',name:'选项'+(i+1),effect:'未选效果'+(i+1)}))
  ]})
  const snap=()=>Promise.all([file,file.replace('.json','.effects.json')].map(f=>readFile(f,'utf8')))
  const start=await snap(),items=['环境/棋盘','策略/只有线索','角色/测试角色','词缀/一鼓作气','商店/一鼓作气','环境/棋盘']
  const batch=await ask({items})
  assert.equal(batch.results.length,6)
  assert.equal(batch.results[0].startingBond,'畅游')
  assert.equal(batch.results[0].effect,'开局额外获得畅游。')
  assert.equal(batch.results[1],null)
  assert.equal(batch.results[2].shopCost,3)
  assert.equal(batch.results[3].effect,'敌方再行动。')
  assert.match(batch.results[4].effect,/前台|我方/)
  assert.deepEqual(batch.results[5],batch.results[0])
  assert.equal((await ask({items},other)).results[0],null)
  assert.deepEqual(await readdir(other),[])
  assert.equal((await ask({query:'畅游'})).total,2)
  assert.equal((await ask({query:'只有线索'})).total,0)
  const head=await ask({query:'未选效果',category:'策略'}),tail=await ask({query:'未选效果',offset:10})
  assert.equal(head.total,14)
  assert.equal(head.results.length,10)
  assert.equal(tail.results.length,4)
  assert.equal(new Set([...head.results,...tail.results].map(x=>x.id)).size,14)
  assert.equal((await ask({query:'选项1'})).results[0].zh,'选项1')
  assert.equal((await ask({category:'光环',query:'未选效果'})).total,0)
  const query=await ask({query:'棋盘',category:'环境'})
  assert.equal(query.results[0].id,'环境/棋盘')
  assert.equal(query.results.filter(x=>x.id==='环境/棋盘').length,1)
  assert.equal(query.entries,query.effects+1)
  assert.doesNotMatch(JSON.stringify(query),/pending|checked|data-bank|in-game/)
  for(const x of [{items:[]},{items:['角色/../秘密']},{items:['角色/123456']},{items:['未知/棋盘']},
        {items:Array(101).fill('环境/棋盘')},{items,query:'棋盘'},{items,category:'环境'},
        {items,source:'wiki'},{source:'currency47'},{query:'x',category:'无此类'}])await assert.rejects(ask(x))
  await assert.rejects(callTool('rail_preferences',{kinds:['relic','relic']},home))
  const plugin=fileURLToPath(new URL('../plugins/star-rail/cli.mjs',import.meta.url))
  const cli=(...args)=>spawnSync(process.execPath,[plugin,'currency',...args],{encoding:'utf8',windowsHide:true,env:{...process.env,STAR_RAIL_ASSISTANT_HOME:home}})
  const r=cli('4.8','standard',...items)
  assert.equal(r.status,0,r.stderr)
  assert.deepEqual(JSON.parse(r.stdout),batch)
  assert.equal(JSON.parse(cli('4.8','standard','--search','畅游').stdout).total,2)
  assert.equal(cli('4.7','standard',...items).status,1)
  assert.equal(cli('4.8','overclock',...items).status,1)
  assert.deepEqual(start,await snap())
  assert.deepEqual(await readdir(home),['currency'])
})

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
  const ids=[...html.matchAll(/\bid="([\w-]+)"/g)].map(m=>m[1])
  assert.equal(new Set(ids).size,ids.length,'panels must not overwrite another control')
  assert.ok(ids.includes('librarySource') && ids.includes('source'))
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
