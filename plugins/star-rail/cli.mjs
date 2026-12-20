#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { check } from './lib/check.mjs'
import { setup, setKinds, getPreferences, version, dataHome } from './lib/settings.mjs'

async function run([command='check',...args]) {
  if(Number(process.versions.node.split('.')[0])<24)throw Error('请使用 Node.js 24 或更新版本。')
  if (command!=='prefer'&&args.length)throw Error('unexpected-argument')
  switch(command) {
    case 'init': await setup(); return {...await check(),dataHome:dataHome()}
    case 'check': return check()
    case 'prefer': return {preferredStageKinds:await setKinds(args)}
    case 'entry': {
      const path = new URL('./cloud.mjs',import.meta.url)
      const {configured}=await getPreferences()
      return {version:await version(),configured,entry:path.href,
        statement:'const rail = await import('+JSON.stringify(path.href)+')'}
    }
    case 'where': return {plugin:fileURLToPath(new URL('./',import.meta.url)),dataHome:dataHome()}
    default: throw Error('Usage: node cli.mjs init | check | entry | where | prefer [relic ornament calyx]')
  }
}
try { console.log(JSON.stringify(await run(process.argv.slice(2)),null,2)) }
catch(e){console.error(e.message); process.exitCode=1}
