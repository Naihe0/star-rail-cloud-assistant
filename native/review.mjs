// A short, explicitly reviewed segment. Capture, recognition and the daily
// planner must still agree on the fresh frame before every action.
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { compressViewport, decodeReviewViewport, resizeViewport } from '../automation/tab-observer.mjs';
import { classifyGameFrame } from '../automation/observe-game.mjs';
import { hasCurrencyCombatStrip, inspectBattleFrame } from '../automation/battle-vision.mjs';
import { inspectCurrencyRejoin } from '../automation/currency-rejoin.mjs';
import { checkReviewedPortraits } from './currency-portraits.mjs';
import { ordinaryWearReceipt } from '../automation/currency-loadout.mjs';
import { isCurrencyIntermission, standardRankRun, validCurrencyResultScope } from '../automation/currency.mjs';
import { captureCurrencyEntry, closedShopMatches, combatReadWindow, createNativePreparation, createCurrencyProgress, extendCombatWatch } from './currency-prep.mjs';
import { createStageOperator } from './stage.mjs';
import { benchLandingFlash, openNativeSession, readNativeFeatures } from './client.mjs';
import { liveNavigation } from './lumine-toggle.mjs';
import { createRouteVerifier } from './route-hud.mjs';
import { createTravelSession, travelSessionEnded } from './travel-session.mjs';

const root = new URL('../.local/native/', import.meta.url);
const bindingFields = ['parent', 'session', 'pid', 'epoch', 'replay', 'width', 'height'];
const observedCombat=new WeakMap();
const readable = text => typeof text === 'string' && !!text.trim();
const scopes = ['all','daily','stage','story','interaction','field','activity','weekly','battle','strategy','duResult'];

// A changed digit or a checked box can disappear in a thumbnail. Compare
// the original JPEG pixels inside the control and cost/team regions as well.
export function matchesDetails(reference, current, regions) {
  const { width, height, data } = reference;
  if (width !== current.width || height !== current.height || !regions?.length) return false;
  for (const r of regions) {
    const left = Math.max(0, r.left), top = Math.max(0, r.top);
    const right = Math.min(width, r.left + r.width), bottom = Math.min(height, r.top + r.height);
    if (![left, top, right, bottom].every(Number.isSafeInteger) || right <= left || bottom <= top) return false;
    for (let y = top; y < bottom; y += 8) {
      for (let x = left; x < right; x += 8) {
        let diff = 0;
        for (let j = y; j < Math.min(y + 8, bottom); j++) {
          for (let k = x; k < Math.min(x + 8, right); k++) {
            const off = (j * width + k) * 4;
            const delta = Math.abs(data[off] - current.data[off]) + Math.abs(data[off+1] - current.data[off+1]) +
              Math.abs(data[off+2] - current.data[off+2]);
            if (delta > 180 && ++diff >= 6) return false;
          }
        }
      }
    }
  }
  return true;
}

// Compare the reviewed preview to the initial live frame, including every
// small tile around the resource quote, team or control on a spending step.
export function matchesPreview(reference, current, strict) {
  const width = 384;
  const a = resizeViewport(reference, width), b = resizeViewport(current, width);
  if (a.height !== b.height || a.height < 100) return false;
  let total = 0, changed = 0;
  for (let y = 0; y < a.height; y += 12) {
    for (let x = 0; x < width; x += 16) {
      let sum = 0, n = 0;
      for (let j = y; j < Math.min(a.height, y + 12); j++) {
        for (let k = x; k < x + 16; k++) {
          const idx = (j * width + k) * 4;
          const delta = Math.abs(a.data[idx] - b.data[idx]) + Math.abs(a.data[idx+1] - b.data[idx+1]) +
            Math.abs(a.data[idx+2] - b.data[idx+2]);
          if (delta > 90) changed++;
          sum += delta;
          n++;
        }
      }
      if (strict && sum > 3 * 10 * n) return false;
      total += sum;
    }
  }
  const area = width * a.height;
  return total < 3 * area * (strict ? 3 : 14) && changed < area * (strict ? .02 : .16);
}

// The moving background of the Chinese hub occasionally changes most of a
// frame. At most two further observations are useful. This function never
// approves an input. The original full-frame comparison must still pass.
export function canResampleCurrencyHub(reference,current,point,attempt) {
  if(!Array.isArray(point) || point.length!==2 || !point.every(Number.isSafeInteger) ||
     point[0]<985 || point[0]>1130 || point[1]<635 || point[1]>661 ||
     ![0,1].includes(attempt) || inspectCurrencyRejoin(reference)?.phase!=='hub' ||
     inspectCurrencyRejoin(current)?.phase!=='hub')return false;
  return matchesDetails(reference,current,[
    {left:34,top:54,width:136,height:58},
    // The guide tab ends at y=306. Confetti below its border moves
    // independently of the label even when the menu is stationary.
    {left:59,top:281,width:96,height:25},
    {left:963,top:632,width:200,height:33},
  ]);
}

