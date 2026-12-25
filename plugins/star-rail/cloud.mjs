// Import this file in the same JS environment as the bound Chrome tab.
import { openGameSession, decodeTrainingJpeg, resizeViewport, compressViewport } from './runtime/engine.mjs'
import { dataHome, getPreferences, version } from './lib/settings.mjs'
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

export async function connect(tab,{verify,home,captureTraining,captureSession,jobId,trainingHome}={}) {
  if(!tab || typeof tab.click!=='function'||typeof tab.getAXState!=='function'||typeof verify!=='function') {
    throw Error('请提供当前的游戏标签页与逐帧核验函数。')
  }
  home ??= dataHome()
  const settings=await getPreferences(home)
  const driver=jobId===undefined?undefined:jobDriver(jobId,home)
  const intentGoal=(await driver?.status())?.goal
  let closed=false,dispatch
  const allow=async()=>{
    if(closed)throw Error('session-closed')
    if(driver){
      if(!dispatch)throw Error('input-outside-workflow')
      await driver.guard(dispatch)
    }
  }
  const bound={
    async click(point,options){await allow();return options?tab.click(point,options):tab.click(point)},
    ...(typeof tab.drag==='function'?{async drag(a,b){await allow();return tab.drag(a,b)}}:{}),
    ...(typeof tab.move==='function'?{async move(point){await allow();return tab.move(point)}}:{}),
    async pressKey(...args){await allow();return tab.pressKey(...args)},
    getAXState:opts=>tab.getAXState(opts),
    async getAXStateAndScreenshot(opts) {
      if(typeof tab.getAXStateAndScreenshot==='function') return tab.getAXStateAndScreenshot(opts)
      const state=await tab.getAXState(opts)
      const screenshot=await tab.getScreenshot({emit:false})
      return {state,screenshot}
    }
  }
  const engine=await openGameSession(bound,{profileFile:settings.file,storageHome:home,captureTraining,captureSession,...await modelOptions(home,trainingHome)})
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
    if(closed)return
    closed=true
    try{if((await driver?.status())?.bound)await flush()}
    finally{await Promise.all([engine.closeUiDetector(),engine.closeDuDetector(),driver?.detach()])}
  }
  let last
  async function flush(rooms=0){
    const usage=engine.modelUsage
    const key=JSON.stringify(usage)
    if(driver&&(key!==last||rooms)){
      await driver.recordUsage(usage,rooms)
      last=key
    }
  }
  async function report(value){
    const result=await value
    if((await driver.status()).bound)await flush()
    return result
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
    async scan(options) {
      if(options?.strategy?.family==='currency' && intentGoal!=='currency') throw Error('wrong-play-mode')
      return report(engine.scan({...options,observe}))
    },
    inspect:engine.inspect,inspectUiObjects:engine.inspectUiObjects,prepareUiDetector:engine.prepareUiDetector,
    get modelUsage(){return engine.modelUsage},
    get duModel(){return engine.duModel},prepareDuDetector:engine.prepareDuDetector,
    inspectDuObjects:engine.inspectDuObjects,adviseChoice:engine.adviseChoice,
    ...(intentGoal==='currency'?{
      ...(typeof engine.checkCurrencyPlacement==='function'?{checkCurrencyPlacement:engine.checkCurrencyPlacement}:{}),
      ...(typeof engine.currencyRun==='function'?{currencyRun:options=>within('currency',async()=>{
        await driver.guard('currency')
        return engine.currencyRun(options)
      })}:{}),
      ...(typeof engine.runCurrencyPreparation==='function'?{
        runCurrencyPreparation:options=>within('currency',async()=>{
          await driver.guard('currency')
          return report(engine.runCurrencyPreparation({...options,observe}))
        })
      }:{}),
      inspectCurrencyRoster:engine.inspectCurrencyRoster,
      currencyIndex:options=>within('currency',async()=>{
        await driver.guard('currency')
        return engine.currencyIndex(options)
      }),
    }:{}),
    ...(intentGoal==='du'?{runDuRooms:options=>within('du',async()=>{
      await driver.guard('du')
      const result=await engine.runDuRooms({...options,observe})
      if((await driver.status()).bound)await flush(result.stats?.fullRooms?.length??0)
      return result
    })}:{}),
    ...(['currency','du','simulated','weekly'].includes(intentGoal)?{start(intent){
      const {flow,plan}=intent
      const goal=flow==='currency'?'currency':flow==='universe'?
        plan?.family==='divergent'?(plan.goal==='weekly_points'?'weekly':'du'):
        plan?.family==='simulated'?'simulated':null:null
      if(!goal||goal!==intentGoal)throw Error('wrong-play-mode')
      const step=engine.start(intent)
      return frame=>within(goal,async()=>{await driver.guard(goal);return report(step(frame))})
    }}:{}),
    get uiModel(){return engine.uiModel},get screenModel(){return engine.screenModel},
    watchBattle:options=>engine.watchBattle({...options,observe}),
    ...(intentGoal!=='inspect' && typeof engine.ensureBattleControls==='function'?{
      ensureBattleControls(options) {
        const scope=['daily','stage'].includes(intentGoal)?'stage':intentGoal
        return within(scope,async()=>{
          const job=await driver.guard(scope)
          if(scope==='stage'&&job.pending.kind!==options.family)throw Error('wrong-battle-family')
          return report(engine.ensureBattleControls({...options,observe}))
        })
      },
    }:{}),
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
    runCurrencyResults:options=>within('currency',async()=>{
      await driver.guard('currency')
      return report(engine.runCurrencyResults({...options,observe}))
    }),
    runBattleResume:options=>options.family==='currency'?within('currency',async()=>{
      await driver.guard('currency')
      return report(engine.runBattleResume({...options,observe}))
    }):within('stage',async()=>{
      const job=await driver.guard('stage')
      if(job.pending.kind!==options.family)throw Error('wrong-battle-family')
      return engine.runBattleResume({...options,observe})
    }),
  }):engine
  const job=driver?Object.freeze({status:driver.status,progress:driver.progress,
    checkScope:goal=>driver.guard(goal),settle:driver.settle,
    finish:async()=>{await flush();return driver.finish()}}):undefined
  return {game,observe,close,batch,job,version:await version()}
}
