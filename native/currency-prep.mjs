// Use the common finite planner in the isolated Windows game. The first board
// comes from the consumed local review. No coordinates or paths come from JSON.
import { setTimeout as delay } from 'node:timers/promises';
import { runSessionExtension } from '../session.mjs';
import { hasNetworkSpinner, inspectBattleFrame, isCurrencyStageBanner, isLockedCurrencyPayout, isOpeningCurrencyChoice } from '../automation/battle-vision.mjs';
import { readBattleControls } from '../automation/battle-controls.mjs';
import { prepareCurrencyTurn, currencyBoardNotes } from '../automation/currency-prep.mjs';
import { verifiedCurrencyOffer } from '../automation/currency-coins.mjs';
import { sameBenchPortrait, hasPeppyRoleSeat } from '../automation/currency-placement.mjs';
import { sameLoadoutGesture } from '../automation/currency-loadout.mjs';
import { dismissibleTracking } from '../automation/currency-rewards.mjs';
import { inspectCurrencyReview, locateCurrencyAction, runCurrencyPreparation } from '../automation/currency-run.mjs';
import { canContinueCurrencyLoss, isCurrencyDecision, isCurrencyIntermission, standardRankRun, validCurrencyResultScope } from '../automation/currency.mjs';
import { decodeReviewViewport } from '../automation/tab-observer.mjs';
import { createCurrencyRejoin } from './currency-rejoin.mjs';
import { createInvestmentPick, createEncounterPick, createSupplyPick } from './currency-investment.mjs';

const identity=['parent','session','pid','epoch','replay','width','height'];
const same=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
const blocked={auth:'unknown',blocker:'unknown',screenVerified:false};
const board=v=>v?.kind==='preparation' && v.family==='currency' && typeof v.shopOpen==='boolean';
// Record the exact board seen before reopening after a sale. Only a
// complete, unobscured tray can support the following search handoff.
export function clearSearchTray(v) {
  return board(v) && !v.shopOpen && v.language==='zh' && !v.quickEquip &&
    !v.alternate && !v.pendingChoice && !v.placement?.warnings?.length &&
    !v.benchItems?.length && !v.assist && !v.ui?.covered &&
    v.rewards?.readOnly===true && v.rewards.clear===true && v.rewards.drops?.length===0;
}
// A shop receipt describes the shelf immediately before this board closed.
// It is not a new budget or a transferable permission to start a battle.
export function closedShopMatches(receipt,v,at) {
  const s=receipt?.shop;
  return board(v) && v.shopOpen===false && v.language==='zh' && !v.quickEquip &&
    !v.alternate && !v.pendingChoice && !v.placement?.warnings?.length &&
    v.rewards?.readOnly===true && v.rewards.clear===true && v.rewards.drops?.length===0 &&
    Number.isSafeInteger(at) && Number.isSafeInteger(receipt?.at) && at>receipt.at && at-receipt.at<=75000 &&
    s?.complete===true && s.readOnly===true && s.language==='zh' &&
    Number.isSafeInteger(s.coins) && s.coins>=0 && s.coins<=999 && s.coins===v.boardCoins &&
    Array.isArray(s.unresolved) && !s.unresolved.length && Array.isArray(s.soldOut) &&
    Array.isArray(s.offers) && s.offers.every(o=>verifiedCurrencyOffer(o,'zh')) &&
    [...s.soldOut,...s.offers.map(o=>o.id)].sort().join('|')==='s1|s2|s3|s4|s5';
}

export function resolveShopReceipt(meta,request,plan,at){
  if(plan.review?.shop!=='receipt')return;
  if(!(plan.startBattle || plan.search) || plan.collect || plan.version!=='4.8' || plan.runMode!=='standard' ||
     meta.replay!==false || !request.fromCurrency || request.fromCurrency!==meta.reviewId ||
     request.reviewId!==meta.reviewId || !Number.isSafeInteger(meta.capturedAt) ||
     !(meta.shopReceipt?.at<meta.capturedAt && meta.capturedAt<=at) ||
     !closedShopMatches(meta.shopReceipt,plan.before,at))
    throw TypeError('当前棋盘没有同余额的有效收店回执。按当前图重新核实货架，或用 collect:true 收奖开店。');
  plan.review.shop=structuredClone(meta.shopReceipt.shop);
}
// On the CN client the formation flashes and the shop and level disappear
// before the combat HUD arrives. The last closed, full formation can stay
// visible for a few seconds after Start while the client locks its controls.
export function awaitingCurrencyEntry(v,enteredAt,at){
  if(!Number.isSafeInteger(enteredAt) || !Number.isSafeInteger(at) || at<enteredAt ||
      v?.family!=='currency' || v.kind!=='preparation' || v.pendingChoice ||
      v.alternate || v.quickEquip || v.placement?.warnings?.length)return false;
  const elapsed=at-enteredAt;
  if(elapsed<1800)return true;
  if(v.shopOpen===undefined && !v.level && !v.slots)
    return elapsed<(v.guideAvailable===true && !v.shop ? 12000 : 5500);
  return elapsed<3600 && v.shopOpen===false && v.language==='zh' && v.guideAvailable===true &&
    v.rewards?.clear===true && !v.rewards.drops?.length && v.level?.capacity>=3 &&
    v.level.capacity===v.slots?.deployed && !v.shop;
}

// The final boss can load on a completely black surface. Extend only
// read-only polling for that surface, bounded from the original click.
// An unknown scene with text, a modal or any illuminated RGB pixel does
// not qualify. A new capture cannot move the absolute deadline.
export function currencyBlackoutDeadline(image,ack,at) {
  return blackReadLimit(image,ack,at,42000,false);
}

// The CN node map may still be sliding away when the first combat read
// expires. A blue title with four dark glyphs over a full-width rail
// buys passive reads only. An unknown picture cannot renew the deadline.
export function currencyStageBannerDeadline(image,ack,at) {
  if(!Number.isSafeInteger(ack) || !Number.isSafeInteger(at) || at<ack || at>=ack+24000 ||
      !isCurrencyStageBanner(image))return 0;
  return ack+24000;
}