function accepts(view, request, first) {
  if (view.assist) return false;
  switch (request.flow) {
    case 'claims':
      return view.kind === 'training' || (view.kind === 'assignments' && request.checkAssignments === true) ||
        (view.kind === 'supply' && request.allowSupply === true && (!first || view.phase === 'claimable')) ||
        (!first && view.kind === 'itemsObtained');
    case 'stage':
      return first && ['stageSetup','party'].includes(view.kind);
    case 'resume':
      return (view.kind === 'battleResult' && view.victory === true && view.family === request.family) ||
        (!first && view.kind === 'stageSetup' && view.stageKind === request.family);
    case 'currency':
      if (view.kind==='currencyNotice' && view.phase==='outcome-animation' && view.readOnly)
        return request.currency.resumeAt===undefined;
      if (view.kind === 'currencyBattle' || (view.kind === 'battle' && view.autoBattle)) {
        return request.currency.resumeAt === undefined;
      }
      if (request.currency.finalNode) {
        return (view.kind === 'currencyResult' && (!first || view.phase === (request.currency.resumeAt ?? 'victory'))) ||
          (!first && (view.kind === 'currencyHub' || request.currency.runMode === 'standard' &&
            view.kind === 'currencyNotice' && view.phase === 'promotion'));
      }
      return (view.kind === 'battleResult' && view.victory === true && view.family === 'currency') ||
        (!first && (isCurrencyIntermission(view) ||
          ['preparation','currencyNotice'].includes(view.kind) && view.family === 'currency' ||
          view.kind === 'strategy' && view.choiceKind === 'investment'));
  }
  return false;
}

// An ultimate can replace nearly the whole picture between preview and
// capture. Only resume observing if two fresh frames independently show
// the same active battle HUD. Never grant an input ticket on this path.
async function reviewMovingBattle(reference,image,metadata,info,request,age) {
  // The physical viewport is bound by bindingFields. The observer can
  // request a smaller 16:9 JPEG than the original 720p preview.
  const scaled=reference.width===1280 && reference.height===720 &&
    [1120,1200].includes(image.width) && image.height===image.width*9/16;
  if(request.flow!=='currency' || request.currency.resumeAt!==undefined || age>15000 ||
      !scaled && (reference.width!==image.width || reference.height!==image.height) ||
      info.jpegWidth!==image.width || info.jpegHeight!==image.height ||
      !Number.isSafeInteger(info.capturedAt) || info.capturedAt<=metadata.capturedAt ||
      info.capturedAt-metadata.capturedAt>15000)return false;
  const prior=await classifyGameFrame(reference,{scope:'battle'});
  if(!accepts(prior,request,true) || !['currencyBattle','battle'].includes(prior.kind))return;
  const current=await classifyGameFrame(image,{scope:'battle'});
  // An obscured HUD is not evidence of continued combat. The caller can
  // keep polling for the original HUD with no action and no new approval.
  if(current.kind==='unknown')return 'transition';
  if(current.kind===prior.kind && accepts(current,request,true))return 'watch';
  if(accepts(current,request,true) && ['currencyBattle','battle'].includes(current.kind) &&
     hasCurrencyCombatStrip(reference) && hasCurrencyCombatStrip(image))return 'watch';
}

// Bind the handoff to the same verified task even when a new process opens
// the next leg. The caller still chooses a new route and reviews the image.
function travelScope(request) {
  const { sessionId, cycleId, navigation } = request;
  const fields = [sessionId, cycleId, navigation?.kind, navigation?.sceneId];
  if (navigation?.tone === 'purple') fields.push(navigation.tone);
  if (!fields.every(readable)) throw Error('invalid-travel-scope');
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export function createReviewVerifier(metadata, reference, request, now = Date.now) {
  const { sessionId, cycleId, reviewId, flow } = request;
  if (!readable(sessionId) || !readable(cycleId) || !/^[a-f0-9]{24}$/.test(reviewId) ||
      metadata.reviewId !== reviewId || !['stage','claims','resume','scan','travel','currency','currency-prep'].includes(flow) ||
      !Number.isSafeInteger(metadata.capturedAt) || metadata.jpegWidth !== reference.width ||
      metadata.jpegHeight !== reference.height) throw Error('invalid-native-review');
  if (flow === 'resume' && (!['relic','calyx'].includes(request.family) || !readable(request.selectedStageId))) {
    throw Error('expected-approved-relic-or-calyx');
  }
  if (flow === 'currency' && !validCurrencyResultScope(request.currency)) throw Error('invalid-currency-review');
  if (flow === 'currency-prep') return createNativePreparation(metadata,reference,request,matchesPreview,now,canResampleCurrencyHub);
  if (flow === 'travel') {
    if ((request.fromTravel !== undefined || metadata.travelScope !== undefined) &&
        metadata.travelScope !== travelScope(request)) {
      throw Error('different-travel-scope');
    }
    return createRouteVerifier(metadata, reference, request, matchesPreview, now);
  }
  const readOnly = flow === 'scan';
  if (flow === 'scan' && !scopes.includes(request.scope ?? 'all')) throw Error('unrecognized-scan-scope');
  let first = true, stopped = false;
  let watchUntil=metadata.capturedAt+180_000;
  return async function verify(info, jpeg) {
    const time=now(),age = time - metadata.capturedAt;
    if (stopped || !Number.isSafeInteger(age) || age < 0 || time>watchUntil ||
        bindingFields.some(key => info[key] !== metadata[key])) {
      stopped = true;
      throw Error('stale-or-different-native-review');
    }
    const image = await decodeReviewViewport(jpeg);
    if ((first || readOnly) && !matchesPreview(reference, image, flow === 'stage')) {
      const motion=first && await reviewMovingBattle(reference,image,metadata,info,request,age);
      if(motion==='transition')return {auth:'unknown',blocker:'unknown',screenVerified:false,transition:true};
      if(motion==='watch'){
        first=false;
        if(time-info.capturedAt<=2500)observedCombat.set(verify,info.capturedAt);
        return {sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true,readOnly:true};
      }
      stopped = true;
      throw Error('native-review-screen-changed');
    }
    // Manual preview review binds the exact visible page, even if no rule
    // knows its name yet. A read-only verifier never issues an input ticket.
    if (readOnly) return {sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true,readOnly:true};
    const scope = flow === 'claims' ? 'daily' : flow === 'stage' ? 'stage' : 'battle';
    let view = await classifyGameFrame(image, { scope });
    if (flow === 'currency' && !first && view.kind === 'unknown') {
      view = await classifyGameFrame(image, { scope: 'strategy' });
    }
    if (flow === 'resume' && !first && view.kind === 'unknown') {
      view = await classifyGameFrame(image, { scope: 'stage' });
    }
    if (!accepts(view, request, first)) {
      const transition = !first && view.kind === 'unknown';
      stopped = !transition;
      return { auth:'unknown', blocker:'unknown', screenVerified:false, transition };
    }
    if (flow === 'stage') {
      const at = request.stage?.at;
      if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isSafeInteger) ||
          !matchesDetails(reference, image, [...view.reviewRegions,
            { left: at[0] - 36, top: at[1] - 18, width: 72, height: 36 }])) {
        stopped = true;
        throw Error('native-review-details-changed');
      }
    }
    first = false;
    if(flow==='currency' && request.currency.resumeAt===undefined && time-info.capturedAt<=2500 &&
        (view.kind==='currencyBattle' || view.kind==='battle' && view.autoBattle===true))
      observedCombat.set(verify,info.capturedAt);
    else observedCombat.delete(verify);
    if (flow === 'currency' && !['battleResult','currencyResult'].includes(view.kind)) {
      if(request.currency.resumeAt===undefined)
        watchUntil=extendCombatWatch(watchUntil,view,info,time,metadata.capturedAt+615_000);
      return {sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true,readOnly:true};
    }
    return { sessionId, cycleId, auth:'ready', blocker:'none', screenVerified:true };
  };
}

