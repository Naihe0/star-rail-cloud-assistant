// Use the common finite planner in the isolated Windows game. The first board
// comes from the consumed local review. No coordinates or paths come from JSON.
import { setTimeout as delay } from 'node:timers/promises';
import { runSessionExtension } from '../session.mjs';
import { inspectBattleFrame } from '../automation/battle-vision.mjs';
import { readBattleControls } from '../automation/battle-controls.mjs';
import { prepareCurrencyTurn } from '../automation/currency-prep.mjs';
import { sameBenchPortrait } from '../automation/currency-placement.mjs';
import { locateCurrencyAction, runCurrencyPreparation } from '../automation/currency-run.mjs';
import { validCurrencyResultScope } from '../automation/currency.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';

const identity=['parent','session','pid','epoch','replay','width','height'];
const same=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
const blocked={auth:'unknown',blocker:'unknown',screenVerified:false};
const board=v=>v?.kind==='preparation' && v.family==='currency' && typeof v.shopOpen==='boolean';
const serial=v=>JSON.stringify([v.slots,v.boardCoins,v.level,v.benchItems,v.alternate,!!v.quickEquip]);

// PrintWindow can exceed the worker's 2.5 second limit during a load.
// Recheck the binding before requesting a *new* capture. This handler is
// never used for a failed input, a short identity change or a focus error.
export async function captureCurrencyEntry({capture,tab,now,entry,until,expired}) {
  for (;;) {
    const at=now();
    try {
      return await capture({preferredWidth:1280});
    } catch(error) {
      const end=now();
      if(error.message!=='frame-changed' || !entry() || end-at<2500 ||
          expired.length>=2 || end>=until)throw error;
      const state=await tab.getAXState({emit:false});
      if(state?.status!=='active' || now()>=until)throw error;
      expired.push({at,elapsedMs:end-at});
    }
  }
}

// This second phase can only toggle the shop, collect a verified orb or
// inspect an available box. It cannot start another battle or buy anything.
function gatheringTarget(meta,v,point) {
  if(!board(v) || v.quickEquip || v.pendingChoice)return false;
  const matches=step=>same(point,locateCurrencyAction(meta,step).at);
  if(v.shopOpen)return matches({kind:'hide'});
  if(!v.rewards?.readOnly)return false;
  return v.rewards.clear && matches({kind:'show'}) ||
    v.rewards.drops.some(drop=>matches({kind:'drop',drop})) ||
    v.benchItems?.some(item=>['basic-weapon-box','equipment-box'].includes(item.kind) &&
      matches({kind:'box',source:item.slot}));
}

// Bind the precise path to another capture immediately before the drag. The
// native worker accepts only that path, once, on the ticket for that capture.
function motion(a,b,meta,current) {
  if(!board(current) || current.shopOpen || current.placement?.warnings?.length || current.quickEquip)
    throw Error('currency-drag-requires-clear-board');
  const source=Array.from({length:9},(_,i)=>i+1).find(n=>current.slots.bench[n-1]==='+' &&
    ['back','front'].some(row=>[false,true].some(retry=>same(a,
      locateCurrencyAction(meta,{kind:'deploy',source:n,row,slot:1,retry}).at))));
  if(!source || current.benchItems?.some(o=>o.slot===source)) throw Error('currency-source-changed');
  const path=Array.from({length:13},(_,j)=>a.map((v,i)=>Math.round(v+(b[i]-v)*j/12)));
  const x=Math.min(a[0],b[0])-10,y=Math.min(a[1],b[1])-10;
  const region=[x,y,Math.abs(a[0]-b[0])+21,Math.abs(a[1]-b[1])+21];
  return {path,region,source,current};
}

