import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { runWorkflow, compressViewport, decodeTrainingJpeg, openGameSession } from '../runtime/engine.mjs'
import { getPreferences, version } from './settings.mjs'

export async function check(home) {
  const {file,configured,profile}=await getPreferences(home)
  const fixture = JSON.parse(await readFile(new URL('../runtime/automation/sample-daily.json',import.meta.url),'utf8'))
  let i=0, now
  const daily = await runWorkflow(fixture.intent, {
    async observe() {
      const frame=fixture.frames[i++]
      now=frame?.decisionAt??frame?.observation?.capturedAt
      return frame
    },
    async execute() {} // Synthetic observations never have a browser.
  }, {now:()=>now})
  const actions=daily.steps.filter(s=>s.mode==='action').map(s=>s.action)
  if(!isDeepStrictEqual(actions,fixture.expected)||daily.result.mode!==fixture.expectedResult)throw Error('replay-failed')
  const jpeg=await compressViewport({width:160,height:90,data:new Uint8Array(160*90*4).fill(30)})
  const img=await decodeTrainingJpeg(jpeg)
  const game=await openGameSession({}, {profileFile:file,captureTraining:false,screenAssist:false,duObjectAssist:false,uiObjectAssist:false})
  const view=await game.inspect(jpeg,{scope:'daily'})
  if(img.width!==160||img.height!==90||view.kind!=='unknown')throw Error('invalid-codec-or-false-positive')
  return {version:await version(), configured, preferredStageKinds:profile.preferredStageKinds,
    mode:'offline', jpeg:true, actions,result:daily.result.mode, browser:'not-tested'}
}