// The final verified field frame may be reviewed directly for the next
// segment. Never refresh its age, carry over intent or create a new ticket.
export function travelPreview(state, jpeg, request, reviewId = randomBytes(12).toString('hex')) {
  if (
    request?.flow !== 'travel' ||
    state?.replay !== false ||
    !Number.isSafeInteger(state.capturedAt) ||
    state.jpegWidth !== 1280 ||
    state.jpegHeight !== 720 ||
    !Buffer.isBuffer(jpeg) ||
    !/^[a-f0-9]{24}$/.test(reviewId)
  )
    return;
  const keys = [...bindingFields, 'capturedAt', 'jpegWidth', 'jpegHeight'];
  return {
    ...Object.fromEntries(keys.map((k) => [k, state[k]])),
    reviewId,
    travelScope: travelScope(request),
    sha256: createHash('sha256').update(jpeg).digest('hex'),
  };
}

function currencyScope({sessionId,cycleId,currency:c}) {
  return createHash('sha256').update(JSON.stringify([sessionId,cycleId,c.version,c.season,c.runMode,
    c.runId,c.goal?.kind,c.finalNode])).digest('hex');
}

// Offer the actual last 720p board, never the previous input's frame.
// A new request will still consume the review and verify a fresh capture.
export function currencyBoardPreview(meta,frame,result,returnedAt,request,now=Date.now(),receipt) {
  const o=frame?.observation;
  const actions=result?.actions;
  const confirmed=!result?.preparation && !result?.gather && Array.isArray(actions) && actions.length>0 &&
    result.stats?.confirmed===actions.length &&
    actions.every(a=>a?.kind!=='battle' && Number.isFinite(a?.verifiedMs) && a.verifiedMs>=0);
  const completed=confirmed && result.mode==='done' && result.handoff?.kind==='done' &&
    request?.currency?.startBattle!==true;
  // A merge, projection or new equipment grant replaces the inventory.
  // Reuse only the verified *post*-transfer image for the next decision.
  // Neither the discarded plan nor the earlier drop check follows it.
  const last=confirmed && actions.at(-1);
  const changed=confirmed && ['new-gear','new-bench'].includes(result.reason) &&
    readable(result.report?.settled) &&
    (last.kind==='wear' && last.item===result.report.settled && !result.view?.shopOpen ||
     result.reason==='new-bench' && last.kind==='buy' && last.id===result.report.settled && result.view?.shopOpen);
  const decision=result?.mode==='agent' && result.handoff?.kind==='decision' &&
    (changed || ['plan-turn','target-found','new-shop','free-bench','collect-first'].includes(result.reason));
  if(request?.flow!=='currency-prep' || !validCurrencyResultScope(request.currency) ||
     !(decision || completed) ||
     result.view?.kind!=='preparation' || result.view.family!=='currency' ||
     typeof result.view.shopOpen!=='boolean' || result.view.pendingChoice || result.view.alternate ||
     result.view.placement?.warnings?.length || result.view.quickEquip ||
     meta?.replay!==false || meta.jpegWidth!==1280 || meta.jpegHeight!==720 ||
     o?.auth!=='ready' || o.blocker!=='none' || o.screenVerified!==true || o.readOnly ||
     o.sessionId!==request.sessionId || o.cycleId!==request.cycleId ||
     o.width!==meta.width || o.height!==meta.height || o.coordinateSpace!=='tab-click' ||
     !Number.isSafeInteger(returnedAt) || !Number.isSafeInteger(o.capturedAt) ||
     !Number.isSafeInteger(meta.capturedAt) || returnedAt<meta.capturedAt ||
     o.capturedAt<=returnedAt || now<o.capturedAt || now-o.capturedAt>1600 || !Buffer.isBuffer(frame.jpeg))return;
  if(last?.kind==='buy' && benchLandingFlash(result.view,frame.rgba))return;
  // A completed free gather proves that this turn's tray was empty just
  // before reopening. A store refresh cannot create another payout. Carry
  // the original timestamp, not a renewable permission or the prior plan.
  let trayCheckedAt;
  const batch=result.gather??result;
  if(result.view.shopOpen && batch.actions?.length && batch.stats?.confirmed===batch.actions.length) {
    const opened=batch.actions.at(-1).kind==='show' && result.reason==='plan-turn';
    const checked=batch.stats.collected===0 && batch.actions[0].kind==='hide' &&
      batch.actions[1]?.kind==='show';
    const trades=checked?batch.actions.slice(2):batch.actions;
    const rolled=batch.actions.at(-1).kind==='refresh' && !result.preparation &&
      (result.reason==='new-shop' || result.reason==='target-found' && confirmed &&
        trades.every(a=>a.kind==='refresh'));
    // Only carry a drop check through ordinary purchases whose exact
    // receipts were all returned. A merge, extra item, changed bench or
    // partial order must re-open the board for a new assessment.
    const buys=request.currency.buy;
    const sameBuy=(a,i)=>a.kind==='buy' && readable(a.name) && a.id===buys[i]?.id &&
      a.name===buys[i]?.name && buys[i]?.afterBench===undefined;
    const bought=completed && request.currency.version==='4.8' && request.currency.runMode==='standard' &&
      result.view.shop?.complete===true && !result.view.benchItems?.length &&
      trades.length>0 && Array.isArray(buys) && trades.length===buys.length &&
      trades.every(sameBuy);
    // A target may be reached in the same order as a set of ordinary
    // purchases. Only inherit the original pre-show observation after
    // checking the entire suffix. A merge or a new grant breaks the chain.
    const show=batch.actions.findLastIndex(a=>a.kind==='show');
    const suffix=batch.actions.slice(show+1);
    const n=Array.isArray(buys)?buys.length:0;
    const searched=confirmed && result.reason==='target-found' && request.currency.search &&
      !request.currency.startBattle && request.currency.version==='4.8' && request.currency.runMode==='standard' &&
      result.view.shop?.complete===true && !result.view.benchItems?.length &&
      suffix.length>n && suffix.every((a,i)=>i<n ? sameBuy(a,i) : a.kind==='refresh');
    if(searched && show>=0 && Number.isSafeInteger(frame.trayBeforeShow) &&
        frame.trayBeforeShow>meta.capturedAt && frame.trayBeforeShow<=returnedAt &&
        o.capturedAt-frame.trayBeforeShow<=75000)trayCheckedAt=frame.trayBeforeShow;
    else if(opened || ((rolled || bought) && checked))trayCheckedAt=o.capturedAt;
    else if((rolled || bought || searched && show<0) && request.fromCurrency===meta.reviewId &&
        Number.isSafeInteger(meta.trayCheckedAt) && meta.trayCheckedAt<=meta.capturedAt &&
        o.capturedAt-meta.trayCheckedAt<=75000)trayCheckedAt=meta.trayCheckedAt;
  }
  // A confirmed, deterministic wear-only batch may retain visibility
  // of the same shelf. Never renew the original timestamp with a drag.
  const hide=completed ? actions.findLastIndex(a=>a.kind==='hide') : -1;
  const following=completed && hide<0 && request.fromCurrency===meta.reviewId &&
    request.reviewId===meta.reviewId && meta.currencyScope===currencyScope(request) &&
    meta.shopReceipt?.at<meta.capturedAt && result.stats.spent===0 && result.stats.returned===0 &&
    request.currency.loadout?.length===actions.length &&
    actions.every((a,i)=>ordinaryWearReceipt(a,request.currency.loadout[i]));
  const shelf=following ? meta.shopReceipt :
    hide>=0 && receipt?.at>meta.capturedAt && receipt.at<=returnedAt &&
    actions.slice(hide+1).every(a=>a.kind==='deploy') ? receipt : undefined;
  const proof=shelf && request.currency.version==='4.8' && request.currency.runMode==='standard' &&
    closedShopMatches(shelf,result.view,o.capturedAt);
  return {...Object.fromEntries(bindingFields.map(k=>[k,meta[k]])),jpegWidth:1280,jpegHeight:720,
    ...(proof?{shopReceipt:structuredClone(shelf)}:{}),
    ...(trayCheckedAt!==undefined?{trayCheckedAt}:{}),
    capturedAt:o.capturedAt,reviewId:randomBytes(12).toString('hex'),currencyScope:currencyScope(request),
    sha256:createHash('sha256').update(frame.jpeg).digest('hex')};
}