// After the verified final Settle click the client can leave just its
// footer lit for over 14 s. Ignore that small area ONLY while waiting for
// the rating. This never authenticates a frame or authorizes an action.
export function currencyRatingDeadline(image,ack,at) {
  return blackReadLimit(image,ack,at,32000,true);
}

function blackReadLimit(image,ack,at,limit,footer) {
  if(!Number.isSafeInteger(ack) || !Number.isSafeInteger(at) || at<ack || at>=ack+limit)return 0;
  return emptyCurrencyFrame(image,footer)?ack+limit:0;
}

// A passive preview may discard a fade to black, including the client
// footer. Even a single lit pixel elsewhere returns control immediately.
export function emptyCurrencyFrame(image,footer=true) {
  if(image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4)return false;
  const {data}=image;
  for(let i=0;i<data.length;i+=4) {
    if(data[i+3]!==255)return false;
    if(data[i]<=8 && data[i+1]<=8 && data[i+2]<=8)continue;
    if(!footer || i<696*1280*4 || i>=712*1280*4 || i/4%1280<24 || i/4%1280>=104)return false;
  }
  return true;
}
// A free copy can rank up after the payout. Its animation locks the
// store until a choice or the next board appears. Do not grant a new
// deadline per frame or hide any actual choice, quote or warning.
export function awaitingCurrencyPayout(v,until,at) {
  if(!Number.isSafeInteger(until) || until<=0 || !Number.isSafeInteger(at) ||
      at<until-5500 || v?.kind!=='preparation' || v.family!=='currency' ||
      v.pendingChoice || v.alternate || v.quickEquip || v.placement?.warnings?.length)return false;
  if(at<until)return !board(v) || !v.slots || !v.level;
  return at<until+6500 && v.shopOpen===undefined && !v.shop && !v.level && !v.slots &&
    (v.guideAvailable===true || v.entering===true && v.readOnly===true);
}

// A verified result can spend the entire normal read window reconnecting.
// Only consecutive network frames or a locked reward banner can borrow
// time. Never extend the input lease, replay Continue or hide a choice.
export function createPayoutWait() {
  let release,spinners=0,network=false,deadline=0;
  return {
    until:()=>deadline,
    read(v,image,until,at){
      deadline=0;
      if(!Number.isSafeInteger(until) || until<=0 || !Number.isSafeInteger(at) ||
          at<until-5500 || at>=until-5500+28000)return false;
      if(release!==until-5500){release=until-5500;spinners=0;network=false;}
      if(!v && hasNetworkSpinner(image)){
        if(++spinners>=3){network=true;deadline=release+26000;}
        return true;
      }
      spinners=0;
      if(v && (v.family!=='currency' || v.kind!=='preparation' || v.shopOpen!==undefined ||
          v.alternate || v.pendingChoice || v.quickEquip || v.placement?.warnings?.length))return false;
      if(!isLockedCurrencyPayout(image))return false;
      deadline=release+(network?28000:18000);
      return at<deadline;
    }
  };
}
const serial=v=>JSON.stringify([v.slots,v.boardCoins,v.level,v.benchItems,v.alternate,!!v.quickEquip]);

// Older workers send only a total. Never use partial or inconsistent
// diagnostics, or let them influence verification and input decisions.
const captureSteps=['before','print','resize','encode','after'];
export function readCaptureParts(parts,elapsed) {
  if(!Array.isArray(parts) || parts.length!==captureSteps.length ||
     !Number.isSafeInteger(elapsed) || elapsed<0 || elapsed>2500)return;
  let sum=0;
  for(const ms of parts) {
    if(!Number.isSafeInteger(ms) || ms<0 || ms>elapsed)return;
    sum+=ms;
  }
  if(sum===elapsed)return Object.freeze([...parts]);
}

// Separate worker-side PrintWindow/resize/encode from transport, JPEG
// decoding and board verification. Do not retain the pixels or an input
// ticket. The worker rounds its stopwatch down to whole milliseconds.
export function createCurrencyFrameTiming() {
  const buckets=new Map();
  return {
    add(phase,info,decode,vision,comparison=0){
      if(!Number.isFinite(info.captureMs) || info.captureMs<0 ||
         !Number.isFinite(info.requestMs) || info.requestMs<0 ||
         ![decode,vision,comparison].every(n=>Number.isFinite(n) && n>=0))return;
      let rows=buckets.get(phase);
      if(!rows)buckets.set(phase,rows=[]);
      rows.push([info.captureMs,Math.max(0,info.requestMs-info.captureMs),decode,vision,comparison,
        readCaptureParts(info.captureParts,info.captureMs)]);
    },
    report(){
      const fields=['capture','transport','decode','vision','comparison'];
      const rounded=v=>Math.round(v*100)/100;
      const summarize=(rows,names)=>{
        const stats={frames:rows.length};
        names.forEach((key,i)=>{
          const times=rows.map(row=>row[i]).sort((a,b)=>a-b);
          const at=p=>rounded(times[Math.floor(times.length*p)]);
          stats[key]={ms:rounded(times.reduce((a,b)=>a+b,0)),p50:at(.5),p90:at(.9)};
        });
        return stats;
      };
      const groups={};
      for(const [name,rows] of buckets){
        const stats=groups[name]=summarize(rows,fields);
        const parts=rows.map(row=>row[fields.length]).filter(Boolean);
        if(parts.length)stats.worker=summarize(parts,captureSteps);
      }
      return groups;
    },
  };
}

// Only an ongoing, newly captured HUD can keep this observer alive.
// No input ticket or previously reviewed frame gets a new lifetime.
export function extendCombatWatch(until,view,info,now,hardEnd) {
  if(!(view?.kind==='currencyBattle' || view?.kind==='battle' && view.autoBattle===true) ||
      !Number.isSafeInteger(info.capturedAt) || now>until || info.capturedAt>now ||
      now-info.capturedAt>2500)return until;
  return Math.min(hardEnd,Math.max(until,info.capturedAt+90_000));
}

// A cut-in can obscure the HUD while the child is still healthy. Only
// extend a passive read that follows a recent *verified* battle frame.
// Never grant more time to a pending input, result, or initial review.
export function combatReadWindow(previous,at) {
  return Number.isSafeInteger(previous) && Number.isSafeInteger(at) &&
    at>=previous && at-previous<=12000 ? 30000 : 14000;
}

