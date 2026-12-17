// A single, reviewed course in a free flight objective. By default, all
// interactions are handed back. Only an explicitly reviewed pickup can end it.
import { setTimeout as sleep } from 'node:timers/promises';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { hasInteractionKey } from '../automation/interaction-vision.mjs';
import { makeUniverseCanvas } from '../automation/universe-room-vision.mjs';
import { flightHudMatches, flightSceneMatches, flightObjectiveMatches, flightPickupMatches } from './flight-hud.mjs';

const vertical = key => key === 'up' || key === 'down';
const bound = ['parent','session','pid','epoch','width','height','jpegWidth','jpegHeight'];
const deny = Object.freeze({readOnly:true});

function course(plan) {
  if (!Array.isArray(plan) || !plan.length || plan.length > 10) throw Error('invalid-flight-plan');
  const keys = [];
  for (const move of plan) {
    if (!Array.isArray(move) || move.length !== 2) throw Error('invalid-flight-step');
    const [key, count] = move;
    if (!(vertical(key) || ['W','A','S','D'].includes(key)) ||
        !Number.isInteger(count) || count < 1 || count > 18 || keys.length + count > 80)
      throw Error('invalid-flight-step');
    for (let i=0;i<count;i++) keys.push(key);
  }
  return keys;
}

function copy(image) {
  if (!image || image.width!==1280 || image.height!==720 ||
      !ArrayBuffer.isView(image.data) || image.data.BYTES_PER_ELEMENT!==1 ||
      image.data.length!==1280*720*4) throw Error('invalid-flight-image');
  return {width:1280,height:720,data:Uint8Array.from(image.data)};
}