async function saveCurrencyBoard(dir,request,meta,frame,result,returnedAt,receipt) {
  const preview=currencyBoardPreview(meta,frame,result,returnedAt,request,Date.now(),receipt);
  if(!preview)return;
  const name='currency-'+preview.reviewId,photo=new URL(name+'.jpg',dir);
  try {
    await writeFile(photo,frame.jpeg,{flag:'wx',mode:0o600});
    await writeFile(new URL(name+'.json',dir),JSON.stringify(preview),{flag:'wx',mode:0o600});
    return {reviewId:preview.reviewId,fromCurrency:preview.reviewId,
      ...(preview.shopReceipt?{shopReceipt:{readOnly:true,coins:preview.shopReceipt.shop.coins,
        expiresAt:preview.shopReceipt.at+75000,field:'review.shop="receipt"'}}:{}),
      capturedAt:preview.capturedAt,preview:fileURLToPath(photo)};
  }catch{
    // A failed optional export cannot turn a completed purchase into a retry.
    console.warn('currency-preview-save-failed');
  }
}

// A plan may be revised on the same preview only while the intent is being
// checked, before the one-use file is created. Never convert a runtime failure.
export function currencyDraftIssue(error,metadata,request,now=Date.now()){
  const age=now-metadata?.capturedAt;
  if(request?.flow!=='currency-prep' || metadata?.replay!==false ||
     !Number.isSafeInteger(metadata.capturedAt) || !Number.isSafeInteger(age) || age<0 || age>120000 ||
     !/^[a-f0-9]{24}$/.test(request.reviewId) || request.reviewId!==metadata.reviewId ||
     !validCurrencyResultScope(request.currency) || !readable(request.sessionId) || !readable(request.cycleId) ||
     !(error instanceof Error) || !['currency-plan-rejected','portrait-name-conflict'].includes(error.code))return;
  return {mode:'agent',reason:error.code,planOnly:true,attempted:0,message:error.message.slice(0,350)};
}

