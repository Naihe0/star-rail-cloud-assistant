#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { check } from './lib/check.mjs'
import { setup, setupWorkspace, setKinds, getPreferences, version, dataHome } from './lib/settings.mjs'
import { callTool } from './lib/tools.mjs'
import { fetchPack,importScreen,models,selectModel } from './lib/models.mjs'

async function run(argv) {
  const workspace=argv[0]==='--workspace'
  if(workspace)process.env.STAR_RAIL_ASSISTANT_HOME=resolve('.local','plugin-state')
  const [command='check',...args]=workspace?argv.slice(1):argv
  if(Number(process.versions.node.split('.')[0])<24)throw Error('请使用 Node.js 24 或更新版本。')
  if (!['prefer','plan','control','history','status','model','install-model','import-screen'].includes(command)&&args.length)throw Error('unexpected-argument')
  if(workspace&&['init','plan','prefer','panel','control','model','import-screen'].includes(command)){
    await setupWorkspace(dataHome())
  }
  switch(command) {
    case 'panel': {
      const {localPanel}=await import('./lib/panel.mjs')
      const {url}=await localPanel()
      return {url,scope:'local',idleMinutes:15}
    }
    case 'overview':return callTool('rail_overview')
    case 'models':return models()
    case 'model':if(args.length===2&&['on','off'].includes(args[1]))return selectModel(args[0],args[1]==='on');break
    case 'install-model':if(args.length===1)return fetchPack(args[0]);break
    case 'import-screen':if(args.length===1)return importScreen(args[0]);break
    case 'status': if(args.length<=1)return callTool('rail_status',args.length?{id:args[0]}:{});break
    case 'history': if(args.length<=1)return callTool('rail_history',args.length?{limit:Number(args[0])}:{});break
    case 'control': if(args.length===2)return callTool('rail_control',{id:args[0],action:args[1]});break
    case 'plan': {
      const [goal,amount,...kinds]=args
      return callTool('rail_plan',{goal,budget:amount===undefined?0:Number(amount),...(kinds.length?{kinds}:{})})
    }
    case 'init': await setup(); return {...await check(),dataHome:dataHome()}
    case 'check': return check()
    case 'prefer': return {preferredStageKinds:await setKinds(args)}
    case 'entry': {
      const path = new URL('./cloud.mjs',import.meta.url)
      const {configured}=await getPreferences()
      return {version:await version(),configured,entry:path.href,...(workspace?{home:dataHome(),storage:'workspace'}:{}),
        statement:'const rail = await import('+JSON.stringify(path.href)+')'}
    }
    case 'where': return {plugin:fileURLToPath(new URL('./',import.meta.url)),dataHome:dataHome()}
    default: throw Error('Usage: node cli.mjs init | check | entry | where | prefer | plan | status | history | control | panel | overview | models | model | install-model | import-screen')
  }
  throw Error('unexpected-argument')
}
try { console.log(JSON.stringify(await run(process.argv.slice(2)),null,2)) }
catch(e){console.error(e.message); process.exitCode=1}
