import { setTimeout as delay } from 'node:timers/promises';
import { createFrameReader } from './observe-game.mjs';
import { inspectBattleFrame } from './battle-vision.mjs';
import { runBattleResume, runCurrencyResults } from './battle-resume.mjs';
import { decideCurrency, validCurrencyResultScope } from './currency.mjs';
import { createCurrencyPreparation, prepareCurrencyTurn } from './currency-prep.mjs';
import { createCurrencyGather } from './currency-rewards.mjs';
import { currencyBudget } from './currency-coins.mjs';
import { witnessedRedShelf } from './currency-shelf.mjs';
import { choiceConsumable, gearTileY } from './currency-gear.mjs';

import { isDeepStrictEqual } from 'node:util';
import { Buffer } from 'node:buffer';

const attempted=new WeakMap();
const inspected=new WeakMap();
// A closed board samples equipment lazily. Hold only the last consumed
// board on this channel while the next drag or receipt is being checked.
// Keeping the view in a report must never keep a full frame alive.
const currentBoard=new WeakMap();

// On Windows the isolation verifier and the planner inspect the same
// viewport. Only the detector below can populate this single-use slot.
// Never accept a caller's view, JPEG hash or screenshot timestamp as proof.
export function inspectCurrencyReview(channel,image) {
  inspected.delete(channel);
  const {width,height,data}=image??{};
  if(!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width<1 || height<1 || width>1280 || height>720 ||
      !(data instanceof Uint8Array) || data.length!==width*height*4)return inspectBattleFrame(image);
  // Bind lazy samples to the very bytes used for comparison. The caller's
  // decoder buffer may be recycled or collected between the two reads.
  const pixels=Buffer.from(data);
  const view=inspectBattleFrame({width,height,data:pixels});
  if(view?.family==='currency') {
    inspected.set(channel,{view,width,height,snapshot:structuredClone(view),pixels});
  }
  return view;
}

export function readCurrencyReview(channel,image) {
  const saved=inspected.get(channel);
  currentBoard.delete(channel);
  if(saved) {
    inspected.delete(channel);
    if(image?.width===saved.width && image.height===saved.height && image.data instanceof Uint8Array &&
        saved.pixels.equals(image.data) && isDeepStrictEqual(saved.snapshot,saved.view)){
      if(saved.view.shopOpen===false && saved.view.slots)currentBoard.set(channel,saved.pixels);
      return saved.view;
    }
  }
  return inspectBattleFrame(image);
}
const valid=id=>typeof id==='string' && id.trim() && id.length<=180;