async function loadReview(request, replay, reviewRoot = root, returnCurrencyBoard=false) {
  const resume = request.fromTravel;
  if (
    resume !== undefined &&
    (replay || request.flow !== 'travel' || typeof resume !== 'string' || !/^[a-f0-9]{24}$/.test(resume))
  )
    throw Error('invalid-travel-preview');
  const board=request.fromCurrency;
  if(board!==undefined && (replay || resume!==undefined || request.flow!=='currency-prep' ||
      typeof board!=='string' || !/^[a-f0-9]{24}$/.test(board) || board!==request.reviewId ||
      !validCurrencyResultScope(request.currency)))throw Error('invalid-currency-preview');
  const name = board ? 'currency-'+board : resume ? 'travel-' + resume : replay ? 'replay' : 'preview';
  const data = JSON.parse(await readFile(new URL(name + '.json', reviewRoot), 'utf8'));
  const metadata = resume ? data.preview : data;
  if (!metadata) throw Error('unverified-travel-preview');
  if(board && metadata.currencyScope!==currencyScope(request))throw Error('different-currency-scope');
  const jpeg = await readFile(new URL(name + '.jpg', reviewRoot));
  if (metadata.replay !== replay || metadata.sha256 !== createHash('sha256').update(jpeg).digest('hex')) {
    throw Error('wrong-or-replaced-preview');
  }
  const reference = await decodeTrainingJpeg(jpeg);
  let verify;
  try{
    if(!replay && request.flow==='currency-prep' && metadata.reviewId===request.reviewId){
      const issue=await checkReviewedPortraits(reference,request.currency);
      if(issue)throw Object.assign(new Error(issue.message),{code:issue.reason});
    }
    verify=createReviewVerifier(metadata,reference,request);
  }catch(error){
    const issue=returnCurrencyBoard && !replay && currencyDraftIssue(error,metadata,request);
    if(issue)return issue;
    throw error;
  }
  // Only one caller can consume this local review, including after a crash.
  const used = new URL('used/', root);
  await mkdir(used, { recursive: true });
  await writeFile(new URL(metadata.reviewId, used), '', { flag: 'wx' });
  return verify;
}

// A timeout can occur between sending input and observing the first new
// frame. In that case the last JPEG still shows the pre-input position.
export function canReviewTravelFrame(result, events, capturedAt) {
  if (
    travelSessionEnded(result) ||
    !Number.isSafeInteger(capturedAt) ||
    ['stale-frame', 'frozen-feedback', 'expired-evidence', 'cancelled'].includes(result.reason)
  )
    return false;
  const lastInput = events.findLast((event) => event.event === 'input');
  return !lastInput || capturedAt > lastInput.ended;
}