// Between the validated Start/Continue click and the first new HUD, a
// slow worker can consume a large part of the read budget. Grant that
// time back once. This never moves an input deadline or retries a click.
export function transitionReadDeadline(start,window,ack,expired) {
  const limit=start+window;
  if(window!==14000 || !Number.isSafeInteger(start) || !Number.isSafeInteger(ack) ||
      ack>start || start-ack>6000 || !Array.isArray(expired))return limit;
  const lost=expired.filter(e=>Number.isSafeInteger(e?.at) && e.at>=start && e.at<limit &&
    Number.isSafeInteger(e.elapsedMs) && e.elapsedMs>=2500).reduce((ms,e)=>ms+e.elapsedMs,0);
  return limit+Math.min(lost,12000);
}

// Log just the phase, elapsed time and acknowledged action type. Delivery
// never blocks a gesture or serializes a screenshot, ticket, name or PID.
export function createCurrencyProgress(sink,now=Date.now) {
  if(sink===undefined)return;
  if(typeof sink!=='function')throw TypeError('invalid-currency-progress');
  const start=now();
  let phase,last=start,sequence=0,pending=Promise.resolve(),closed=false,failures=0;
  function mark(next,action) {
    const at=now();
    if(closed || (!action && next===phase && at-last<15000))return;
    phase=next;
    last=at;
    const event=Object.freeze({sequence:++sequence,at,elapsedMs:at-start,phase,...(action?{action}:{})});
    pending=pending.then(()=>sink(event)).catch(()=>{failures++;});
  }
  return {mark,async close(){
    mark('end');
    closed=true;
    await pending;
    return {events:sequence,failures};
  }};
}

// PrintWindow can exceed the worker's 2.5 second limit during a load,
// a cut-in or a busy preparation screen. Only a capture can be renewed.
// Recheck the binding before requesting a *new* capture. This handler is
// never used for a failed input, a short identity change or a focus error.
export async function captureCurrencyEntry({capture,tab,now,entry,until,expired,preferredWidth=1280,watch=false,inCombat=false}) {
  for (;;) {
    const at=now();
    try {
      return await capture({preferredWidth});
    } catch(error) {
      const end=now();
      const queued=error.message==='native-request-timeout' && end-at>=8000;
      // One multi-minute fight may contain several independent cut-ins.
      // Preserve the per-incident bound and an absolute cap. A long gap
      // never grants more attempts to a preparation click or a drag.
      const recent=watch ? expired.filter(x=>x.at+x.elapsedMs>end-30000) : expired;
      // A worker stall may first time out PrintWindow, then queue one
      // read behind it. Only an active combat observer may recover this
      // mixed pair. Keep the original bound for consecutive pipe timeouts.
      const mixed=watch && inCombat && recent.length===1 && recent[0].frameExpired===true;
      if((error.message!=='frame-changed' && !queued) || !entry() || end-at<2500 ||
          expired.length>=12 || recent.length>=2 || queued && recent.length && !mixed || end>=until)throw error;
      // A long load can leave Status queued behind the expired capture.
      // Only use the longer, ticket-free status read if it fits entirely
      // inside the existing combat observation window.
      const passiveRead=watch && !inCombat && until-end>=24000;
      const state=await tab.getAXState({emit:false,...(passiveRead?{passiveRead:true}:{})});
      if(state?.status!=='active' || now()>=until)throw error;
      expired.push({at,elapsedMs:end-at,...(!queued && watch && inCombat?{frameExpired:true}:{})});
    }
  }
}

// A shelf, refund or landing can be hidden behind a reconnect spinner.
// Receipts are independent. Only an acknowledged local input can start
// this wait. No marker travels in a plan or issues an input ticket.
export function createShelfWait(now=Date.now) {
  let released,network=false,kind,choice=false,refundSpinners=0;
  return {
    input(action) {
      kind=action;
      released=['refresh','deploy','swap','sell'].includes(action)?now():undefined;
      network=false;
      choice=false;
      refundSpinners=0;
    },
    readable() {
      if(refundSpinners<3)refundSpinners=0;
    },
    blocked(image) {
      if(kind==='sell' && now()>=released && now()-released<5500 && refundSpinners<3){
        refundSpinners=hasNetworkSpinner(image)?refundSpinners+1:0;
        network ||= refundSpinners>0;
        return;
      }
      if(released!==undefined && !network && now()>=released && now()-released<5500){
        network=kind!=='swap' && hasNetworkSpinner(image);
        if((kind==='deploy' || kind==='swap') && !choice && now()-released<3300)
          choice=isOpeningCurrencyChoice(image);
      }
    },
    until(deadline) {
      if(refundSpinners>=3)return Math.max(deadline,released+18000);
      if(network)return Math.max(deadline,released+5500);
      return choice?Math.max(deadline,released+3300):deadline;
    },
    delayed() {
      return kind==='refresh' && network && now()>=released && now()-released<=6500;
    },
    delayedRefund() {
      return kind==='sell' && refundSpinners>=3 && now()>=released && now()-released<=20000;
    },
    delayedLanding() {
      // Keep the no-retry constraint until the step finishes, even if its
      // receipt expires. The planner checks both absolute deadlines.
      return kind==='deploy' && network;
    }
  };
}

// Show only positive star markers. Missing markers do not establish that
// a unit has a single star. The sale panel still has to confirm the quote.
export function reviewedBenchStars(v) {
  const s=v?.slots,up=v?.benchUpgrades;
  if(v?.kind!=='preparation' || v.family!=='currency' || !s?.readOnly ||
      !/^[+.]{9}$/.test(s.bench) || v.pendingChoice || v.quickEquip || !up?.readOnly)return;
  const rows=Object.entries(up.bySlot??{}).filter(([k,n])=>/^[1-9]$/.test(k) &&
    s.bench[Number(k)-1]==='+' && (n===2 || n===3));
  if(rows.length)return Object.fromEntries(rows);
}