// The store, XP, Hide and Battle labels have all been checked by
// inspectBattleFrame on this frame. Use the original click-space dimensions.
export function locateCurrencyAction({width,height},step,slots) {
  const k=Math.min(width/880,height/495);
  const back=slots?.extraBack==='peppy'?246.2:278.5;
  const at=(x,y)=>[Math.round((width-880*k)/2+x*k),Math.round((height-495*k)/2+y*k)];
  switch (step.kind) {
    case 'drop': return {at:at(step.drop.x*880/1280,step.drop.y*495/720)};
    case 'dismiss-tracking':
      if(step.rows!==undefined && step.rows!==2)throw TypeError('unverified-tracking-layout');
      return {at:at(817,step.rows===2?160:121)};
    case 'buy': return {at:at(224+123.1*(Number(step.id[1])-1),82),clear:at(633,266)};
    case 'xp': return {at:at(137,447)};
    case 'refresh': return {at:at(741,231)};
    case 'inspect-sale': return {at:at(201+57.2*(step.source-1),415)};
    case 'sell': return {at:at(811,420)};
    case 'box': return {at:at(201+57.2*(step.source-1),421)};
    case 'reserve-move':
      return {at:at(201+57.2*(step.source-1),416),end:at(201+57.2*(step.to-1),416)};
    case 'show':
    case 'hide': return {at:at(745,445)};
    case 'equip': return {at:at(844,89)};
    case 'wear':
      if(choiceConsumable(step.item) || ['完美投影仪','员工投影仪'].includes(step.item))return {at:at((1230-Math.round((step.source-1)*51.2))*880/1280,(step.lower?125:109)*495/720),
        end:step.row==='bench'?at(201+57.2*(step.slot-1),410):
          step.row==='front'?at(343.1+64.6*(step.slot-1),183):at(back+64.6*(step.slot-1),300)};
      // Only an independently segmented inventory can move the handle
      // to the tile centre. Keep the unframed layout's original point.
      return {at:at(1230*880/1280,(step.framed?gearTileY(step.source,step.lower):130+51*(step.source-1))*495/720),
      end:step.row==='front' ? at(343.1+64.6*(step.slot-1),183) : at(back+64.6*(step.slot-1),300)};
    case 'battle': return {at:at(829,344)};
    case 'deploy':
      if (!step.retry && step.row==='back') {
        return {at:at(203+57.2*(step.source-1),415),end:at(back-10+64.6*(step.slot-1),316)};
      }
      // A single retry uses the centre of the original target.
      // falls through
    case 'swap':
      return {at:at(201+57.2*(step.source-1),416),end:step.row==='front' ?
        at(343.1+64.6*(step.slot-1),183) : at(back+64.6*(step.slot-1),300)};
    default: throw new Error('不支持的整备操作。');
  }
}

// A planned stop for new information is not a failed input. Do not let text
// from a transport exception or a stale view masquerade as a strategy choice.
const decisions=new Set(['plan-turn','free-bench','choose-box-item','target-found','new-shop','new-bench','new-gear','collect-first']);
function decisionContext(run,view,finalNode) {
  const {tradeStrategy,effects,investments,guide,tracking,targets,interest}=run;
  const coins=view?.shopOpen ? view.shop?.coins : view?.boardCoins;
  const budget=interest && Number.isSafeInteger(coins) && coins>=0 && coins<=999 ?
    currencyBudget({...interest,coins,finalNode}) : undefined;
  return {readOnly:true,tradeStrategy,effects,investments,guide,tracking,targets,interest,budget};
}

// After a verified ordinary victory the caller may opt into gathering the
// next node's free drops. Build a new plan from the destination frame. Never
// inherit a purchase, selected unit, battle request or old approval.
export async function gatherAfterVictory(tab,options,result,formation) {
  const {plan,sessionId,cycleId,planId,now=Date.now,signal}=options;
  const before=result.view;
  if (plan.afterBattle!=='collect' || plan.finalNode!==false || !plan.startBattle ||
      result.mode!=='done' || result.next!=='currency' || before?.kind!=='preparation' ||
      before.family!=='currency' || before.assist || before.pendingChoice ||
      result.actions?.length!==1 || result.actions[0].action!=='currency.continueNode' ||
      result.receipts?.length!==1 || result.receipts[0].source!=='battleResult' ||
      result.receipts[0].family!=='currency')return result;
  let gather;
  try {
    const next={version:plan.version,season:plan.season,runMode:plan.runMode,goal:plan.goal,
      runId:plan.runId,before,collect:true,finalNode:false,pendingChoice:false,reserve:0};
    createCurrencyPreparation(next);
    signal?.throwIfAborted();
    options.beginGather?.(before);
    const afterInputAt=now();
    await delay(2,undefined,{signal});
    gather=await runPreparation(tab,{sessionId,cycleId,plan:next,planId:planId+'-drops',
      currencyIndex:options.currencyIndex,noteCurrencyInput:options.noteCurrencyInput,reviewChannel:options.reviewChannel,
      now,signal,afterInputAt,observe:options.observe,record:options.record,readRun:options.readRun},formation);
  } catch(error) {
    gather={mode:'agent',reason:error.message,handoff:{kind:'review',reason:error.message},
      actions:[],stats:{confirmed:0,elapsedMs:0}};
  }
  const {mode,reason,handoff,view,context,actions,stats}=gather;
  return {...result,mode,reason,handoff,view,context,next:mode==='stop'?'stop':'review',
    gather:{actions,stats,...(gather.indexStatus?{indexStatus:gather.indexStatus}:{})},battleNext:result.next};
}