export function createNativePreparation(meta,reference,request,matchesPreview,now=Date.now) {
  const {sessionId,cycleId,reviewId,currency}=request;
  const before=inspectBattleFrame(reference);
  if(meta.replay || meta.jpegWidth!==1280 || meta.jpegHeight!==720 ||
      meta.width*9!==meta.height*16 || !board(before) || !currency ||
      !validCurrencyResultScope(currency) || currency.resumeAt!==undefined ||
      currency.before!==undefined || currency.equip!==undefined) throw Error('invalid-native-currency-plan');
  const plan={...structuredClone(currency),before};
  prepareCurrencyTurn(plan);
  const proof={sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true};
  let running=false,closed=false,first=true,entered=false,gathering=false,last=meta.capturedAt,started,latest,gesture;
  let entryUntil=0,returnUntil=0;
  async function verify(info,bytes) {
    const age=now()-meta.capturedAt;
    if(closed || !Number.isSafeInteger(age) || age<0 || first && age>150000 ||
        !first && now()-started>405000 || !Number.isSafeInteger(info.capturedAt) ||
        info.capturedAt<=last || identity.some(k=>info[k]!==meta[k]) ||
        info.jpegWidth!==1280 || info.jpegHeight!==720) {
      closed=true;
      throw Error('stale-or-different-native-review');
    }
    last=info.capturedAt;
    const image=await decodeTrainingJpeg(bytes);
    const v=inspectBattleFrame(image);
    if(first) {
      if(!board(v) || !matchesPreview(reference,image,false)) {
        closed=true;
        throw Error('native-review-screen-changed');
      }
      first=false;
      started=now();
    }
    latest=v;
    if (gesture) {
      const {source,current,path,region}=gesture;
      gesture=undefined;
      if(entered || !board(v) || v.shopOpen || serial(current)!==serial(v) ||
          v.placement?.warnings?.length || !sameBenchPortrait(current.slots,v.slots,source)){
        closed=true;
        throw Error('currency-drag-board-changed');
      }
      return {...proof,taskDrag:{costFree:true,reversible:true,path,region}};
    }
    // The Chinese shop, loot and battle transitions can retain the
    // preparation header while the actionable controls are absent.
    // No input ticket on a partial frame or on a lingering entry frame.
    if(v?.kind==='preparation' && v.family==='currency' && !v.pendingChoice &&
       !v.placement?.warnings?.length && !v.alternate &&
       ((!entered || gathering) && v.guideAvailable && v.shopOpen===undefined ||
        entered && !gathering && (now()<entryUntil ||
          now()<returnUntil && (!board(v) || !v.slots || !v.level))))
      return {...blocked,transition:true,preparing:true};
    if(entered && v && v.kind!=='preparation' && v.kind!=='unknown') entryUntil=0;
    if(!entered && (board(v) || v?.family==='currency' &&
        ['currencyBox','currencyUnit','currencyGear'].includes(v.kind))) return proof;
    if(gathering) {
      if(board(v))return proof;
      if(v?.kind==='currencyBox')return {...proof,readOnly:true};
    } else if(entered) {
      if(v?.kind==='currencyBattle' || v?.kind==='battle' && v.autoBattle ||
          v?.family==='currency' && ['currencyResult','battleResult'].includes(v.kind)) return proof;
      if(board(v) || ['currencyHub','currencyNotice','choice'].includes(v?.kind)) return {...proof,readOnly:true};
      if (!v && readBattleControls(image)) return proof;
    }
    if(!v || v.kind==='unknown') return {...blocked,transition:true};
    closed=true;
    return blocked;
  }

  verify.run=async ({game,tab,capture,onReceipt})=>{
    if(running || !first || closed)throw Error('currency-review-used');
    running=true;
    const expired=[];
    const observe=async ()=>{
      const combat=entered && !gathering;
      const until=now()+(combat?14000:2250);
      let frame;
      do {
        frame=await captureCurrencyEntry({capture,tab,now,until,expired,
          entry:()=>combat && !closed && entryUntil>0 && now()-entryUntil<12000});
        if(!frame.observation?.transition)break;
        await delay(combat&&!frame.observation.preparing?340:110);
      }while(now()<until);
      return frame;
    };
    try {
      return await runSessionExtension(game,async ({readerOptions,noteInput})=>{
        // Times and 720p positions of acknowledged inputs for local playback.
        // The trace is output only. It never contains tickets or enables replay.
        const inputs=[];
        const project=([x,y])=>[Math.round(x*1280/meta.width),Math.round(y*720/meta.height)];
        const guarded={
          getAXState:options=>tab.getAXState(options),
          async click(point){
            if(gathering && !gatheringTarget(meta,latest,point))throw Error('invalid-gather-target');
            const battle=same(point,locateCurrencyAction(meta,{kind:'battle'}).at);
            if(battle && (!plan.startBattle || entered || !board(latest) || latest.shopOpen ||
                latest.alternate || !latest.level || latest.slots.deployed!==latest.level.capacity))
              throw Error('currency-battle-not-verified');
            const sentAt=now();
            try {
              await tab.click(point);
              inputs.push({sentAt,returnedAt:now(),at:project(point)});
              if(battle){entered=true;entryUntil=now()+1800;}
              // The payout overlay masks the level and shop for longer than
              // the entry fade. Poll without issuing any input and return on
              // the first complete board, even if it arrives immediately.
              else if(entered && !gathering && latest?.kind==='battleResult')returnUntil=now()+5500;
            } finally{noteInput();}
          },
          async drag(a,b) {
            if(entered || gesture)throw Error('invalid-currency-gesture');
            const pending=gesture=motion(a,b,meta,latest);
            const {state}=await tab.getAXStateAndScreenshot({preferredWidth:1280});
            if(gesture || state.evidence?.taskDrag?.path!==pending.path)throw Error('unverified-currency-drag');
            const sentAt=now();
            try {
              await tab.drag(pending.path);
              inputs.push({sentAt,returnedAt:now(),at:project(a),to:project(b)});
            } finally{noteInput();}
          }
        };
        const result=await runCurrencyPreparation(guarded,readerOptions({
          sessionId,cycleId,plan,observe,planId:reviewId,onReceipt,now,readRun:game.currencyRun,
          beginGather(before){
            if(!entered || gathering || plan.finalNode || plan.afterBattle!=='collect' ||
                !board(latest) || before.shopOpen!==latest.shopOpen || serial(before)!==serial(latest))
              throw Error('unverified-battle-destination');
            gathering=true;
          }
        }));
        if(!inputs.length || result.mode==='stop' || result.mode==='user')return result;
        return {...result,inputTrace:{readOnly:true,width:1280,height:720,inputs,
          ...(expired.length?{expiredCaptures:expired}:{})}};
      });
    }finally{closed=true;gesture=undefined;}
  };
  return verify;
}
