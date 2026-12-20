// Import this file in the same JS environment as the bound Chrome tab.
import { openGameSession, decodeTrainingJpeg, resizeViewport, compressViewport } from './runtime/engine.mjs'
import { getPreferences, version } from './lib/settings.mjs'
import { stageBatch } from './lib/stage.mjs'
export { version, decodeTrainingJpeg, resizeViewport, compressViewport }
export { reviewJpeg } from './runtime/engine.mjs'

export async function preview(tab, width=960) {
  if(!Number.isInteger(width)||width<320||width>1920) throw Error('preview-width')
  const shot=await tab.getScreenshot({emit:false})
  const image=await decodeTrainingJpeg(shot)
  const jpeg=image.width>width?await compressViewport(resizeViewport(image,width),82):shot
  return {width:image.width,height:image.height,jpeg}
}

export async function connect(tab,{verify,home,captureTraining=false}={}) {
  if(!tab || typeof tab.click!=='function'||typeof tab.getAXState!=='function'||typeof verify!=='function') {
    throw Error('请提供当前的游戏标签页与逐帧核验函数。')
  }
  const settings=await getPreferences(home)
  const bound={
    click:point=>tab.click(point), pressKey:(...args)=>tab.pressKey(...args),
    getAXState:opts=>tab.getAXState(opts),
    async getAXStateAndScreenshot(opts) {
      if(typeof tab.getAXStateAndScreenshot==='function') return tab.getAXStateAndScreenshot(opts)
      const state=await tab.getAXState(opts)
      const screenshot=await tab.getScreenshot({emit:false})
      return {state,screenshot}
    }
  }
  const game=await openGameSession(bound,{profileFile:settings.file,captureTraining,
    screenAssist:false,uiObjectAssist:false,duObjectAssist:false})
  const observe=game.createObserver(async (state,capturedAt)=>{
    if(typeof state==='string') {
      if(/异地登录|其他设备登录|logged in (?:on|from) another device/i.test(state))return {auth:'remoteLogin'}
      if(/请完成安全验证|请输入验证码|complete the captcha/i.test(state))return {auth:'captcha'}
      if(/登录失效|登录已过期|登录状态失效|session expired/i.test(state))return {auth:'expired'}
    }
    return await verify(state,capturedAt)
  })
  async function close(){await Promise.all([game.closeUiDetector(),game.closeDuDetector()])}
  const batch=plan=>stageBatch({game,observe},plan)
  return {game,observe,close,batch,version:await version()}
}