// Bind a finite plan to a single node. Random contents and unexpected changes
// are handed off before a new decision. Currency here is local to this run.
export async function runCurrencyPreparation(tab, options) {
  return runPreparation(tab,options);
}

async function runPreparation(tab,options,formation) {
  const discovery=options.currencyIndex && options.plan ?
    (await import('./currency-index.mjs')).createCurrencyDiscovery(options.plan,options.currencyIndex):undefined;
  const result=await executePreparation(tab,options,discovery,formation);
  if(!discovery || result.mode==='stop' || result.mode==='user')return result;
  const indexStatus=await discovery.flush();
  return indexStatus?{...result,indexStatus}:result;
}

async function executePreparation(tab,options,discovery,formation) {
  const {sessionId,cycleId,planId,observe,onReceipt,afterInputAt,now=Date.now,signal}=options;
  const start=now(), actions=[], stats={frames:0,repeats:0,confirmed:0,spent:0,retries:0,xp:0};
  const timing={readMs:0,pollMs:0,planMs:0,inputMs:0};
  const waiting={};
  let view, lastInput=afterInputAt??-Infinity, dimensions, issued, key, run, replacedReceipt;
  const summary=()=>({actions,stats:{...stats,elapsedMs:now()-start,waiting,
    timing:Object.fromEntries(Object.entries(timing).map(([k,v])=>[k,Math.round(v)]))}});
  const finish=(mode,reason,decision=false)=>({mode,reason,...summary(),...(mode==='stop'?{}:{view}),
    handoff:{kind:mode!=='agent'?mode:decision?'decision':'review',reason},
    ...(mode==='agent' && run?.status==='known' ? {context:decisionContext(run,view,options.plan.finalNode)}:{})});
  try {
    const plan=structuredClone(options.plan);
    if (plan?.equip) plan.equip.tracking=options.plan.equip.tracking;
    if ((plan?.sell?.length || plan?.benchMoves || plan?.loadout || plan?.review?.unknownOffersChecked===true || Array.isArray(plan?.buy) &&
        plan.buy.some(item=>item?.afterBench)) && plan.before) plan.before.slots=options.plan.before.slots;
    if (![sessionId,cycleId,planId].every(valid) || !validCurrencyResultScope(plan) || plan.resumeAt!==undefined ||
        plan.afterBattle!==undefined && (plan.afterBattle!=='collect' || plan.startBattle!==true ||
          plan.finalNode!==false || plan.collect || planId.length>174) ||
        plan.startBattle && plan.finalNode && typeof onReceipt!=='function' ||
        typeof tab?.click!=='function' || typeof tab.getAXState!=='function' ||
        (plan.deploy?.length || plan.benchMoves || plan.order || plan.loadout) && typeof tab.drag!=='function') {
      return finish('agent','先确认本局授权、节点、可执行手势和终关凭证。');
    }
    if (plan.runId!==undefined) {
      const {version,season,runMode,runId}=plan;
      if(!valid(runId) || typeof options.readRun!=='function')return finish('agent','核对当前存档。');
      run=await options.readRun({sessionId,version,season,runMode,runId});
      if(run?.status!=='known')return finish('agent','先核实本局交易策略和投资。');
      const terms=plan.review?.terms;
      if(terms && run.interest && (terms.maxInterest!==run.interest.maxInterest ||
          terms.coinsPerInterest!==run.interest.coinsPerInterest))return finish('agent','当前利息说明已变化，请更新本局记录。');
      if(run.interest)plan.review={...plan.review,terms:run.interest};
    }
    key=JSON.stringify([sessionId,cycleId,planId]);
    if (!attempted.has(tab)) attempted.set(tab,new Set());
    const ledger=attempted.get(tab);
    if (ledger.has(key) || ledger.size>=1024) return finish('agent','核对上次整备回执，不能重发同一计划。');
    const read=createFrameReader({observe,sessionId,cycleId,afterInputAt,now});
    // structuredClone drops the detector's WeakMap binding. Restore the
    // original shelf only for compilation, never from copied card text.
    // Both live reads must still match the reviewed offer and refresh fee.
    let reviewedShelf;
    if(plan.search && plan.review?.unknownOffersChecked===true && plan.before?.redShelf){
      const {shop,redShelf}=options.plan.before;
      if(redShelf && witnessedRedShelf(shop)===redShelf &&
          isDeepStrictEqual(plan.before.shop,shop) && isDeepStrictEqual(plan.before.redShelf,redShelf))
        reviewedShelf={...plan.before,shop,redShelf};
    }
    const check=formation ? createCurrencyGather(plan,formation) :
      prepareCurrencyTurn(reviewedShelf?{...plan,before:reviewedShelf}:plan);
    const end=start+90000;
    // Exact-debit pacing uses more observations, never more purchases.
    const xpCount=plan.xpBuys??Math.ceil((plan.order?.experienceLeft??0)/4);
    const maxFrames=120+(Number.isSafeInteger(xpCount) && xpCount>0 && xpCount<=24?xpCount*5:0);
    const readTimed=async()=>{
      const startRead=performance.now();
      try{return await read(plan.loadout || reviewedShelf?1280:960);}
      finally{timing.readMs+=performance.now()-startRead;}
    };
    let wait=0,receipt;
    while (receipt || stats.frames<maxFrames && now()<end) {
      signal?.throwIfAborted();
      if (wait) {
        const t=performance.now();
        await delay(wait,undefined,{signal});
        timing.pollMs+=performance.now()-t;
      }
      const frame=receipt??await readTimed();
      receipt=undefined;
      stats.frames++;
      if (frame.mode==='stop'||frame.mode==='agent') return finish(frame.mode,frame.reason);
      if (now()>=end) break;
      if (frame.mode==='repeat') {
        stats.repeats++;
        if(now()-lastInput>6500 && actions.length) break;
        wait=120;
        continue;
      }
      const o=frame.observation;
      const size=[o.width,o.height,frame.rgba.width,frame.rgba.height].join('/');
      dimensions??=size;
      if (dimensions!==size || o.capturedAt<=lastInput || now()<o.capturedAt)
        return finish('agent','截图或视口变化，复核当前整备。');
      if (now()-o.capturedAt>1600) {
        // A bound Windows receipt can spend most of its lifetime inside
        // PrintWindow. Discard at most one late receipt per issued action
        // and at most three in the whole batch, without
        // replaying the action or extending the planner's acknowledgement
        // deadline. Only a new observation can advance the pending step.
        if (actions.length && typeof observe==='function' && tab.observeCurrencyReceipt===observe &&
            !o.readOnly && o.auth==='ready' && o.blocker==='none' && o.screenVerified===true &&
            replacedReceipt!==actions.length && (stats.lateReceipt??0)<3 &&
            now()-lastInput<3200 && stats.frames<maxFrames) {
          replacedReceipt=actions.length;
          stats.lateReceipt=(stats.lateReceipt??0)+1;
          wait=0;
          continue;
        }
        // Brief capture stalls can happen on the opening board. Discard
        // the stale image; the first gesture still requires two fresh ones.
        if (!actions.length && !o.readOnly && (stats.stale??0)<2) {
          stats.stale=(stats.stale??0)+1;
          wait=0;
          continue;
        }
        return finish('agent','截图延迟过高，复核当前整备。');
      }
      const planStart=performance.now();
      view=readCurrencyReview(options.reviewChannel,frame.rgba);
      discovery?.observe(view,o);
      if(view?.family==='currency' && view.kind==='choice' && view.choiceKind==='duet' && view.readOnly)
        return finish('agent','梦境交织待选。核对可共舞的角色和连携效果，选定两人后按新棋盘继续。',true);
      if(view?.family==='currency' && view.kind==='choice' && view.choiceKind==='hacker' && view.readOnly)
        return finish('agent','银狼的骇入效果待选。先核实选项，再按新棋盘继续。',true);
      if(view?.family==='currency' && view.kind==='choice' && view.choiceKind==='trailblazer-store' && view.readOnly)
        return finish('agent','已打开开拓商店。核对免费选项、商店专用余额和商品，处理后按新棋盘继续。',true);
      if(view?.family==='currency' && view.kind==='choice' && view.choiceKind==='black-market' && view.readOnly)
        return finish('agent','出现黑市主理人。核对轮换商品、招牌商品和当前金币，先处理黑市再看新货架。',true);
      // A choice page ends a gather without authorizing an input on it.
      if (o.readOnly && !(plan.collect===true && view?.kind==='currencyBox'))
        return finish('agent','当前画面仅供复核。');
      // The native verifier and bounded drag can take seconds. Use the
      // local acknowledgement, never a plan field, for visual settling.
      const step=check(view,o.capturedAt,lastInput,options.delayedShelf?.()===true,
        options.delayedLanding?.()===true,options.delayedRefund?.()===true);
      timing.planMs+=performance.now()-planStart;
      // Interior purchases settle individually, while the group is only
      // confirmed on its final receipt. Measure each gap separately so the
      // first click doesn't appear to have waited for the entire group.
      const lastXp=actions.at(-1);
      if(lastXp?.kind==='xp' && lastXp.debitMs===undefined && lastXp.groupSize){
        if(step.reason==='group-xp' || step.count>=actions.length && step.xp>stats.xp)
          lastXp.debitMs=now()-start-lastXp.atMs;
        else if(step.mode==='wait'){
          const obstacle=!view?.level && !view?.xpProgress?'level':
            (view?.level??view?.xpProgress)?.cost!==4?'quote':
            step.reason==='purchasing'?'balance':step.reason;
          const gaps=stats.xpWait??={};
          gaps[obstacle]=(gaps[obstacle]??0)+1;
        }
      }
      stats.xp=step.xp;
      stats.retries=step.retries;
      stats.rolls=step.rolls;
      if (step.collected!==undefined)stats.collected=step.collected;
      if (step.count>stats.confirmed) {
        const receiptAt=now()-start;
        for(const a of actions.slice(stats.confirmed,step.count))a.verifiedMs=receiptAt-a.atMs;
        stats.confirmed=step.count;
        stats.spent=step.spent;
        if(step.bonusCopy)stats.bonusCopy=step.bonusCopy;
        stats.returned=step.returned;
      }
      if (step.mode==='review') return {...finish('agent',step.reason,decisions.has(step.reason)),report:step.report,hits:step.hits};
      if (o.readOnly) return finish('agent','当前画面仅供复核。');
      if (step.mode==='done') return finish('done','已核实计划内全部整备操作。');
      if (step.mode==='wait') {
        waiting[step.reason]=(waiting[step.reason]??0)+1;
        // Capture latency already contributes to spacing. No fixed full
        // animation sleep and no round trip to the model between actions.
        wait=Math.max(0,(step.reason==='confirm'?90:150)-(now()-o.capturedAt));
        continue;
      }
      const ready=step.mode==='ready';
      if (ready) {
        const startDecision=decideCurrency({...plan,screen:'preparation',buttons:['start-battle'],
          placement:view.placement});
        if (startDecision.action!=='currency.startBattle') return finish('agent',startDecision.reason);
      } else if (step.mode!=='candidate') return finish('agent','整备回执不明。');
      const kind=ready?'battle':step.kind;
      if(view?.slots && view.slots.extraBack!==plan.before?.slots?.extraBack)
        return finish('agent','后排额外位置发生变化，请核实当前布局。');
      const target=locateCurrencyAction(o,ready?{kind}:step,view?.slots);
      signal?.throwIfAborted();
      if (now()-o.capturedAt>1600 || now()>=end) break;
      if (!actions.length) {
        if (ledger.has(key)) return finish('agent','本计划已执行。');
        ledger.add(key);
      }
      issued=now();
      const action={kind,atMs:issued-start};
      if(kind==='reserve-move')Object.assign(action,{source:step.source,to:step.to});
      if(kind==='wear'){
        const {from,source,row,slot,item,combine}=step;
        Object.assign(action,{from,source,row,slot,item,combine});
        if(step.quantity)action.quantity=step.quantity;
        if(step.equipped)action.equipped=step.equipped;
        if(step.combineWith)action.combineWith=step.combineWith;
        options.onWear?.(step);
      }
      if (step.name) action.name=step.name;
      if (step.id) action.id=step.id;
      if (step.groupSize) action.groupSize=step.groupSize;
      if (step.retry) action.retry=true;
      actions.push(action);
      // A lost reply is ambiguous. Keep the attempt on the ledger even if
      // the subsequent accessibility check fails. Never retry the gesture.
      if (target.end) await tab.drag(target.at,target.end);
      else await tab.click(target.at,{durationMs:kind==='hide'||ready?210:165});
      // A Windows frame request validates the active child, game and
      // foreground window both before and after capturing. Use that actual
      // result as the immediate post-input check only for the bound native
      // observer. No cached status, speculative input or second ticket.
      const token=kind==='wear' && choiceConsumable(step.item);
      const combined=tab.observeCurrencyReceipt===observe && !ready && !token &&
        !(target.clear && typeof tab.move==='function') && stats.frames<maxFrames && now()<end;
      if(!combined)await tab.getAXState({emit:false});
      if (target.clear && typeof tab.move==='function') {
        signal?.throwIfAborted();
        await tab.move(target.clear);
        await tab.getAXState({emit:false});
      }
      lastInput=now();
      action.inputMs=lastInput-issued;
      timing.inputMs+=action.inputMs;
      options.noteCurrencyInput?.(kind);
      if(token){
        // No recipient or item choice is inferred from a drag receipt.
        // The next observation must show the outcome, not the old board.
        view=undefined;
        return finish('agent',step.item==='幻造·主角光环'?'已拖动幻造·主角光环，核对目标与光环选项。不要重复使用。':
          step.item==='拆装扳手'?'已拖动一次拆装扳手。核对目标空栏、返还装备和剩余数量，请勿重复拖动。':
          step.item==='特权赋予卡'?'已拖动特权赋予卡，核对角色和可选装备。不要重复使用。':
          '好运令牌已拖动，核对目标和装备选项。不要重复使用。',true);
      }
      // An in-process adapter can start the next capture in the same clock
      // tick as the acknowledgement. Require a strictly later timestamp.
      wait=2;
      if(combined){
        const t=performance.now();
        await delay(wait,undefined,{signal});
        timing.pollMs+=performance.now()-t;
        receipt=await readTimed();
        stats.receiptReads=(stats.receiptReads??0)+1;
        wait=0;
        continue;
      }
      if (ready) {
        await delay(wait,undefined,{signal});
        const preparation=summary();
        const resume=plan.finalNode?runCurrencyResults:runBattleResume;
        const result=await resume(tab,{sessionId,cycleId,observe,now,signal,record:options.record,
          onReceipt,afterInputAt:lastInput,family:'currency',currency:plan,
          watchLongBattle:options.watchLongBattle===true,verifiedBattleEntry:true,battleId:planId});
        const final=plan.afterBattle==='collect'?await gatherAfterVictory(tab,options,result,view):result;
        return {...final,preparation};
      }
    }
    return finish('agent','整备画面未及时确认，核对已执行的操作。');
  } catch (error) {
    return finish('agent',error.message);
  }
}