async function reviewedLeg(request, travel, signal, reviewRoot = root, observationLog, watch) {
  const { sessionId, cycleId } = request;
  const events = [];
  const modelFrames = new Map();
  watch?.start();
  let last, preview, capturedAt;
  const result = await travel({
    intent: { ...request.navigation, sessionId, cycleId, signal },
    settlePreview: request.navigation.settlePreview !== false,
    async record(event) {
      events.push(event);
      if (event.event === 'input') watch?.input(event.action);
      if (observationLog && (event.requestId || event.event === 'model-skipped'))
        await logObservation('lumine.jsonl', event);
    },
    modelFrame: observationLog && ((requestId, phase, jpeg) => {
      const file = 'lumine-' + requestId + '-' + phase + '.jpg';
      modelFrames.set(file, jpeg);
      return file;
    }),
    onFrame: (jpeg, at, state, view) => {
      if (view) watch?.frame(jpeg, view);
      last = jpeg;
      preview = state;
      capturedAt = at;
    },
  });
  const name = 'travel-' + request.reviewId;
  async function logObservation(file, row) {
    await appendFile(new URL(file, observationLog), JSON.stringify({
      ...row, at: new Date(row.at ?? Date.now()).toISOString(), sceneId: request.navigation.sceneId,
      mode: 'live', task: request.task, routeId: request.reviewId,
    }) + '\n');
  }
  const reviewable = last && canReviewTravelFrame(result, events, capturedAt);
  const settled = !result.stats?.terminalReadOnly &&
    !['field-changed', 'interaction-changed', 'unsettled-field'].includes(result.reason);
  preview =
    reviewable && settled && preview?.capturedAt === capturedAt
      ? travelPreview(preview, last, request)
      : undefined;
  const sha256 = reviewable ? (preview?.sha256 ?? createHash('sha256').update(last).digest('hex')) : undefined;
  // In-memory submissions have no request file. Persist only replay inputs,
  // never a reusable copy of the authorization or the full request.
  const { sceneId, stallMs, timeoutMs, stopDistance, ignoreDistantPrompts } = request.navigation;
  const trace = observationLog && {
    sceneId, reviewId:request.reviewId, stallMs, timeoutMs, stopDistance, ignoreDistantPrompts,
    proof:reviewable ? { sha256, capturedAt } : undefined,
  };
  await writeFile(new URL(name + '.json', reviewRoot), JSON.stringify({ events, result, preview, trace }), { flag: 'wx' });
  if (reviewable) await writeFile(new URL(name + '.jpg', reviewRoot), last, { flag: 'wx' });
  await Promise.all([...modelFrames].map(([file, jpeg]) => writeFile(new URL(file, observationLog), jpeg, { flag: 'wx' })));
  if (observationLog) await logObservation('navigation.jsonl', { result, log: name + '.json',
    ...(reviewable ? { proof: name + '.jpg' } : {}) });
  if (!reviewable) return result;
  return {
    ...result,
    review: {
      file: name + '.jpg',
      log: name + '.json',
      sha256,
      ...(preview ? { next: { fromTravel: request.reviewId, reviewId: preview.reviewId } } : {}),
    },
  };
}

export async function openReviewedTravel({ sessionId, cycleId, reviewRoot = root, observationLog, captureTraining, watch, requireTakeover = false }) {
  const takeover = (await readNativeFeatures()).lumineTakeover === true;
  if (requireTakeover && !takeover) throw Error('lumine-takeover-disabled');
  return createTravelSession({
    sessionId,
    cycleId,
    load: (request) => {
      request.navigation = liveNavigation(request.navigation, takeover);
      return loadReview(request, false, reviewRoot);
    },
    execute: (request, travel, signal) => reviewedLeg(request, travel, signal, reviewRoot, observationLog, watch),
    open: (verify) =>
      openNativeSession({
        verify,
        nativeResize: true,
        routeAssist: true,
        uiObjectAssist: true,
        expectedTakeover: takeover,
        captureTraining,
      }),
  });
}

// Some REPL hosts stop a single tool call at five minutes even when the
// requested timeout is longer. Start once. A wait expiring only returns a
// small progress record, never another input or a second observation loop.
export function startCurrencyReview(input, options={}) {
  if(!['currency','currency-prep'].includes(input?.flow))throw Error('expected-currency-review');
  const sink=options.onCurrencyProgress;
  if(sink!==undefined && typeof sink!=='function')throw TypeError('invalid-currency-progress');
  let last;
  const job=runReviewed(input,{...options,onCurrencyProgress(event){
    last=event;
    return sink?.(event);
  }});
  return currencyReviewWaiter(job,()=>last);
}

export function currencyReviewWaiter(job, progress) {
  if(!(job instanceof Promise) || (progress!==undefined && typeof progress!=='function'))
    throw TypeError('expected-currency-promise');
  // Keep a rejection between REPL calls as a final result, not an
  // unhandled rejection. Each wait observes the exact same promise.
  const settled=job.then(result=>({pending:false,result}),error=>({failed:true,error}));
  return Object.freeze({async wait(ms=220_000){
    if(!Number.isSafeInteger(ms) || ms<1 || ms>240_000)throw RangeError('invalid-currency-wait');
    let timer;
    try{
      const outcome=await Promise.race([settled,new Promise(resolve=>{
        timer=setTimeout(()=>resolve({pending:true}),ms);
      })]);
      if(outcome.failed)throw outcome.error;
      if(outcome.pending){
        const event=progress?.();
        return event?{pending:true,phase:event.phase,elapsedMs:event.elapsedMs}:outcome;
      }
      return outcome;
    }finally{clearTimeout(timer);}
  }});
}

// A display copy is never a review file or an input coordinate space.
// Keep overlays, unidentified offers, choices and errors at source size.
export function compactCurrencyDisplay(v) {
  const s=v?.slots,m=v?.shop;
  if(v?.kind!=='preparation' || v.family!=='currency' || v.assist || v.ui?.covered ||
      v.alternate || v.pendingChoice || v.quickEquip || v.entering || v.placement?.warnings?.length ||
      v.redShelf || v.benchItems?.length || !s?.readOnly || !v.level?.readOnly ||
      !Number.isInteger(v.level.capacity) || !Number.isInteger(s.deployed) ||
      !/^[+.]{4}$/.test(s.front) || !/^[+.]{6}$/.test(s.back) || !/^[+.]{9}$/.test(s.bench))return false;
  if(v.shopOpen===false)return !m && v.language==='zh' && v.guideAvailable===true &&
    Number.isInteger(v.boardCoins) && v.rewards?.readOnly===true &&
    v.rewards.clear===true && v.rewards.drops?.length===0;
  return v.shopOpen===true && m?.readOnly===true && m.language==='zh' && m.complete===true &&
    Number.isInteger(m.coins) && m.unresolved?.length===0 &&
    Array.isArray(m.soldOut) && Array.isArray(m.offers) &&
    m.offers.every(o=>o?.name && Number.isInteger(o.cost) && !o.variablePrice) &&
    [...m.offers.map(o=>o.id),...m.soldOut].sort().join() === 's1,s2,s3,s4,s5';
}