export function createFlightSteps({
  sessionId, cycleId, verify, reference, plan, pickup, metadata, leavePrompt=false,
  costFree, reversible, objectiveVerified, now=Date.now, wait=sleep, onReceipt,
}={}) {
  if (!([sessionId,cycleId].every(v=>typeof v==='string' && v.trim())) ||
      typeof verify!=='function' || (onReceipt!==undefined && typeof onReceipt!=='function') ||
      costFree!==true || reversible!==true || objectiveVerified!==true ||
      metadata?.replay!==false || metadata.jpegWidth!==1280 || metadata.jpegHeight!==720 ||
      ![metadata.parent,metadata.session,metadata.pid,metadata.width,metadata.height].every(v=>Number.isSafeInteger(v)&&v>0) ||
      metadata.parent===metadata.session || !metadata.epoch || !Number.isSafeInteger(metadata.capturedAt))
    throw Error('unverified-flight');
  const keys=course(plan);
  const initial={...metadata}, start=copy(reference), sample=pickup && copy(pickup.image);
  let leaving=hasInteractionKey(makeUniverseCanvas(start),.74);
  if (!flightHudMatches(start,start) || !flightSceneMatches(start,start) ||
      !flightObjectiveMatches(start,start) || leaving!==leavePrompt ||
      (leaving && (sample || !flightPickupMatches(start,start) || keys.length>5 ||
        keys.some(key=>vertical(key)||key!==keys[0]))))
    throw Error('invalid-flight-screen');
  if (pickup!==undefined && (!sample || pickup.purpose!=='pickup' || pickup.costFree!==true ||
      pickup.objectiveVerified!==true || !flightPickupMatches(sample,sample) ||
      !flightObjectiveMatches(start,sample) || !flightSceneMatches(start,sample) ||
      !hasInteractionKey(makeUniverseCanvas(sample),.86))) throw Error('invalid-flight-pickup');
  let used=false, active=false, hard=false, reason, verifiedAt, next;
  let steps=0, observations=0, pickups=0, streak=0, hot=0, unstable=0, tail=0;
  let last=initial.capturedAt, ended=last;
  const halt=(s,stop=false)=>{reason=s;hard=stop;return deny};
  const evidence={auth:'ready',sessionId,cycleId,screenVerified:true,blocker:'none'};
  const fresh=t=>Number.isSafeInteger(t) && now()>=t && now()-t<=500;
  const expired=()=>now()<initial.capturedAt || now()-initial.capturedAt>180000;

  async function check(info,jpeg) {
    if (!active || reason) return deny;
    verifiedAt=next=undefined;
    if (info?.replay!==false || bound.some(k=>info[k]!==initial[k]) || expired())
      return halt('flight-binding-changed',true);
    const im=await decodeTrainingJpeg(jpeg);
    const e=await verify(info,jpeg,im,steps);
    if (['expired','remoteLogin','captcha'].includes(e?.auth)) {
      halt(e.auth,true);
      return {...deny,auth:e.auth};
    }
    if (!active || e?.auth!=='ready' || e.blocker!=='none' || e.screenVerified!==true ||
        e.readOnly || e.sessionId!==sessionId || e.cycleId!==cycleId)
      return halt('unverified-flight',true);
    if (!flightSceneMatches(im,start)) return halt('scene-changed');
    const t=info.capturedAt, visible=hasInteractionKey(makeUniverseCanvas(im),.74);
    if (!visible) leaving=false;
    const contact=visible && !(leaving && flightPickupMatches(im,start));
    if (contact && !sample) return halt('contact');
    if (!contact && hot) return halt('prompt-lost');
    if (!fresh(t) || t<=Math.max(ended,last) || !flightHudMatches(im,start) ||
        !flightObjectiveMatches(im,start)) {
      streak=0;
      if (contact || ++unstable>=4) return halt('unverified-hud');
      return deny;
    }
    last=t;
    unstable=0;
    if (contact) {
      if (!flightPickupMatches(im,sample)) return halt('contact');
      if (++hot<2) return deny;
      next='F';
      verifiedAt=t;
      return evidence;
    }
    if (steps===keys.length) {
      if (++tail>=3) return halt('course-end');
      return deny;
    }
    if (++streak<2) return deny;
    verifiedAt=t;
    next=keys[steps];
    return vertical(next)
      ? {...evidence,taskFlight:{direction:next,flightHud:true,bothControls:true,
          costFree:true,reversible:true,objectiveVerified:true}}
      : {...evidence,taskStep:{key:next,costFree:true,reversible:true}};
  }

  async function run(tab,{signal}={}) {
    if (used) throw Error('flight-course-consumed');
    active=used=true;
    const began=now();
    const interrupted=()=>{
      if (signal?.aborted) return halt('cancelled',true);
      if (expired() || now()-began>=90000 || observations>240) return halt('flight-timeout');
    };
    try {
      while (!reason) {
        if (interrupted()) break;
        next=verifiedAt=undefined;
        const {state}=await tab.getAXStateAndScreenshot({preferredWidth:1280});
        observations++;
        if (reason || interrupted()) break;
        if (next===undefined) {
          if (hot===0) await wait(105);
          continue;
        }
        if (state?.capturedAt!==verifiedAt || !fresh(verifiedAt)) {
          halt('expired-flight-frame');
          break;
        }
        const key=next;
        try {
          if (key==='F') await tab.pressKey(null,'F');
          else if (vertical(key)) await tab.changeAltitude();
          else await tab.step(key);
        } catch {
          halt('input-uncertain',true);
          break;
        }
        ended=now();
        if (key==='F') pickups++;
        else steps++;
        if (onReceipt) {
          try { await onReceipt({key,steps,afterInputAt:ended}); }
          catch { halt('receipt-failed',true);break; }
        }
        if (key==='F') {halt('verify-pickup');break;}
        if (steps===keys.length && !sample) {halt('course-end');break;}
        if (key!==keys[steps]) streak=0;
        if (vertical(key)) await wait(295);
        else if (sample && steps>=keys.length-8) await wait(205);
      }
      return {mode:hard?'stop':'agent',reason,stats:{steps,pickups,observations,elapsedMs:now()-began}};
    } finally { active=false; }
  }
  return {verify:check,run};
}
