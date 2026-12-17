// A single reviewed free conversation, separate from the navigation owner.
// A prompt never selects an NPC. The host checks that name and quest first.
import {setTimeout as sleep} from 'node:timers/promises';
import {decodeTrainingJpeg} from '../automation/decode-jpeg.mjs';
import {createDialogueProbe} from './story-watch.mjs';
import {createTaskSteps,storyConfirmVisible,storySkipVisible} from './task-steps.mjs';
import {edgeMatch} from './route-hud.mjs';
import {matchesPreview,matchesDetails} from './review.mjs';

const denied=Object.freeze({readOnly:true,screenVerified:false});
const stops=new Set(['expired','remoteLogin','captcha']);
const binding=['session','parent','pid','epoch','width','height','jpegWidth','jpegHeight'];
const valid=im=>im?.width===1280 && im.height===720 && ArrayBuffer.isView(im.data) &&
  im.data.BYTES_PER_ELEMENT===1 && im.data.length===1280*720*4;
function copy(image){
  if(!valid(image))throw Error('invalid-story-reference');
  return {width:1280,height:720,data:Uint8Array.from(image.data)};
}
function lineCue({data:a}){
  let gold=0,border=0,caption=0;
  for(let y=666;y<682;y++)for(let x=628;x<652;x++){
    const i=4*(1280*y+x);
    if(a[i]>186 && a[i+1]>153 && a[i+2]<a[i]-16){
      gold++;
      if(x<632||x>=648)border++;
    }
  }
  if(gold<11||gold>=85||border>=6)return false;
  for(let y=572;y<610;y++)for(let x=159;x<=1115;x+=2){
    const i=4*(1280*y+x);
    if(Math.min(a[i],a[i+1],a[i+2])>187)caption++;
  }
  return caption>40;
}
const linesMatch=(a,b)=>edgeMatch(a,b,159,570,957,72);
export function createStoryProbe(references) {
  const skip=copy(references?.skip), confirm=copy(references?.confirm);
  const probe=createDialogueProbe({...references,choiceFirst:true});
  if(!storyConfirmVisible(confirm,confirm) || !storySkipVisible(skip,skip))
    throw Error('invalid-story-controls');
  return image=>{
    if(!valid(image))return 'unavailable';
    if(storyConfirmVisible(image,confirm) &&
        matchesDetails(confirm,image,[{left:531,top:330,width:218,height:38}]))return 'confirm';
    const phase=probe(image);
    if(phase==='choice-candidate')return 'choice';
    if(phase==='skip-candidate')return storySkipVisible(image,skip)?'skip':'wait';
    if(phase==='dialogue')return lineCue(image)?'line':'wait';
    return phase;
  };
}