// This second phase can only toggle the shop, collect a verified orb or
// inspect an available box. It cannot start another battle or buy anything.
function gatheringTarget(meta,v,point) {
  if(!board(v) || v.pendingChoice)return false;
  const matches=step=>same(point,locateCurrencyAction(meta,step).at);
  if(v.quickEquip)return dismissibleTracking(v) && matches({kind:'dismiss-tracking',rows:v.quickEquip.rows});
  if(v.shopOpen)return matches({kind:'hide'});
  if(!v.rewards?.readOnly)return false;
  return v.rewards.clear && matches({kind:'show'}) ||
    v.rewards.drops.some(drop=>matches({kind:'drop',drop})) ||
    v.benchItems?.some(item=>['basic-weapon-box','equipment-box'].includes(item.kind) &&
      matches({kind:'box',source:item.slot}));
}

// A reviewed equipment transfer may combine items. It must never be
// authorized as a reversible puzzle gesture or reconstructed from JSON.
const transfers=new WeakSet();
export const consumeCurrencyTransfer=token=>transfers.delete(token);

// The Chinese standard protagonist screen has two buff cards around an
// empty square. This is a preview only. Confirm is a separate decision.
export function currencyRoleSeat(image,role){
  return roleLayout(image,role,false);
}

function roleLayout(image,role,unselected){
  if(image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4 ||
      role?.compatibleVerified!==true || role?.cardVerified!==true ||
      Object.keys(role).some(k=>!['side','row','slot','name','card','compatibleVerified','cardVerified'].includes(k)) ||
      !['left','right'].includes(role.side) || !['front','back'].includes(role.row) ||
      !Number.isInteger(role.slot) || role.slot<1 || role.slot>(role.row==='front'?4:6) ||
      ![role.name,role.card].every(x=>typeof x==='string' && x.trim().length>0 && x.length<=40))return;
  const {data}=image;
  const test=(x,y,fn)=>{const i=4*(1280*y+x);return fn(data[i],data[i+1],data[i+2]);};
  const ring=(x,y,w,h,fn)=>{
    let n=0,total=0;
    for(let i=x;i<x+w;i+=2)for(let j=y;j<y+h;j+=2){
      total++;
      if(test(i,j,fn))n++;
    }
    return n/total;
  };
  const dark=(r,g,b)=>Math.max(r,g,b)<80;
  const light=(r,g,b)=>Math.min(r,g,b)>156;
  const rim=(r,g,b)=>Math.min(r,g)>91 && b>165;
  const red=(r,g,b)=>r>135 && r-g>53 && r-b>42;
  const front=role.row==='front';
  const extra=!front && hasPeppyRoleSeat(image);
  // An incoming blue ribbon can hide the seventh portrait. It must not
  // turn a seven-seat row into a six-seat drag.
  if(!front && !extra && ring(839,482,22,48,(_r,g,b)=>b>155 && g>118)>.45)return;
  const x=extra?441+66*(role.slot-1):(front?537:475)+69*(role.slot-1),y=front?410:504;
  // Both refresh buttons are level before picking a card. A drag
  // requires a distinct highlight on the requested side.
  const active=role.side==='left'?192:912,other=role.side==='left'?912:192;
  if(unselected && [active,other].some(u=>ring(u,499,158,16,light)<.57 ||
      ring(u+11,540,149,9,light)>.10))return;
  if((!unselected && ring(active,499,158,16,light)>.48) || ring(other,499,158,16,light)<.57 ||
      ring(615,271,51,44,dark)<.93 || ring(601,256,78,4,rim)<.38 ||
      ring(610,332,60,4,rim)<.30 || ring(501,587,260,20,red)<.55 ||
      ring(179,178,199,110,red)<.09 ||
      (role.side==='right'?ring(902,178,199,110,red):ring(792,175,180,110,red))<.09 ||
      ring(active+11,521,149,18,light)<.35 || ring(other+20,508,133,20,light)<.3 ||
      ring(x-18,y-20,36,40,light)<.035 || ring(x-19,y-22,38,44,dark)>.75)return;
  return [x,y];
}

// Highlighting grows the chosen card by 10% around its centre. A loose
// match of the animated background cannot establish card identity. Check
// the emblem, title and compatible portraits separately, and match the
// reviewed recipient in place. None of these cues can confirm the choice.
function sameRoleSelection(a,b,side,[px,py],enlarged,startedHighlighted=false){
  const x=side==='left'?279:1001;
  const index=(u,v,zoom)=>4*(zoom?Math.round(320+(v-320)*1.1)*1280+Math.round(x+(u-x)*1.1):v*1280+u);
  const patch=(left,top,w,h,card,limit,ratio,blank=false)=>{
    let delta=0,changed=0,lo=255,hi=0,second=0;
    for(let v=top;v<top+h;v++)for(let u=left;u<left+w;u++){
      const p=index(u,v,card && startedHighlighted),q=index(u,v,card && enlarged);
      const lum=(a.data[p]+a.data[p+1]+a.data[p+2])/3;
      lo=Math.min(lo,lum);
      hi=Math.max(hi,lum);
      if(blank)second=Math.max(second,(b.data[q]+b.data[q+1]+b.data[q+2])/3);
      const d=(Math.abs(a.data[p]-b.data[q])+Math.abs(a.data[p+1]-b.data[q+1])+
        Math.abs(a.data[p+2]-b.data[q+2]))/3;
      delta+=d;
      if(d>=55)changed++;
    }
    return (blank?hi<67 && second<67:hi-lo>=72) && delta<=limit*w*h && changed<=ratio*w*h;
  };
  return patch(px-19,py-22,38,44,false,10,.04) &&
    patch(x-50,182,100,79,true,20,.06) && patch(x-80,281,160,38,true,20,.07) &&
    (patch(x-95,445,190,38,true,23,.09) ||
      // Cards governed by an equipment condition can omit the entire
      // compatibility list. Require both strips empty and match the
      // description as well. The caller must still verify eligibility.
      patch(x-95,445,190,38,true,7,.01,true) && patch(x-93,333,186,69,true,15,.055));
}

