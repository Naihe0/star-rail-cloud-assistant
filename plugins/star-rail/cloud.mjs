// Import this file in the same JS environment as the bound Chrome tab.
import { openGameSession, decodeTrainingJpeg, resizeViewport, compressViewport } from './runtime/engine.mjs'
import { getPreferences, version } from './lib/settings.mjs'
import { stageBatch } from './lib/stage.mjs'
import { jobDriver } from './lib/jobs.mjs'
import { modelOptions } from './lib/models.mjs'
export { version, decodeTrainingJpeg, resizeViewport, compressViewport }
export { checkStorage } from './lib/settings.mjs'
export { reviewJpeg } from './runtime/engine.mjs'

export async function preview(tab, width=960) {
  if(!Number.isInteger(width)||width<320||width>1920) throw Error('preview-width')
  const shot=await tab.getScreenshot({emit:false})
  const image=await decodeTrainingJpeg(shot)
  const jpeg=image.width>width?await compressViewport(resizeViewport(image,width),82):shot
  return {width:image.width,height:image.height,jpeg}
}

export async function connect(tab,{verify,home,captureTraining=false,jobId}={}) {
  if(!tab || typeof tab.click!=='function'||typeof tab.getAXState!=='function'||typeof verify!=='function') {
    throw Error('请提供当前的游戏标签页与逐帧核验函数。')
  }
  const settings=await getPreferences(home)
  const driver=jobId===undefined?undefined:jobDriver(jobId,home)
  let closed=false,dispatch
  const allow=async()=>{
    if(closed)throw Error('session-closed')
    if(driver){
      if(!dispatch)throw Error('input-outside-workflow')
      await driver.guard(dispatch)
    }
  }
  const bound={
    async click(point){await allow();return tab.click(point)},
    async pressKey(...args){await allow();return tab.pressKey(...args)},
    getAXState:opts=>tab.getAXState(opts),
    async getAXStateAndScreenshot(opts) {
      if(typeof tab.getAXStateAndScreenshot==='function') return tab.getAXStateAndScreenshot(opts)
      const state=await tab.getAXState(opts)
      const screenshot=await tab.getScreenshot({emit:false})
      return {state,screenshot}
    }
  }
  const engine=await openGameSession(bound,{profileFile:settings.file,captureTraining,...await modelOptions(home)})
  const inspect=async (state,capturedAt)=>{
    if(typeof state==='string') {
      if(/异地登录|其他设备登录|logged in (?:on|from) another device/i.test(state))return {auth:'remoteLogin'}
      if(/请完成安全验证|请输入验证码|complete the captcha/i.test(state))return {auth:'captcha'}
      if(/登录失效|登录已过期|登录状态失效|session expired/i.test(state))return {auth:'expired'}
    }
    return await verify(state,capturedAt)
  }
  const observe=engine.createObserver(async(state,capturedAt)=>{
    if(closed)throw Error('session-closed')
    const evidence=await inspect(state,capturedAt)
    if(driver)await driver.verify(evidence)
    return evidence
  })
  async function close(){
    closed=true
    await Promise.all([engine.closeUiDetector(),engine.closeDuDetector(),driver?.detach()])
  }
  async function within(permission,fn){
    if(dispatch||closed)throw Error('session-busy-or-closed')
    dispatch=permission
    try{return await fn()}finally{dispatch=undefined}
  }
  const batch=plan=>{
    const b=stageBatch({game:engine,observe,beforeInput:driver?.reserve},plan)
    return {review:b.review,submit:input=>within('stage',()=>b.submit(input))}
  }
  const game=driver?Object.freeze({
    scan:options=>engine.scan({...options,observe}),
    inspect:engine.inspect,inspectUiObjects:engine.inspectUiObjects,prepareUiDetector:engine.prepareUiDetector,
    get uiModel(){return engine.uiModel},get screenModel(){return engine.screenModel},
    watchBattle:options=>engine.watchBattle({...options,observe}),
    runDailyClaims:options=>within('claims',async()=>{
      const result=await engine.runDailyClaims({...options,observe,onReceipt:async(r,jpeg)=>{
        await driver.receipt(r)
        await options.onReceipt?.(r,jpeg)
      }})
      if(result.mode!=='stop'&&result.training?.tiers){
        const {activity,tiers}=result.training
        await driver.progress({activity,claimedTiers:tiers.filter(s=>s==='claimed').length})
      }
      return result
    }),
    runBattleResume:options=>within('stage',async()=>{
      const job=await driver.guard('stage')
      if(job.pending.kind!==options.family)throw Error('wrong-battle-family')
      return engine.runBattleResume({...options,observe})
    }),
  }):engine
  const job=driver?Object.freeze({status:driver.status,progress:driver.progress,
    settle:driver.settle,finish:driver.finish}):undefined
  return {game,observe,close,batch,job,version:await version()}
}
