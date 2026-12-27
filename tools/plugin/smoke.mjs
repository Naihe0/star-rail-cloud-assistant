// Manual integration test. No ChatGPT account, model calls, browser, or personal config.
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { dirname, join, resolve } from 'node:path'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { strict as assert } from 'node:assert'
import { fileURLToPath, pathToFileURL } from 'node:url'

const source=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL('../../',import.meta.url))
const version=JSON.parse(readFileSync(join(source,'plugins/star-rail/plugin.json'),'utf8')).version
const tmp=mkdtempSync(join(tmpdir(),'star-rail-test-'))
const cwd=join(tmp,'empty')
const allowed=new Set(['PATH','SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','PATHEXT','TEMP','TMP','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMDATA','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'])
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.has(k.toUpperCase())))
for (const k of ['CODEX_HOME','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','XDG_CACHE_HOME','STAR_RAIL_ASSISTANT_HOME']) {
  // Resolve the Windows known folder under the disposable profile as well.
  env[k]=process.platform==='win32'&&k==='LOCALAPPDATA'?join(env.USERPROFILE,'AppData','Local'):join(tmp,k)
  mkdirSync(env[k],{recursive:true})
}
mkdirSync(cwd)
const options={cwd,env,windowsHide:true}
const codex=process.platform==='win32'?'codex.exe':'codex'
function run(file,...args){
  const out=spawnSync(file,args,{...options,encoding:'utf8',timeout:30000})
  if (out.status!==0)throw out.error??Error(out.stderr.slice(0,500))
  return JSON.parse(out.stdout)
}
async function listSkills(){
  const child=spawn(codex,['app-server','--stdio'],options)
  const lines=createInterface({input:child.stdout})
  const send=msg=>child.stdin.write(JSON.stringify(msg)+'\n')
  child.stderr.resume()
  const timeout=setTimeout(()=>child.kill(),25000)
  let skills,railName
  try {
    send({id:1,method:'initialize',params:{clientInfo:{name:'rail_smoke',title:'Plugin check',version},capabilities:{experimentalApi:true}}})
    for await (const line of lines){
      const msg=JSON.parse(line)
      if(msg.error)throw Error(msg.error.message)
      if(msg.id===1){
        send({method:'initialized'})
        send({id:2,method:'skills/list',params:{cwds:[cwd],forceReload:true}})
      }
      if(msg.id===2){
        skills=msg.result.data[0].skills.filter(s=>s.enabled&&s.name.startsWith('star-rail:'))
        send({id:3,method:'mcpServerStatus/list',params:{limit:100}})
      }
      if(msg.id===3){
        const servers=msg.result.data
        const rail=servers.find(s=>Object.hasOwn(s.tools??{},'rail_status'))
        if(!rail)throw Error('Missing MCP tools '+JSON.stringify(servers.map(s=>[s.name,Object.keys(s.tools??{}).slice(0,2)])))
        for(const tool of ['rail_status','rail_plan','rail_control','rail_history','rail_panel','rail_overview','rail_preferences','rail_set_model'])assert.ok(rail.tools[tool],tool)
        console.log(JSON.stringify({server:rail.name,tools:Object.keys(rail.tools)}))
        if(process.platform!=='win32'||process.arch!=='x64')return skills
        railName=rail.name
        send({id:4,method:'thread/start',params:{cwd,ephemeral:true}})
      }
      if(msg.id===4){
        send({id:5,method:'mcpServer/tool/call',params:{threadId:msg.result.thread.id,server:railName,
          tool:'rail_desktop',arguments:{action:'check'}}})
      }
      if(msg.id===5){
        if(msg.result.isError)throw Error(msg.result.content[0].text)
        const value=msg.result.structuredContent
        assert.equal(value.version,version)
        assert.equal(value.operation.result.startup.readOnly,true)
        assert.equal(value.operation.result.startup.gameLaunch,'blocked')
        console.log(JSON.stringify({desktop:'checked',readOnly:true}))
        return skills
      }
    }
    throw Error('skills/list did not return')
  } finally {
    clearTimeout(timeout)
    child.stdin.end()
    await new Promise(done=>{
      if(child.exitCode!==null||child.signalCode!==null)return done()
      const grace=setTimeout(()=>child.kill(),3000)
      child.once('close',()=>{clearTimeout(grace);done()})
    })
  }
}
try {
  const market=run(codex,'plugin','marketplace','add',source,'--json')
  assert.equal(market.marketplaceName,'star-rail-tools')
  const installed=run(codex,'plugin','add','star-rail@star-rail-tools','--json')
  assert.equal(installed.version,version)
  const skills=await listSkills()
  for(const name of ['daily','quests','setup','universe','desktop','lab','schedules']){
    const skill=skills.find(s=>s.name==='star-rail:'+name)
    assert.ok(skill?.path.includes('cache')&&skill.path.includes(tmp),name+' missing from test cache')
  }
  const cli=join(dirname(skills[0].path),'..','..','cli.mjs')
  const check=run(process.execPath,cli,'init-offline')
  assert.equal(check.result,'done')
  assert.equal(check.version,version)
  assert.equal(check.dataHome,env.STAR_RAIL_ASSISTANT_HOME)
  const {root}=run(process.execPath,cli,'suite')
  const native=await import(pathToFileURL(join(root,'native/currency-prep.mjs')).href)
  assert.equal(typeof native.createNativePreparation,'function')
  const library=run(process.execPath,cli,'currency','4.8','standard','策略/黄金期货','策略/未收录测试项')
  assert.equal(library.results[0]?.name,'黄金期货')
  assert.equal(library.results[1],null)
  console.log(JSON.stringify({version,skills:skills.map(s=>s.name),jpeg:check.jpeg,offline:check.result}))
} finally {
  rmSync(tmp,{recursive:true,force:true,maxRetries:3})
}