// Immediately after choosing a card, a cyan ribbon from the centre
// can cover its compatibility list. This cue may discard a read only.
function roleRibbon(image,side){
  const {data}=image;
  let blue=true,lavender=true;
  for(const x of [420,456,490,520]){
    const u=side==='left'?x:1280-x;
    let cyan=0,pale=0;
    for(let v=179;v<233;v+=2){
      const i=4*(1280*v+u);
      if(v>=201 && v<219 && data[i+1]>221 && data[i+2]>232 && data[i+1]-data[i]>31)cyan++;
      const low=Math.min(data[i],data[i+1]);
      if(low>135 && data[i+2]>225 && data[i+2]-low>16)pale++;
    }
    if(cyan<6)blue=false;
    if(pale<20)lavender=false;
  }
  return blue || lavender;
}

function createRolePreview(meta,reference,req,matchesPreview,now){
  const c=req.currency,{selectCard,...spec}=c.rolePreview,r=Object.freeze(spec);
  let selecting=selectCard===true;
  const a=roleLayout(reference,r,selecting);
  if(!a || selectCard!==undefined && !selecting || !sameRoleSelection(reference,reference,r.side,a,!selecting,!selecting) ||
      meta.replay!==false || meta.width*9!==meta.height*16 ||
      !validCurrencyResultScope(c) || c.version!=='4.8' || c.runMode!=='standard' ||
      c.goal.kind!=='rank' || c.startBattle || c.collect || c.finalNode || c.buy || c.sell ||
      c.deploy || c.loadout || c.order || c.refresh || c.xpBuys || c.maxXp || c.afterBattle ||
      c.before!==undefined || c.search || c.equip || c.hide || c.lock || c.levelTo || c.box ||
      req.fromCurrency)throw Error('invalid-role-preview');
  const to=([x,y])=>[Math.round(x*meta.width/1280),Math.round(y*meta.height/720)];
  const pick=Object.freeze([r.side==='left'?279:1001,282]);
  const path=[to(a),to([640,294])],left=Math.min(...path.map(p=>p[0]))-10;
  const region=[left,path[1][1]-10,Math.abs(path[0][0]-path[1][0])+21,path[0][1]-path[1][1]+21];
  let last=meta.capturedAt,scans=0,used=false,settling=0,highlightUntil=0;
  const slow=Error('stale-role-preview');
  async function verify(info,bytes){
    const at=now();
    if(scans>=2 || identity.some(k=>info[k]!==meta[k]) || info.jpegWidth!==1280 ||
       info.jpegHeight!==720 || !Number.isSafeInteger(info.capturedAt) || info.capturedAt<=last ||
       !Number.isSafeInteger(meta.capturedAt) || info.capturedAt>at ||
       at-meta.capturedAt>150000)throw Error('stale-role-preview');
    last=info.capturedAt;
    if(at-info.capturedAt>1600)throw slow;
    const image=await decodeReviewViewport(bytes);
    const samePage=matchesPreview(reference,image,false);
    // The first frame after a single click can still be the original card.
    // Discard only that exact, unhighlighted layout. Never count it as one
    // of the two required highlighted frames or issue a new click ticket.
    if(samePage && selectCard && !selecting && !scans && settling<3 && at<=highlightUntil && roleLayout(image,r,true) &&
        sameRoleSelection(reference,image,r.side,a,false)){
      if(now()-info.capturedAt>1600)throw slow;
      settling++;
      return {readOnly:true,awaitingRoleHighlight:true};
    }
    const seat=roleLayout(image,r,selecting);
    // The first sweep can cover the refresh button before the card
    // reaches its full height. It cannot establish the new seat or
    // authorize a gesture. Read the settled page twice from scratch.
    if(!seat && selectCard && !selecting && !scans && settling<5 && at<=highlightUntil &&
        roleRibbon(image,r.side) && !roleRibbon(image,r.side==='left'?'right':'left')){
      if(now()-info.capturedAt>1600)throw slow;
      settling++;
      return {readOnly:true,awaitingRoleHighlight:true};
    }
    if(!seat || seat[0]!==a[0] || seat[1]!==a[1])throw Error('changed-role-preview');
    // The growing frame and the violet trail can together exceed the
    // full-screen difference limit. Discard this sample only. Both reads
    // used for the drag must still pass ALL of the original comparisons.
    if(!samePage || !sameRoleSelection(reference,image,r.side,a,!selecting,!selectCard)){
      if(!selectCard || selecting || scans || settling>=5 || at>highlightUntil ||
          !roleRibbon(image,r.side))throw Error('changed-role-preview');
      if(now()-info.capturedAt>1600)throw slow;
      settling++;
      return {readOnly:true,awaitingRoleHighlight:true};
    }
    if(now()-info.capturedAt>1600)throw slow;
    const proof={auth:'ready',blocker:'none',screenVerified:true,sessionId:req.sessionId,cycleId:req.cycleId};
    if(++scans===1)return {...proof,readOnly:true};
    if(selecting)return {...proof,roleCard:pick};
    return {...proof,taskDrag:{path,region,costFree:true,reversible:true}};
  }
  verify.run=async({tab})=>{
    if(used)throw Error('currency-review-used');
    used=true;
    const expired=[],until=now()+11000;
    // Discard only a known slow read or a worker capture timeout. A
    // changed card, an unknown binding or an attempted drag never retries.
    const read=async captureOnly=>{
      for(;;){
        const at=now();
        try {
          return await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly});
        } catch(e) {
          const end=now();
          if((e!==slow && !(e.message==='frame-changed' && end-at>=2500)) ||
              expired.length>=2 || end>=until)throw e;
          const state=await tab.getAXState({emit:false});
          if(state?.status!=='active' || now()>=until)throw e;
          expired.push({at,elapsedMs:end-at});
        }
      }
    };
    const actions=[],inputs=[];
    if(selecting){
      await read(true);
      const frame=await read(false);
      if(scans!==2 || frame.state.evidence?.roleCard!==pick)throw Error('unverified-role-card');
      const sentAt=now();
      await tab.click(to(pick));
      const returnedAt=now();
      await tab.getAXState({emit:false});
      inputs.push({sentAt,returnedAt,at:pick});
      actions.push({kind:'role-card',inputMs:returnedAt-sentAt});
      // End the click phase permanently. An unconfirmed highlight must
      // never cause a second click, a guessed drag or a Confirm action.
      selecting=false;
      scans=0;
      highlightUntil=returnedAt+1650;
      last=Math.max(last,returnedAt);
      await delay(180);
    }
    let frame;
    try{
      let first=await read(true);
      while(first.state.evidence?.awaitingRoleHighlight===true)first=await read(true);
      frame=await read(false);
    }catch(error){
      if(!actions.length || error.message!=='changed-role-preview')throw error;
      return {mode:'agent',reason:'已点选卡面，未核实高亮或角色。先看新图，不重复点选。',handoff:{kind:'review'},
        actions,stats:{frames:3+scans+settling,confirmed:0,discarded:expired.length,settling},
        inputTrace:{readOnly:true,width:1280,height:720,inputs}};
    }
    if(scans!==2 || frame.state.evidence?.taskDrag?.path!==path)throw Error('unverified-role-preview');
    const sentAt=now();
    await tab.drag(path);
    const returnedAt=now();
    await tab.getAXState({emit:false});
    return {mode:'agent',reason:'核实主角框、适配角色和确认按钮。',handoff:{kind:'decision'},
      actions:[...actions,{kind:'role-preview',inputMs:returnedAt-sentAt}],
      stats:{frames:(selectCard?4:2)+settling,confirmed:actions.length,discarded:expired.length,settling},
      inputTrace:{readOnly:true,width:1280,height:720,inputs:[...inputs,{sentAt,returnedAt,at:a,to:[640,294]}]}};
  };
  return verify;
}