export async function currencyDisplayJpeg(jpeg,{summary=false,exception=false}={}) {
  if(summary!==true || exception!==false)return jpeg;
  const frame=await decodeTrainingJpeg(jpeg);
  if(frame.width!==1280 || frame.height!==720 || !compactCurrencyDisplay(inspectBattleFrame(frame)))return jpeg;
  return compressViewport(resizeViewport(frame,960),90);
}

// Compact presentation only. Keep the full result on the original job so
// an interrupted REPL can re-render it without repeating a game operation.
// An attempt is not a receipt. Preserve that distinction for partial XP,
// equipment, a submitted battle and the following collection separately.
export function currencyReviewBrief(reply) {
  if(reply?.pending===true) {
    const {phase,elapsedMs}=reply;
    return {pending:true,...(phase?{phase,elapsedMs}:{})};
  }
  if(reply?.pending!==false || !reply.result)throw TypeError('expected-currency-wait-result');
  const r=reply.result;
  const brief={mode:r.mode,reason:r.reason};
  if(r.planOnly===true && r.attempted===0 && r.mode==='agent')
    return {...brief,planOnly:true,attempted:0,message:r.message};
  if(r.handoff?.kind)brief.handoff=r.handoff.kind;
  if(r.next)brief.next=r.next;
  function batch({actions=[],stats={}}) {
    const attempts=[];
    for(const a of actions) {
      const prev=attempts.at(-1);
      if(prev?.kind===a.kind && ['drop','xp','refresh'].includes(a.kind)){
        prev.count=(prev.count??1)+1;
        continue;
      }
      const item={kind:a.kind};
      for(const k of ['id','name','item','from','row','slot','equipped','combine','combineWith','retry'])
        if(a[k]!==undefined)item[k]=a[k];
      attempts.push(item);
    }
    const data={attempted:actions.length,confirmed:stats.confirmed,attempts};
    if(stats.bonusCopy){
      const {source,to}=stats.bonusCopy;
      data.bonusCopy={source,to};
    }
    for(const k of ['spent','returned','xp','rolls','collected','retries','elapsedMs'])
      if(stats[k])data[k]=stats[k];
    return data;
  }
  if(r.preparation)brief.preparation=batch(r.preparation);
  else if(Number.isInteger(r.stats?.confirmed))brief.preparation=batch(r);
  if(r.gather)brief.gather=batch(r.gather);
  if(r.report)brief.report=structuredClone(r.report);
  const goods=[...(r.indexStatus?.specials??[]),...(r.gather?.indexStatus?.specials??[])];
  if(goods.length && r.mode!=='stop' && r.mode!=='user')brief.observedGoods=structuredClone(goods);
  if(r.hits?.length)brief.hits=r.hits.map(({id,name,cost})=>({id,name,cost}));
  const settings=r.stats?.settings;
  if(settings)brief.settings={status:settings.status,speed:settings.view?.speed,auto:settings.view?.auto,
    actions:[...(settings.actions??[])]};
  if(r.stats?.outcome) {
    const {kind,phase,waitMs}=r.stats.outcome;
    brief.outcome={kind,phase,waitMs};
  }
  const results=r.actions?.filter(a=>a.action).map(a=>a.action);
  if(results?.length)brief.settlementAttempts=results;
  if(r.receipts?.length)brief.receipts=r.receipts.map(({source,outcome})=>({source,outcome}));
  if(r.nextReview && r.mode!=='stop' && r.mode!=='user')brief.hasBoard=true;
  return brief;
}

// The small CN promotion title can disappear at both reduced capture
// widths. Preserve the real viewport for this page, without inventing
// missing pixels, authorizing a click or relaxing the two-frame check.
export function currencyRatingCapture(request,phase,options) {
  return request.flow==='currency' && phase==='rating' && request.currency?.finalNode &&
    standardRankRun(request.currency) ? {...options,preferredWidth:1280} : options;
}