// The supplied host must bind a live session, account, cycle, task and
// viewport. Old reference frames alone cannot create an input ticket.
export function createStoryFlow({sessionId,cycleId,kind,entry,reviewed,references,verify,
  costFree,allowSkip,allowAdvance,now=Date.now,wait=sleep,onReceipt,timeoutMs=65000}={}){
  if(![sessionId,cycleId].every(x=>typeof x==='string'&&x.trim())||
    !['activity','adventure','companion'].includes(kind)||!['contact','dialogue'].includes(entry)||
    costFree!==true||typeof verify!=='function'||typeof allowSkip!=='boolean'||typeof allowAdvance!=='boolean'||
    !Number.isInteger(timeoutMs)||timeoutMs<2000||timeoutMs>80000)throw Error('invalid-story-plan');
  const initial=copy(reviewed);
  const probe=createStoryProbe(references);
  const first=entry==='dialogue'?probe(initial):'contact';
  if(!['line','skip','wait','contact','choice'].includes(first))throw Error('unverified-dialogue-start');
  const created=now();
  let used=false,active=false,origin,reason,hard=false,started,ended=-1,last=-1,seen,checked,
    pending,previousLine,previous,streak=0,unknownAt,contactDone=entry!=='contact',opened=entry==='dialogue',
    sentSkip=false,sentConfirm=false,signal;
  const stats={observations:0,inputs:0,contacts:0,lines:0,skips:0,confirmations:0};
  const stop=(why,urgent=false)=>{reason=why;hard=urgent;return denied;};
  const timeLimit=()=>{
    if(signal?.aborted)return 'cancelled';
    if(now()<created || now()-created>90000 || now()-started>=timeoutMs)return 'story-timeout';
    if(now()-Math.max(ended,started)>7500)return 'story-idle';
  };
  const authorize=async (state,bytes,image)=>{
    if(!active||reason)return denied;
    if(state?.replay!==false||state.jpegWidth!==1280||state.jpegHeight!==720||
       (origin&&binding.some(k=>state[k]!==origin[k])))return stop('story-window-changed',true);
    origin??={...state};
    const e=await verify(state,bytes,image);
    if(stops.has(e?.auth)){stop(e.auth,true);return {...denied,auth:e.auth};}
    if(e?.auth!=='ready'||e.screenVerified!==true||e.readOnly||e.blocker!=='none'||
       e.sessionId!==sessionId||e.cycleId!==cycleId)return stop('unverified-story',true);
    return {sessionId,cycleId,auth:'ready',screenVerified:true,blocker:'none'};
  };
  const contact=contactDone?undefined:createTaskSteps({sessionId,cycleId,verify:authorize,now,wait,
    steps:[{purpose:'dialogue',image:initial,key:'F',tone:kind==='companion'?'purple':'blue',
      costFree:true,control:[727,402,14,17],anchors:[[765,393,40,29],[808,392,185,30],
        [52,185,121,20],[51,212,151,20]]}]});
  const check=async(state,bytes)=>{
    if(!active||reason||signal?.aborted)return denied;
    if(!contactDone)return contact.verify(state,bytes);
    pending=undefined;
    const image=await decodeTrainingJpeg(bytes);
    const e=await authorize(state,bytes,image);
    if(reason)return e;
    const t=state.capturedAt;
    if(!Number.isSafeInteger(t)||t<=Math.max(last,ended)||t>now()||now()-t>500){
      streak=0;return denied;
    }
    last=t;
    const phase=probe(image);
    if(phase==='choice')return stop('story-choice');
    if(phase==='unavailable')return stop('story-unavailable');
    if(!checked && entry==='dialogue'){
      if(!matchesPreview(initial,image,false) || (first==='line' && linesMatch(image,initial)<.75))
        return stop('story-start-changed');
    }
    checked=true;
    streak=phase===seen?streak+1:1;
    seen=phase;
    if(sentConfirm){
      if(phase!=='confirm' && streak>=2)return stop('skip-dismissed');
      return denied;
    }
    if(phase==='confirm'&&!sentSkip)return stop('unsolicited-confirmation');
    if(phase==='changed'){
      unknownAt??=t;
      if(t-unknownAt>=(opened?1150:3700))return stop(opened?'story-changed':'no-dialogue');
      return denied;
    }
    unknownAt=undefined;
    opened=true;
    if(sentSkip && phase!=='confirm')return denied;
    if(phase==='wait')return denied;
    if(phase==='line'){
      if(!allowAdvance)return stop('advance-disabled');
      if(previousLine && linesMatch(image,previousLine)>.68){streak=0;return denied;}
      if(!previous||linesMatch(image,previous)<.90)streak=1;
      previous=image;
    }
    if(phase==='skip'&&!allowSkip)return stop('skip-disabled');
    if(streak<2||!['line','skip','confirm'].includes(phase))return denied;
    pending={phase,t,image};
    return phase==='line'?{...e,taskHotkey:'Space'}:e;
  };
  async function record(action){
    ++stats.inputs;
    ended=now();
    if(onReceipt)await onReceipt({action,afterInputAt:ended,index:stats.inputs});
  }
  async function run(tab,options={}){
    if(used)throw Error('story-consumed');
    active=used=true;
    signal=options.signal;
    started=now();
    const result=()=>({mode:hard?'stop':'agent',reason,stats:{...stats,elapsedMs:now()-started}});
    try{
      reason=timeLimit();
      if(!reason&&first==='choice')reason='story-choice';
      if(!reason&&!contactDone){
        const r=await contact.run(tab,{signal:AbortSignal.any([AbortSignal.timeout(Math.min(timeoutMs,4200)),
          ...(signal?[signal]:[])])});
        stats.observations+=r.stats.observations;
        if(r.stats.inputs===1){
          contactDone=true;stats.contacts++;await record('contact');
        }
        if(r.mode==='stop'||r.reason==='input-uncertain')hard=true;
        if(!contactDone||hard)reason??=r.reason;
      }
      while(!reason){
        reason=timeLimit();
        if(reason)break;
        if(stats.inputs>=36){reason='story-limit';break;}
        pending=undefined;
        const {state}=await tab.getAXStateAndScreenshot({preferredWidth:1280});
        stats.observations++;
        reason??=timeLimit();
        if(reason)break;
        const p=pending;
        if(!p || state.capturedAt!==p.t || now()<p.t || now()-p.t>500){
          if(p)streak=0;
          await wait(135);continue;
        }
        const {phase}=p;
        pending=previous=seen=undefined;
        streak=0;
        try{
          if(phase==='line'){
            await tab.pressKey(null,'Space');previousLine=p.image;stats.lines++;
          }else{
            const [x,y]=phase==='skip'?[974,40]:[783,446];
            await tab.click([Math.round(x*state.width/1280),Math.round(y*state.height/720)]);
            if(phase==='skip'){sentSkip=true;stats.skips++;}
            else{sentConfirm=true;stats.confirmations++;}
          }
        }catch{stop('input-uncertain',true);break;}
        await record(phase);
        await wait(phase==='line'?415:360);
      }
      return result();
    }finally{active=false;pending=previous=previousLine=undefined;}
  }
  return {verify:check,run};
}