// Bind the precise path to another capture immediately before the drag. The
// native worker accepts only that path, once, on the ticket for that capture.
function motion(a,b,meta,current,wear) {
  if(!board(current) || current.shopOpen || current.placement?.warnings?.length || current.quickEquip)
    throw Error('currency-drag-requires-clear-board');
  let source;
  if(wear){
    const target=locateCurrencyAction(meta,wear,current.slots);
    if(wear.kind!=='wear' || !same(a,target.at) || !same(b,target.end) ||
        !sameLoadoutGesture(current,current,wear))throw Error('currency-transfer-changed');
  }else{
    source=Array.from({length:9},(_,i)=>i+1).find(n=>current.slots.bench[n-1]==='+' &&
      ['back','front'].some(row=>[false,true].some(retry=>same(a,
        locateCurrencyAction(meta,{kind:'deploy',source:n,row,slot:1,retry}).at))));
    if(!source || current.benchItems?.some(o=>o.slot===source)) throw Error('currency-source-changed');
  }
  // Worker.Game.Drag already interpolates and checks every point against
  // the window. Rounding 12 separate spans there used to add up to 11
  // redundant hops. The shop uses only straight, verified transfers.
  const path=[a.slice(),b.slice()];
  const x=Math.min(a[0],b[0])-10,y=Math.min(a[1],b[1])-10;
  const region=[x,y,Math.abs(a[0]-b[0])+21,Math.abs(a[1]-b[1])+21];
  return {path,region,source,current,wear};
}