export async function runReviewed(input, { replay = false, reviewRoot = root, observationLog,
    onCurrencyProgress,returnCurrencyBoard=false } = {}) {
  if (typeof replay !== 'boolean') throw Error('invalid-replay-option');
  const request = structuredClone(input);
  const { flow, sessionId, cycleId } = request;
  if(typeof returnCurrencyBoard!=='boolean' || returnCurrencyBoard && (flow!=='currency-prep'||replay))
    throw Error('expected-live-currency-board');
  if(onCurrencyProgress!==undefined && !['currency','currency-prep'].includes(flow))
    throw Error('expected-currency-review');
  const progress=createCurrencyProgress(onCurrencyProgress);
  if (observationLog && (flow !== 'travel' || replay)) throw Error('expected-live-travel-observation');
  const takeover = flow==='travel' && !replay && (await readNativeFeatures()).lumineTakeover === true;
  if (flow==='travel') request.navigation = liveNavigation(request.navigation, takeover);
  const verify = await loadReview(request, replay, reviewRoot, returnCurrencyBoard);
  if(returnCurrencyBoard && verify?.planOnly===true)return verify;
  const date = new Intl.DateTimeFormat('sv-SE').format(new Date());
  const captureSession = date + '-native';
  const moving = flow === 'travel';
  const { game, tab, observe: capture, travel, routeModel } = await openNativeSession({
    verify, replay, nativeResize:true, captureSession, routeAssist:moving,
    captureTraining: observationLog ? false : undefined,
    uiObjectAssist: moving || replay && (flow === 'scan' || request.guardUi === true) ? true : undefined,
    expectedTakeover: takeover,
  });
  const expired=[];
  let hubUntil=0;
  let resultPhase=request.currency?.resumeAt;
  async function observe(options) {
    progress?.mark('watch');
    // During a cut-in the verifier withholds the input ticket. Only a fresh
    // match can end this bounded, read-only wait.
    let frame;
    const standardFinal = flow === 'currency' && request.currency.finalNode && request.currency.runMode === 'standard';
    const start=Date.now(),window=combatReadWindow(observedCombat.get(verify),start);
    const inCombat=flow==='currency' && window>14000;
    const polls = inCombat ? 56 : standardFinal ? 32 : flow === 'currency' ? 16 : 3;
    for (let i = 0; i < polls; i++) {
      const preferredWidth = options?.preferredWidth === 1120 ? 1200 : 1120;
      const next=currencyRatingCapture(request,resultPhase,i === 1 ? { ...options, preferredWidth } : options);
      if(standardFinal && request.currency.resumeAt!==undefined && hubUntil>Date.now()){
        // After the last page the driver can only read the hub. Keep a
        // single deadline across transitions; never resubmit a click.
        frame=await captureCurrencyEntry({capture,tab,now:Date.now,entry:()=>true,expired,
          until:hubUntil,preferredWidth:next?.preferredWidth??1120});
      }else if(flow==='currency' && request.currency.resumeAt===undefined){
        frame=await captureCurrencyEntry({capture,tab,now:Date.now,entry:()=>true,expired,watch:true,inCombat,
          until:inCombat?start+window:Date.now()+10000,preferredWidth:next?.preferredWidth??1120});
      }else frame=await capture(next);
      if (!frame.observation?.transition || inCombat && Date.now()+420>=start+window) break;
      if (flow === 'currency') await delay(420);
    }
    return frame;
  }
  async function onReceipt({ source, family, jade, capturedAt }, jpeg) {
    progress?.mark('receipt');
    if(source==='currency-victory')resultPhase='rating';
    if(source==='currency-rating')resultPhase='team';
    if (replay) return;
    const dir = new URL('../receipts/' + captureSession + '/', root);
    await mkdir(dir, { recursive:true });
    const file = [source ?? family ?? 'result', jade ?? 'items', capturedAt].join('-') + '.jpg';
    await writeFile(new URL(file, dir), jpeg, { flag:'wx' });
    // runCurrencyResults records before dispatch and only observes again
    // after successful execution. A rejected input exits the driver.
    if(source==='currency-damage')hubUntil=Date.now()+10000;
  }
  const options = { sessionId, cycleId, observe, onReceipt };
  try {
    progress?.mark('begin');
    if (flow==='currency-prep') return await verify.run({game,tab,capture,onReceipt,progress,
      onBoard:returnCurrencyBoard?saveCurrencyBoard.bind(null,reviewRoot,request):undefined});
    if (moving) {
      await routeModel?.prepare();
      return await reviewedLeg(request, travel, undefined, reviewRoot, observationLog);
    }
    if (flow === 'scan') {
      let review;
      const result = await game.scan({sessionId,cycleId,observe,scope:request.scope ?? 'all',
        strategy:request.strategy,maxFrames:1,reviewUi:true,uiObjectAssist:true,
        async onReview(jpeg, info) {
          const file = 'review-' + request.reviewId + '.jpg';
          await writeFile(new URL(file,root),jpeg,{flag:'wx'});
          review = {file,regions:info.regions.length,bytes:jpeg.length};
        },
      });
      return {...result,readOnly:true,review};
    }
    if (flow === 'claims') {
      return await game.runDailyClaims({ ...options, allowSupply: request.allowSupply === true,
        checkAssignments: request.checkAssignments === true, supplyStatus: request.supplyStatus });
    }
    if (flow === 'resume') {
      const { selectedStageId, family } = request;
      return await game.runBattleResume({ ...options, selectedStageId, family, plan: { stageIds:[selectedStageId] } });
    }
    if (flow === 'currency') {
      const battle = { ...options, currency:request.currency, family:'currency', intervalMs:700,
        ...(request.currency.resumeAt===undefined?{watchLongBattle:true}:{timeoutMs:165_000}) };
      const result=request.currency.finalNode
        ? await game.runCurrencyResults(battle) : await game.runBattleResume(battle);
      return expired.length?{...result,expiredCaptures:expired}:result;
    }
    const advance = createStageOperator({ game, observe }, { sessionId, cycleId, plan: request.plan,
      guardUi:request.guardUi });
    return await advance(() => request.stage);
  } finally {
    const cleanup = await Promise.allSettled([
      Promise.resolve().then(() => tab.stop()), routeModel?.close(),
      game.closeUiDetector(), game.closeDuDetector(),
    ]);
    const failed = cleanup.find((entry) => entry.status === 'rejected');
    if(progress){
      const log=await progress.close();
      if(log.failures)console.warn('currency-progress-write-failed',log.failures);
    }
    if (failed) throw failed.reason;
  }
}
