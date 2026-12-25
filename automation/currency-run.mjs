import { setTimeout as delay } from 'node:timers/promises';
import { createFrameReader } from './observe-game.mjs';
import { inspectBattleFrame } from './battle-vision.mjs';
import { runBattleResume, runCurrencyResults } from './battle-resume.mjs';
import { decideCurrency, validCurrencyResultScope } from './currency.mjs';
import { createCurrencyPreparation, prepareCurrencyTurn } from './currency-prep.mjs';
import { currencyBudget } from './currency-coins.mjs';

const attempted=new WeakMap();
const valid=id=>typeof id==='string' && id.trim() && id.length<=180;

// The store, XP, Hide and Battle labels have all been checked by
// inspectBattleFrame on this frame. Use the original click-space dimensions.
export function locateCurrencyAction({width,height},step) {
  const k=Math.min(width/880,height/495);
  const at=(x,y)=>[Math.round((width-880*k)/2+x*k),Math.round((height-495*k)/2+y*k)];
  switch (step.kind) {
    case 'drop': return {at:at(step.drop.x*880/1280,step.drop.y*495/720)};
    case 'buy': return {at:at(224+123.1*(Number(step.id[1])-1),82),clear:at(633,266)};
    case 'xp': return {at:at(137,447)};
    case 'refresh': return {at:at(741,231)};
    case 'inspect-sale': return {at:at(201+57.2*(step.source-1),415)};
    case 'sell': return {at:at(811,420)};
    case 'box': return {at:at(201+57.2*(step.source-1),421)};
    case 'show':
    case 'hide': return {at:at(745,445)};
    case 'equip': return {at:at(844,89)};
    case 'battle': return {at:at(829,344)};
    case 'deploy':
      if (!step.retry && step.row==='back') {
        return {at:at(203+57.2*(step.source-1),415),end:at(268.5+64.6*(step.slot-1),316)};
      }
      // A single retry uses the centre of the original target.
      // falls through
    case 'swap':
      return {at:at(201+57.2*(step.source-1),416),end:step.row==='front' ?
        at(343.1+64.6*(step.slot-1),183) : at(278.5+64.6*(step.slot-1),300)};
    default: throw new Error('不支持的整备操作。');
  }
}

// A planned stop for new information is not a failed input. Do not let text
// from a transport exception or a stale view masquerade as a strategy choice.
const decisions=new Set(['plan-turn','free-bench','choose-box-item','target-found','new-shop','collect-first']);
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
export async function gatherAfterVictory(tab,options,result) {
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
    gather=await runCurrencyPreparation(tab,{sessionId,cycleId,plan:next,planId:planId+'-drops',
      currencyIndex:options.currencyIndex,
      now,signal,afterInputAt,observe:options.observe,record:options.record,readRun:options.readRun});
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
  const discovery=options.currencyIndex && options.plan ?
    (await import('./currency-index.mjs')).createCurrencyDiscovery(options.plan,options.currencyIndex):undefined;
  const result=await executePreparation(tab,options,discovery);
  if(!discovery || result.mode==='stop' || result.mode==='user')return result;
  const indexStatus=await discovery.flush();
  return indexStatus?{...result,indexStatus}:result;
}