export function createNativePreparation(meta,reference,request,matchesPreview,now=Date.now,resampleHub) {
  const {sessionId,cycleId,reviewId,currency}=request;
  try{
    if(currency?.investmentPick!==undefined)return createInvestmentPick(meta,reference,request,matchesPreview,now);
    if(currency?.encounterPick!==undefined)return createEncounterPick(meta,reference,request,matchesPreview,now);
    if(currency?.supplyPick!==undefined)return createSupplyPick(meta,reference,request,matchesPreview,now);
  }catch(error){
    // Only these synchronous draft errors precede preview consumption.
    // A stale frame, changed page or click error is never a draft.
    if(['invalid-investment-choice','invalid-encounter-choice','invalid-supply-choice',
        'investment-name-conflict'].includes(error?.message)){
      const why=error.message==='invalid-investment-choice'?
        'investmentPick 只适用于未选的三张投资策略卡。开局投资环境需另核对。':'核实当前选项、名称、位置和是否已高亮。';
      throw Object.assign(new Error(error.message+'。'+why),{code:'currency-plan-rejected'});
    }
    throw error;
  }
  if(currency?.resumeSaved!==undefined)return createCurrencyRejoin(meta,reference,request,matchesPreview,now,resampleHub);
  if(currency?.rolePreview)return createRolePreview(meta,reference,request,matchesPreview,now);
  const before=inspectBattleFrame(reference);
  if(meta.replay || meta.jpegWidth!==1280 || meta.jpegHeight!==720 ||
      meta.width*9!==meta.height*16 || !board(before) || !currency ||
      !validCurrencyResultScope(currency) || currency.resumeAt!==undefined ||
      currency.before!==undefined || currency.equip!==undefined) throw Error('invalid-native-currency-plan');
  const plan={...structuredClone(currency),before};
  // Only a scoped, single-use handoff from this node can avoid another
  // close/reopen. Never fill in a battle checklist or skip an explicit
  // gather. The current shop and every requested input still get verified.
  if(before.shopOpen && !plan.collect && !plan.startBattle && !plan.review &&
      request.fromCurrency && request.fromCurrency===meta.reviewId &&
      Number.isSafeInteger(meta.trayCheckedAt) && meta.trayCheckedAt<=meta.capturedAt &&
      now()-meta.trayCheckedAt<=75000)plan.review={drops:'collected'};
  // The compiler has no tab, handle or input path. Mark only a synchronous
  // rejection here. Errors in the running planner can follow real inputs.
  try {
    resolveShopReceipt(meta,request,plan,now());
    if(plan.startBattle && !before.shopOpen && !plan.collect &&
        (!plan.review?.shop || typeof plan.review.shop!=='object'))
      throw TypeError('闭店开战需要同余额的完整 review.shop。收到 shopReceipt 后可填 review.shop="receipt"，否则先用 collect:true 重新开店。');
    prepareCurrencyTurn(plan);
  }
  catch(error){
    if(error instanceof TypeError && !error.code)error.code='currency-plan-rejected';
    throw error;
  }
  const proof={sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true};
  const reviewChannel={};
  const frameTiming=createCurrencyFrameTiming();
  let running=false,closed=false,first=true,entered=false,gathering=false,last=meta.capturedAt,started,latest,gesture;
  let enteredAt,settleAt,returnUntil=0,watchUntil,combatAt,blackoutUntil=0;
  const shelfWait=createShelfWait(now);
  const payoutWait=createPayoutWait();
  async function verify(info,bytes) {
    const age=now()-meta.capturedAt;
    if(closed || !Number.isSafeInteger(age) || age<0 || first && age>150000 ||
        !first && now()>watchUntil || !Number.isSafeInteger(info.capturedAt) ||
        info.capturedAt<=last || identity.some(k=>info[k]!==meta[k]) ||
        info.jpegWidth!==1280 || info.jpegHeight!==720) {
      closed=true;
      throw Error('stale-or-different-native-review');
    }
    last=info.capturedAt;
    const t0=performance.now();
    const image=await decodeReviewViewport(bytes);
    const t1=performance.now();
    const v=entered && !gathering ? inspectBattleFrame(image) : inspectCurrencyReview(reviewChannel,image);
    const t2=performance.now();
    const collected=gathering || plan.collect;
    const phase=gesture?'drag':collected?'collect':returnUntil?'settlement':entered?'battle':'preparation';
    const wasFirst=first;
    if(first) {
      if(!board(v) || !matchesPreview(reference,image,false)) {
        closed=true;
        throw Error('native-review-screen-changed');
      }
      first=false;
      started=now();
      watchUntil=started+405_000;
    }
    frameTiming.add(phase,info,t1-t0,t2-t1,wasFirst?performance.now()-t2:0);
    if(v && v.kind!=='unknown')shelfWait.readable();
    latest=v;
    if(v && v.phase!=='victory')settleAt=undefined;
    blackoutUntil=entered && !gathering && !returnUntil && !v ?
      (settleAt===undefined ? currencyBlackoutDeadline(image,enteredAt,now()) ||
        currencyStageBannerDeadline(image,enteredAt,now()) :
        currencyRatingDeadline(image,settleAt,now())) : 0;
    if (gesture) {
      const {source,current,path,region,wear}=gesture;
      gesture=undefined;
      if(entered || !board(v) || v.shopOpen || serial(current)!==serial(v) ||
          v.placement?.warnings?.length || !(wear ? sameLoadoutGesture(current,v,wear) :
            sameBenchPortrait(current.slots,v.slots,source))){
        closed=true;
        throw Error('currency-drag-board-changed');
      }
      if(wear){
        path.forEach(Object.freeze);
        const currencyTransfer=Object.freeze({path:Object.freeze(path),region:Object.freeze(region)});
        transfers.add(currencyTransfer);
        return {...proof,currencyTransfer};
      }
      return {...proof,taskDrag:{costFree:true,reversible:true,path,region}};
    }
    if(entered && !gathering && returnUntil && !plan.finalNode &&
        payoutWait.read(v,image,returnUntil,now()))return {...blocked,transition:true};
    // The Chinese shop, loot and battle transitions can retain the
    // preparation header while the actionable controls are absent.
    // No input ticket on a partial frame or on a lingering entry frame.
    if(v?.kind==='preparation' && v.family==='currency' && !v.pendingChoice &&
       !v.placement?.warnings?.length &&
       ((!entered || gathering) && (v.guideAvailable || v.entering && v.readOnly) && v.shopOpen===undefined &&
          (!v.alternate || v.alternate==='protagonist' && !first) ||
        entered && !gathering && !v.alternate && (awaitingCurrencyEntry(v,enteredAt,now()) ||
          awaitingCurrencyPayout(v,returnUntil,now()))))
      return {...blocked,transition:true,preparing:true};
    if(entered && v && v.kind!=='preparation' && v.kind!=='unknown') enteredAt=undefined;
    if((!entered || gathering) && isCurrencyDecision(v))
      return {...proof,readOnly:true};
    if(!entered && (board(v) || v?.family==='currency' &&
        ['currencyBox','currencyUnit','currencyGear'].includes(v.kind))) return proof;
    if(gathering) {
      if(board(v))return proof;
      if(v?.kind==='currencyBox')return {...proof,readOnly:true};
    } else if(entered) {
      if(!returnUntil)watchUntil=extendCombatWatch(watchUntil,v,info,now(),started+705_000);
      if(!returnUntil && (v?.kind==='currencyBattle' || v?.kind==='battle' && v.autoBattle) &&
          now()-info.capturedAt<=2500)combatAt=info.capturedAt;
      else if(v && v.kind!=='unknown')combatAt=undefined;
      if(v?.kind==='currencyBattle' && v.readOnly)return {...proof,readOnly:true};
      if(v?.kind==='currencyBattle' || v?.kind==='battle' && v.autoBattle ||
          !returnUntil && canContinueCurrencyLoss(plan,v) ||
          v?.family==='currency' && ['currencyResult','battleResult'].includes(v.kind)) return proof;
      if(board(v) || ['currencyHub','currencyNotice','choice'].includes(v?.kind) ||
          returnUntil>0 && !plan.finalNode && isCurrencyIntermission(v))return {...proof,readOnly:true};
      // A result can go directly to the next investment. Recognizing its
      // layout suffices for handoff even when card names are new. Never
      // issue a ticket for a strategic choice.
      if(!v && returnUntil>0) {
        const {inspectStrategyFrame}=await import('../automation/strategy-vision.mjs');
        if(inspectStrategyFrame(image)?.choiceKind==='investment')return {...proof,readOnly:true};
      }
      if (!v && readBattleControls(image)) return proof;
    }
    if(!v || v.kind==='unknown') {
      if(!entered && !gathering)shelfWait.blocked(image);
      return {...blocked,transition:true};
    }
    closed=true;
    return blocked;
  }

  verify.run=async ({game,tab,capture,onReceipt,progress,onBoard})=>{
    if(running || !first || closed)throw Error('currency-review-used');
    running=true;
    const expired=[];
    let lastBoard,shopReceipt,trayBeforeShow;
    const phase=()=>gathering || plan.collect?'collect':returnUntil?'settlement':entered?'battle':'preparation';
    const observe=async ()=>{
      progress?.mark(phase());
      const combat=entered && !gathering;
      const start=now(),window=combatReadWindow(combatAt,start);
      const inCombat=combat && !returnUntil && window>14000;
      const ack=returnUntil?returnUntil-5500:enteredAt;
      const until=()=>combat?Math.max(blackoutUntil,payoutWait.until(),transitionReadDeadline(start,window,ack,expired)):
        shelfWait.until(start+2250);
      let frame;
      do {
        frame=await captureCurrencyEntry({capture,tab,now,until:combat?until():first?start+11000:start+5500,expired,watch:combat,
          inCombat,entry:()=>!closed && !gesture && (first || combat || board(latest))});
        if(!frame.observation?.transition)break;
        await delay(combat&&!frame.observation.preparing?340:110);
      }while(now()<until());
      if(onBoard)lastBoard=board(latest) ? frame : undefined;
      return frame;
    };
    try {
      return await runSessionExtension(game,async ({readerOptions,noteInput})=>{
        // Times and 720p positions of acknowledged inputs for local playback.
        // The trace is output only. It never contains tickets or enables replay.
        const inputs=[];
        const project=([x,y])=>[Math.round(x*1280/meta.width),Math.round(y*720/meta.height)];
        let wear;
        const guarded={
          observeCurrencyReceipt:observe,
          getAXState:options=>tab.getAXState(options),
          async click(point){
            if((gathering || plan.collect) && !gatheringTarget(meta,latest,point))throw Error('invalid-gather-target');
            const battle=same(point,locateCurrencyAction(meta,{kind:'battle'}).at);
            if(battle && (!plan.startBattle || entered || !board(latest) || latest.shopOpen ||
                latest.alternate || !latest.level || latest.slots.deployed!==latest.level.capacity))
              throw Error('currency-battle-not-verified');
            const sentAt=now();
            try {
              if(onBoard && !entered && latest?.shopOpen && same(point,locateCurrencyAction(meta,{kind:'hide'}).at))
                shopReceipt={at:last,shop:structuredClone(latest.shop)};
              if(onBoard && !entered && board(latest) && latest.shopOpen===false &&
                  same(point,locateCurrencyAction(meta,{kind:'show'}).at))
                trayBeforeShow=clearSearchTray(latest) ? last : undefined;
              await tab.click(point);
              inputs.push({sentAt,returnedAt:now(),at:project(point)});
              if(battle){entered=true;enteredAt=now();}
              else if(entered && !gathering && plan.finalNode && standardRankRun(plan) &&
                  latest?.kind==='currencyResult' && latest.family==='currency' &&
                  latest.phase==='victory' && latest.language!=='en' && !latest.readOnly && !latest.assist)
                settleAt=now();
              // The payout overlay masks the level and shop for longer than
              // the entry fade. Poll without issuing any input and return on
              // the first complete board, even if it arrives immediately.
              else if(entered && !gathering && (latest?.kind==='battleResult' ||
                  canContinueCurrencyLoss(plan,latest)))returnUntil=now()+5500;
              if(entered && !gathering && !battle)progress?.mark('settlement','click');
            } finally{noteInput();}
          },
          async drag(a,b) {
            if(entered || gesture)throw Error('invalid-currency-gesture');
            if(wear && !plan.loadout || !wear && plan.loadout &&
                !(plan.deploy?.length || plan.before.shopOpen && plan.order))
              throw Error('unexpected-loadout-motion');
            const pending=gesture=motion(a,b,meta,latest,wear);
            wear=undefined;
            // Only the pre-drag capture can be renewed. The gesture is
            // consumed by verify; no hook wraps the actual mouse input.
            const {state}=await captureCurrencyEntry({
              capture:options=>tab.getAXStateAndScreenshot(options),
              entry:()=>!closed && !entered && gesture===pending && board(latest),
              now,tab,expired,until:now()+4600,
            });
            const authorization=pending.wear ? state.evidence?.currencyTransfer : state.evidence?.taskDrag;
            if(gesture || authorization?.path!==pending.path)throw Error('unverified-currency-drag');
            const sentAt=now();
            try {
              await tab.drag(pending.path);
              inputs.push({sentAt,returnedAt:now(),at:project(a),to:project(b)});
            } finally{noteInput();}
          }
        };
        const result=await runCurrencyPreparation(guarded,readerOptions({
          sessionId,cycleId,plan,observe,planId:reviewId,onReceipt,now,readRun:game.currencyRun,
          reviewChannel,watchLongBattle:true,
          onWear:step=>{wear=step;},
          noteCurrencyInput(kind) {
            shelfWait.input(kind);
            progress?.mark(phase(),kind);
          },
          delayedShelf:()=>shelfWait.delayed(),
          delayedLanding:()=>shelfWait.delayedLanding(),
          delayedRefund:()=>shelfWait.delayedRefund(),
          beginGather(before){
            if(!entered || gathering || plan.finalNode || plan.afterBattle!=='collect' ||
                !board(latest) || before.shopOpen!==latest.shopOpen || serial(before)!==serial(latest))
              throw Error('unverified-battle-destination');
            gathering=true;
          }
        }));
        if(result.mode!=='stop' && result.mode!=='user')result.frameTiming=frameTiming.report();
        if(onBoard && lastBoard && inputs.length && !closed){
          const preview=await onBoard(meta,{...lastBoard,trayBeforeShow},result,inputs.at(-1).returnedAt,shopReceipt);
          if(preview){
            result.nextReview=preview;
            if(preview.shopReceipt)result.report={...result.report,shopReceipt:preview.shopReceipt};
            const benchStars=reviewedBenchStars(result.view);
            if(benchStars)result.report={...result.report,benchStars};
            if(plan.version==='4.8' && plan.runMode==='standard'){
              const boardNotes=currencyBoardNotes(result.view,plan);
              if(boardNotes)result.report={...result.report,boardNotes};
            }
          }
        }
        if(!inputs.length || result.mode==='stop' || result.mode==='user')return result;
        return {...result,inputTrace:{readOnly:true,width:1280,height:720,inputs,
          ...(expired.length?{expiredCaptures:expired}:{})}};
      });
    }finally{closed=true;gesture=undefined;}
  };
  return verify;
}
