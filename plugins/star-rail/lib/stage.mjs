import { randomUUID } from 'node:crypto'
import { decodeTrainingJpeg } from '../runtime/engine.mjs'

const costs = new Map([['relic',40],['ornament',40],['calyx',10]])
const screens = {setup:'daily.staminaSetup',party:'daily.party',encounter:'daily.encounter'}
const actions = {setup:'daily.startStage',party:'daily.enterStage',encounter:'daily.engageEnemy'}
const review = reason => ({mode:'agent',reason})
const name = value => typeof value==='string' && value.trim() && value.length<=120
const integer = n => Number.isSafeInteger(n) && n>=0

// Compare a label and its local surroundings at the same coordinates in two
// distinct captures. An empty patch is never evidence of a visible control.
function matches(a,b,box) {
  if(!Array.isArray(box)||box.length!==4||!box.every(integer)) return false
  const [x,y,w,h]=box
  if(w<8||h<6||w>a.width/2||h>a.height/3||x+w>a.width||y+h>a.height)return false
  let changed=0,total=0,low=256,high=-1
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
    const p=(j*a.width+i)*4
    const grey=(a.data[p]+a.data[p+1]*2+a.data[p+2])/4
    const error=(Math.abs(a.data[p]-b.data[p])+Math.abs(a.data[p+1]-b.data[p+1])+Math.abs(a.data[p+2]-b.data[p+2]))/3
    if(error>28)changed++
    total+=error
    low=Math.min(low,grey)
    high=Math.max(high,grey)
  }
  return high-low>=32 && total/(w*h)<=11 && changed/(w*h)<=0.065
}

export function stageBatch({game,observe,beforeInput,now=Date.now},plan) {
  const {sessionId,cycleId,kind,stageId,teamPresetId,runs,budget}=plan
  const unit=costs.get(kind),cost=unit*runs
  if(![sessionId,cycleId,stageId,teamPresetId].every(name)||!unit||
     !integer(runs)||!runs||runs>24||!integer(budget)||cost>budget)throw Error('invalid-batch')
  const step=game.start({flow:'daily',sessionId,cycleId,plan:{stageIds:[stageId],
    teamPresetId,drainAfterCap:true,maxRunsPerBatch:runs,maxPowerPerBatch:cost,stopAfterBatch:true}})
  const batchId=randomUUID()
  let ticket,quote,ended=false,busy=false,phase='setup'
  const checked=async()=>{
    const frame=await observe({preferredWidth:1200})
    const m=frame?.observation
    if(frame?.mode==='stop'||['expired','captcha','remoteLogin'].includes(m?.auth)){
      ended=true
      return {mode:'stop',reason:'login'}
    }
    if(!frame?.jpeg || m?.auth!=='ready'||m.blocker!=='none'||m.screenVerified!==true||
       m.sessionId!==sessionId||m.cycleId!==cycleId||m.coordinateSpace!=='tab-click'||
       !integer(m.capturedAt)||now()-m.capturedAt<0||now()-m.capturedAt>15000)return review('unverified')
    const image=await decodeTrainingJpeg(frame.jpeg)
    return {frame,image}
  }
  const once=async fn=>{
    if(busy||ended)return review('batch-unavailable')
    busy=true
    try{return await fn()}finally{busy=false}
  }
  return {
    review:()=>once(async()=>{
      ticket=undefined
      const read=await checked()
      if(read.mode)return read
      const reviewId=randomUUID()
      ticket={...read,reviewId}
      return {reviewId,phase,width:read.image.width,height:read.image.height,jpeg:read.frame.jpeg,kind,runs,cost}
    }),
    submit:input=>once(async()=>{
      const last=ticket
      ticket=undefined
      if(!last||input?.reviewId!==last.reviewId||input.phase!==phase)return review('new-review-required')
      const {observation:old}=last.frame
      if(now()-old.capturedAt>90000||now()<old.capturedAt)return review('review-expired')
      const {at,anchors}=input
      if(!Array.isArray(at)||at.length!==2||!at.every(integer)||!Array.isArray(anchors)||
        anchors.length<2||anchors.length>8||new Set(anchors.map(a=>JSON.stringify(a))).size!==anchors.length)
        return review('control-and-labels-required')
      if(input.stageId!==stageId||input.kind!==kind)return review('wrong-stage')
      let daily={selectedStageId:stageId,visibleActions:[actions[phase]]}
      if(phase==='encounter'){
        if(input.enemyVerified!==true)return review('enemy-unverified')
        daily.enemyVerified=true
      }else{
        // A party page may omit the cost. Only inherit the quote from the
        // immediately preceding setup in this batch after explicit rechecking.
        const inherit=phase==='party'&&input.sameQuote===true
        if(inherit&&(!quote||now()-quote.at>180000))return review('quote-expired')
        const evidence={...(inherit?quote.fields:{}),...input}
        const {ordinaryPower,selectedRuns,quotedCost,powerSource,quickRefill,doubleRemaining}=evidence
        if(!integer(ordinaryPower)||ordinaryPower<cost||selectedRuns!==runs||quotedCost!==cost||
           powerSource!=='ordinary'||quickRefill!==false||!integer(doubleRemaining)||
           (doubleRemaining>0&&doubleRemaining<runs))return review('check-quote')
        if(phase==='party'&&(input.teamVerified!==true||input.selectedPresetId!==teamPresetId))
          return review('check-party')
        const fields={ordinaryPower,selectedRuns,quotedCost,powerSource,quickRefill,doubleRemaining}
        daily={...daily,...fields,selectedPresetId:input.selectedPresetId,teamVerified:input.teamVerified,
          stages:[{id:stageId,kind,cost:unit,maxRuns:runs,doubleRemaining}]}
        if(phase==='setup')quote={at:old.capturedAt,fields}
      }
      const fresh=await checked()
      if(fresh.mode)return fresh
      const {frame,image}=fresh,meta=frame.observation
      if(meta.capturedAt<=old.capturedAt||meta.width!==old.width||meta.height!==old.height||
         image.width!==last.image.width||image.height!==last.image.height||
         ![...anchors,[at[0]-28,at[1]-11,56,22]].every(box=>matches(last.image,image,box)))
        return review('frame-changed')
      const action=actions[phase]
      const capture={width:image.width,height:image.height,left:0,top:0,sourceWidth:meta.width,sourceHeight:meta.height}
      const params=phase==='encounter'?undefined:{stageId,runs,cost}
      const screen=screens[phase]
      // Once a click could have reached the browser, never replay it on error.
      ended=true
      await beforeInput?.({phase,stageId,kind,cost,runs,sessionId,cycleId,batchId})
      const result=await step({screen,jpeg:frame.jpeg,observation:{...meta,stateKey:JSON.stringify([screen,stageId,runs,cost])},
        daily,controls:[{action,params,at,capture,enabled:true}]})
      if(result.mode==='action'&&result.action===action&&phase!=='encounter'){
        phase=phase==='setup'?'party':'encounter'
        ended=false
      }
      return result
    }),
  }
}