async function executePreparation(tab,options,discovery) {
  const {sessionId,cycleId,planId,observe,onReceipt,afterInputAt,now=Date.now,signal}=options;
  const start=now(), actions=[], stats={frames:0,repeats:0,confirmed:0,spent:0,retries:0,xp:0};
  let view, lastInput=afterInputAt??-Infinity, dimensions, issued, key, run;
  const summary=()=>({actions,stats:{...stats,elapsedMs:now()-start}});
  const finish=(mode,reason,decision=false)=>({mode,reason,...summary(),...(mode==='stop'?{}:{view}),
    handoff:{kind:mode!=='agent'?mode:decision?'decision':'review',reason},
    ...(mode==='agent' && run?.status==='known' ? {context:decisionContext(run,view,options.plan.finalNode)}:{})});
  try {
    const plan=structuredClone(options.plan);
    if (plan?.equip) plan.equip.tracking=options.plan.equip.tracking;
    if (plan?.sell?.length && plan.before) plan.before.slots=options.plan.before.slots;
    if (![sessionId,cycleId,planId].every(valid) || !validCurrencyResultScope(plan) || plan.resumeAt!==undefined ||
        plan.afterBattle!==undefined && (plan.afterBattle!=='collect' || plan.startBattle!==true ||
          plan.finalNode!==false || plan.collect || planId.length>174) ||
        plan.startBattle && plan.finalNode && typeof onReceipt!=='function' ||
        typeof tab?.click!=='function' || typeof tab.getAXState!=='function' ||
        (plan.deploy?.length || plan.order) && typeof tab.drag!=='function') {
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
    const check=prepareCurrencyTurn(plan);
    const end=start+90000;
    let wait=0;
    while (stats.frames<120 && now()<end) {
      signal?.throwIfAborted();
      if (wait) await delay(wait,undefined,{signal});
      const frame=await read(960);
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
      if (dimensions!==size || o.capturedAt<=lastInput ||
          now()-o.capturedAt>1600 || now()<o.capturedAt) return finish('agent','截图或视口变化，复核当前整备。');
      view=inspectBattleFrame(frame.rgba);
      discovery?.observe(view,o);
      // A choice page ends a gather without authorizing an input on it.
      if (o.readOnly && !(plan.collect===true && view?.kind==='currencyBox'))
        return finish('agent','当前画面仅供复核。');
      const step=check(view,o.capturedAt);
      stats.xp=step.xp;
      stats.retries=step.retries;
      stats.rolls=step.rolls;
      if (step.collected!==undefined)stats.collected=step.collected;
      if (step.count>stats.confirmed) {
        const receiptAt=now()-start;
        for(const a of actions.slice(stats.confirmed,step.count))a.verifiedMs=receiptAt-a.atMs;
        stats.confirmed=step.count;
        stats.spent=step.spent;
        stats.returned=step.returned;
      }
      if (step.mode==='review') return {...finish('agent',step.reason,decisions.has(step.reason)),report:step.report,hits:step.hits};
      if (o.readOnly) return finish('agent','当前画面仅供复核。');
      if (step.mode==='done') return finish('done','已核实计划内全部整备操作。');
      if (step.mode==='wait') {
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
      const target=locateCurrencyAction(o,ready?{kind}:step);
      signal?.throwIfAborted();
      if (now()-o.capturedAt>1600 || now()>=end) break;
      if (!actions.length) {
        if (ledger.has(key)) return finish('agent','本计划已执行。');
        ledger.add(key);
      }
      issued=now();
      const action={kind,atMs:issued-start};
      if (step.name) action.name=step.name;
      if (step.id) action.id=step.id;
      if (step.groupSize) action.groupSize=step.groupSize;
      if (step.retry) action.retry=true;
      actions.push(action);
      // A lost reply is ambiguous. Keep the attempt on the ledger even if
      // the subsequent accessibility check fails. Never retry the gesture.
      if (target.end) await tab.drag(target.at,target.end);
      else await tab.click(target.at,{durationMs:kind==='hide'||ready?210:165});
      await tab.getAXState({emit:false});
      if (target.clear && typeof tab.move==='function') {
        signal?.throwIfAborted();
        await tab.move(target.clear);
        await tab.getAXState({emit:false});
      }
      lastInput=now();
      action.inputMs=lastInput-issued;
      // An in-process adapter can start the next capture in the same clock
      // tick as the acknowledgement. Require a strictly later timestamp.
      wait=2;
      if (ready) {
        await delay(wait,undefined,{signal});
        const preparation=summary();
        const resume=plan.finalNode?runCurrencyResults:runBattleResume;
        const result=await resume(tab,{sessionId,cycleId,observe,now,signal,record:options.record,
          onReceipt,afterInputAt:lastInput,family:'currency',currency:plan,
          verifiedBattleEntry:true,battleId:planId});
        const final=plan.afterBattle==='collect'?await gatherAfterVictory(tab,options,result):result;
        return {...final,preparation};
      }
    }
    return finish('agent','整备画面未及时确认，核对已执行的操作。');
  } catch (error) {
    return finish('agent',error.message);
  }
}
