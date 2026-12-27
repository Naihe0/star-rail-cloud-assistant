import { setTimeout as delay } from 'node:timers/promises';
import { createBattleControlCheck, readBattleControls } from './battle-controls.mjs';
import { createCuaDriver } from './cua-driver.mjs';
import { createFrameReader } from './observe-game.mjs';

// Reuse an attempt after a timeout, abort or lost acknowledgement. A fresh
// battle ID comes from the confirmed entry, never from a polling iteration.
const checks = new WeakMap();
const actions = { speed:'battle.enableDoubleSpeed', auto:'battle.enableAuto' };
const valid = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 180;

export function battleControlGuard(tab, options) {
  const {sessionId,cycleId,battleId,verifiedBattleEntry,signal,now=Date.now} = options;
  if (verifiedBattleEntry !== true || ![sessionId,cycleId,battleId].every(valid)) {
    throw new TypeError('请核对本次入战和唯一战斗编号。');
  }
  if (!checks.has(tab)) checks.set(tab,new Map());
  const store = checks.get(tab), key = JSON.stringify([sessionId,cycleId,battleId]);
  if (!store.has(key)) {
    if (store.size >= 1024) throw new Error('本会话已达到战斗检查上限。');
    store.set(key, { check:createBattleControlCheck(), last:-Infinity, actions:[], locked:0 });
  }
  const state = store.get(key);
  // A new reader no longer has the last JPEG for duplicate detection. Keep
  // the attempt ledger, but never finish a two-frame pair across that gap.
  const breakPair = () => {
    state.check(undefined, state.last);
    state.size=undefined;
    state.view=undefined;
  };
  if (!state.closed && state.size) breakPair();
  const summary = () => ({ status:state.status, view:state.view, actions:[...state.actions], locked:state.locked,
    ...(state.discarded?{discarded:state.discarded}:{}) });
  const inspect = async ({rgba,jpeg,observation},sequence,discardDelayed=false) => {
    if (state.closed) return state.status;
    signal?.throwIfAborted();
    const {capturedAt,width,height} = observation;
    const observedAt=now();
    if (observation.sessionId!==sessionId || observation.cycleId!==cycleId || observation.readOnly ||
        observation.auth!=='ready' || observation.blocker!=='none' || observation.screenVerified===false ||
        observation.coordinateSpace!=='tab-click' || !Number.isSafeInteger(capturedAt) ||
        ![width,height].every(n=>Number.isSafeInteger(n)&&n>0) || capturedAt<=state.last ||
        !Number.isFinite(observedAt) || observedAt<capturedAt) {
      breakPair();
      return state.status='review';
    }
    state.last=capturedAt;
    // A delayed, otherwise valid battle frame is never evidence. Before
    // the first input only, let the delegated watcher request a new pair.
    // The budget belongs to the battle, not to a single watcher call.
    if (observedAt-capturedAt>1600) {
      breakPair();
      if(discardDelayed===true && !state.actions.length && observedAt-capturedAt<=4000 &&
          (state.discarded??0)<2) {
        state.discarded=(state.discarded??0)+1;
        return state.status='discarded';
      }
      return state.status='review';
    }
    // Transition to a result uses two different capture widths. Clear the
    // HUD pair here without delaying or consuming the result observations.
    if (!readBattleControls(rgba)) {
      breakPair();
      state.status='no-hud';
      return state.status;
    }
    const viewport = [width,height,rgba.width,rgba.height].join('/');
    if (state.size && state.size!==viewport) {
      breakPair();
      return state.status='resized';
    }
    state.size=viewport;
    const result = state.check(rgba,capturedAt);
    state.view=result.view;
    state.status=result.reason;
    if (result.reason==='locked') state.locked++;
    if (result.mode==='done' || result.mode==='review') {
      state.closed=true;
      return state.status;
    }
    if (result.mode!=='candidate') return state.status;
    const {control,view} = result;
    if (!Object.hasOwn(actions,control) || view[control]!=='off' || state.actions.includes(control)) {
      return 'review';
    }
    const scale = Math.min(rgba.width/880,rgba.height/495);
    const at = [Math.round(rgba.width/2 + ((control==='speed'?762:808)-440)*scale),
      Math.round((rgba.height-495*scale)/2 + 22*scale)];
    const action=actions[control];
    const capture={width:rgba.width,height:rgba.height,left:0,top:0,sourceWidth:width,sourceHeight:height};
    const current={flow:'battle',screen:'battle.settings',jpeg,observation:{...observation,sequence,screenVerified:true,
      stateKey:'battle-settings-'+control},controls:[{action,enabled:true,sequence,capture,at}]};
    const driver=createCuaDriver(tab,async()=>current,{now});
    const frame=await driver.observe();
    signal?.throwIfAborted();
    if (now()-capturedAt>1600) return 'review';
    state.actions.push(control);
    state.status='sent';
    try {
      await driver.execute({mode:'action',action},frame);
    } finally {
      state.last=Math.max(now(),state.last);
    }
    return state.status;
  };
  return { inspect, summary, breakPair, get closed(){return state.closed;} };
}

// For delegated fights outside a result workflow. A caller can resume the
// same battle after a cut-in. This function never handles a result or a choice.
export async function ensureBattleControls(tab, options) {
  const {now=Date.now,signal,timeoutMs=12000,intervalMs=180} = options;
  let guard;
  const finish=(mode,reason)=>({mode,reason,settings:guard?.summary()});
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>90000 ||
      !Number.isSafeInteger(intervalMs) || intervalMs<80 || intervalMs>1200) {
    return finish('agent','请核对战斗检查时限。');
  }
  try {
    guard=battleControlGuard(tab,options);
    const read=createFrameReader(options), end=now()+timeoutMs;
    let sequence=0;
    while (now()<end) {
      signal?.throwIfAborted();
      const frame=await read(1120);
      if (frame.mode==='stop'||frame.mode==='agent') return finish(frame.mode,frame.reason);
      if (now()>=end) break;
      if (frame.mode==='fresh') {
        const state=await guard.inspect(frame,++sequence);
        if (state==='confirmed') return finish('done','已核实自动战斗和二倍速。');
        if (guard.closed || state==='review') return finish('agent','开关状态或回执不明，保留已发出的操作。');
      }
      await delay(Math.max(0,Math.min(intervalMs,end-now())),undefined,{signal});
    }
    return finish('agent','当前可能在演出、受限战斗或结算中，未确认的开关保持原状。');
  } catch (error) {
    return finish('agent',error.message);
  }
}
