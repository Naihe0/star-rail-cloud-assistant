import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { driveLumineSegment, driveReplaySegment, validSegment } from '../native/lumine/segment.mjs';
import { driveAction, extended, timeLimit } from '../native/lumine/continuous.mjs';
import { inspectDecision, summarizeDecisions } from '../native/lumine/compare-inputs.mjs';
import { createJourney, movement, packHistory, segmentContext } from '../native/lumine/client.mjs';
import { previewFeed } from '../native/watch.mjs';
import { createHash } from 'node:crypto';
import { probeStart } from '../native/lumine/segment-replay.mjs';

const scope={sessionId:'sample',cycleId:'sample',kind:'adventure',sceneId:'courtyard',
  tone:'blue',freeRoam:true,costFree:true,reversible:true};
const intent={...scope,controller:'lumine',allowMovement:true,turnVerified:true,inputMode:'continuous'};
const frame={...scope,verified:true,covered:false,prompt:false,x:.5,y:.4,score:.95,width:1280,height:720};
const jpeg = i => Buffer.from([255,216,i,255,217]);
const drive = (dx=0,ms=198,start=0) => ({kind:'drive',key:'W',ms,start,dx});
const far = [36,35,34,31,28,26,24,22];
async function run({positions=far,change=()=>{},decide=()=>drive(),extra={},fail='',onEvent,flow=4,journey}={}) {
  const inputs=[],requests=[],reports=[],events=[];
  const controller = new AbortController();
  let now=1000,seq=0,down=false,stops=0;
  const offline = journey !== undefined || extra.inputMode === 'native';
  const ids = offline ? {sessionId:'offline',cycleId:'offline'} : {};
  const runSegment = offline ? driveReplaySegment : driveLumineSegment;
  const result=await runSegment({
    intent:{...intent,limit:10,...extra,...ids,signal:controller.signal},
    journey,
    now:()=>now, wait:ms=>{now+=ms;},
    async read(phase) {
      const step=inputs.length, at=now;
      now+=42;
      const v={...frame,...ids,jpeg:jpeg(++seq),capturedAt:at,meters:positions[step]};
      if(step>=positions.length) v.prompt=true;
      Object.assign(v,change(step,phase,seq));
      return v;
    },
    async decide(image,context,target,history,dispatch){
      await dispatch();
      const j=requests.length;
      requests.push({context,target,history});
      now+=110;
      return {proposal:decide(j,context),readOnly:true,totalMs:110,engineMs:104};
    },
    async compare(){now+=12;return flow;},
    async move(a){
      const renewed=down;
      inputs.push(a);
      down=extended(a);
      now+=(a.start??0)+Math.min(a.ms??40,198);
      if(down && fail==='ack')throw Error('lost');
      if(down && fail==='invalid')return {active:false};
      return {active:down,renewed};
    },
    async brake(){stops++;down=false;if(fail==='release')throw Error('uncertain');return {active:false,heldMs:200};},
    async record(v){
      events.push(v);
      if(v.event==='input')reports.push(v);
      onEvent?.(v,controller,ms=>{now+=ms;});
    },
  });
  return {...result,inputs,requests,events,reports,stops,down};
}

function stream(fn) {
  const calls=[];
  const journey = createJourney(async (ms,request,dispatch)=>{
    await dispatch?.();
    calls.push(request);
    return {token:calls.length,proposal:fn(calls.length),ms:80,
      cold:!request.receipt,cached:request.receipt?1:0, projected:false,corrected:false};
  },{tone:'blue',seed:[21,43]});
  return {journey,calls};
}

test('idle histories reset at most twice on a distant marker, without synthesizing movement or buying time',async()=>{
  const {journey,calls}=stream(()=>({kind:'wait'}));
  const farRun=await run({journey,extra:{stallMs:6500}});
  assert.equal(farRun.stats.idleResets,2);
  assert.deepEqual(calls.map((v,i)=>v.receipt===null?i:-1).filter(i=>i>=0),[0,6,12]);
  assert.equal(farRun.inputs.length,0);
  assert.equal(farRun.reason,'stalled');
  assert.ok(farRun.stats.elapsedMs < 6900);
  const near=await run({journey:stream(()=>({kind:'wait'})).journey,positions:[4],extra:{stallMs:4500}});
  assert.ok(near.stats.observedWaits>6);
  assert.equal(near.stats.idleResets,0);
});

test('still-frame replay acknowledges only no-ops and never claims movement',async()=>{
  const {journey,calls}=stream(i=>i<3?{kind:'wait'}:drive(12));
  const clip={name:'field',navigation:intent,
    rows:[{file:'frame.jpg',sha256:createHash('sha256').update(jpeg(1)).digest('hex')}]};
  const result=await probeStart({openJourney:()=>journey},clip,async()=>jpeg(1),8);
  assert.equal(result.gameInputs,0);
  assert.equal(result.staticFrame,true);
  assert.deepEqual(result.decisions.map(d=>d.kind),['wait','wait','drive']);
  assert.deepEqual(calls.map(c=>c.receipt),[null,1,2]);
  await assert.rejects(probeStart({},clip,async()=>jpeg(2),8),/digest/);
  await assert.rejects(probeStart({},clip,async()=>jpeg(1),25),/invalid-start/);
});

test('Instant keeps one fixed objective and only the successfully acknowledged actions',async()=>{
  const {journey,calls}=stream(i=>i===1?{kind:'wait'}:drive(-19));
  const r=await run({journey,positions:[19,15,4,2],change:()=>({x:.62})});
  assert.equal(r.mode,'done');
  assert.equal(r.stats.policy,'instant');
  assert.equal(r.stats.observedWaits,1);
  assert.equal(r.stats.cachedDecisions,3);
  assert.equal(r.stats.overlappedChecks,5);
  assert.equal(r.stats.limitedInputs,2);
  assert.deepEqual(r.inputs.map(a=>[a.ms,a.dx]),[[198,-19],[198,-19],[132,-19],[132,-19]]);
  assert.deepEqual(calls.map(c=>c.receipt),[null,1,2,3,null]);
  assert.ok(calls.every(c=>Object.keys(c).sort().join()==='goal,jpeg,receipt,seed,tone' &&
    c.tone==='blue' && c.seed.join()==='21,43' && c.goal==='journey'));
  assert.equal(r.requests.length,0);
});

test('Instant does not carry a different, rejected or unconfirmed movement into history',async()=>{
  const {journey,calls}=stream(()=>drive(20));
  const first=await journey.decide(jpeg(1));
  first.proposal.dx=30;
  assert.equal(journey.acknowledge(first.proposal),false);
  await journey.decide(jpeg(2));
  await journey.decide(jpeg(3));
  assert.deepEqual(calls.map(c=>c.receipt),[null,null,null]);
  await assert.rejects(journey.decide(Buffer.from([255,216,0,0])),/observation/);
  assert.equal(journey.acknowledge(drive(20)),false);
  for(const bad of [{tone:'yellow'},{tone:'blue',seed:[2,77.3]},{tone:'blue',seed:[1,101]}])
    assert.throws(()=>createJourney(async()=>{},bad),/invalid-journey/);
  for(const proposal of [{kind:'click'}, {...drive(),key:'F'},drive(181),{kind:'look',dx:0}])
    await assert.rejects(stream(()=>proposal).journey.decide(jpeg(1)),/invalid-local-proposal/);
});

test('Instant never walks blindly or keeps an idle route alive with waits',async()=>{
  for(const [value,change] of [[drive(),()=>({x:undefined,y:undefined,score:0,searchable:true})],
    [drive(),()=>({bearingOnly:true})],[{kind:'wait'},()=>({})]]){
    const {journey}=stream(()=>value);
    const r=await run({journey,change,extra:{stallMs:3000}});
    assert.equal(r.inputs.length,0);
    assert.equal(r.mode,'agent');
    assert.equal(r.reason,'stalled');
    assert.ok(r.stats.elapsedMs<4000);
  }
});

test('a blocked or covered confirmation beats a valid proposed turn',async()=>{
  const {journey}=stream(()=>drive(77));
  const r=await run({journey,change:(_,phase)=>phase==='model-confirm'?{covered:true}:{}});
  assert.equal(r.inputs.length,0);
  assert.equal(r.reason,'scene-unverified');
});

test('continuous W is never available through the old suggestion or ambiguous motion formats',()=>{
  assert.equal(movement(drive()),undefined);
  assert.equal(validSegment(intent),true);
  assert.equal(validSegment({...intent,inputMode:'anything'}),false);
  assert.throws(()=>segmentContext({tone:'blue',phase:'curve'}),/invalid/);
  assert.equal(segmentContext({tone:'blue',phase:'curve',inputMode:'native'}).phase,'curve');
  for (const patch of [{key:'F'},{key:'D'},{dx:121},{dx:-121},{dx:NaN},{start:33},
    {ms:0},{ms:-33},{ms:198.5},{ms:231},{ms:330},{click:true},{start:-33}])
    assert.equal(driveAction({...drive(),...patch}),undefined);
  assert.equal(driveAction(drive(49,594),true),undefined);
  assert.equal(driveAction(drive(48,594),true).ms,594);
  const history=[{jpeg:jpeg(2),value:drive(-15,99,33)}];
  assert.throws(()=>packHistory(history),/invalid-motion/);
  assert.deepEqual(packHistory(history,0,'native')[0].value,history[0].value);
  assert.throws(()=>packHistory([{jpeg:jpeg(2),value:drive(0,660)}],0,'native'),/invalid-motion/);
});

test('structured travel silently rechecks a weak header without moving on an unverified view',async()=>{
  const weak={mode:'agent',reason:'unverified-segment-header'};
  const recovered=await run({positions:[31],change:(_,phase,i)=>i<=4?weak:{}});
  assert.equal(recovered.mode,'done');
  assert.equal(recovered.stats.policy,'structured');
  assert.equal(recovered.requests.length,1);
  assert.equal(recovered.inputs.length,1);
  const lost=await run({change:()=>weak});
  assert.equal(lost.reason,weak.reason);
  assert.equal(lost.stats.rechecks,4);
  assert.equal(lost.inputs.length,0);
  assert.equal(lost.requests.length,0);
  const lostConfirmation=await run({change:(_,phase,i)=>i>=2?weak:{}});
  assert.equal(lostConfirmation.requests.length,1);
  assert.equal(lostConfirmation.inputs.length,0);
  assert.equal(lostConfirmation.reason,weak.reason);
});

test('six-slot movement, explicit steering and reauthorized holds share a single review',async()=>{
  const r=await run({change:()=>({x:.53}),decide:()=>drive(30)});
  assert.equal(r.mode,'done');
  assert.equal(r.stats.modelInputs,8);
  assert.equal(r.stats.movingTurns,8);
  assert.ok(r.inputs.every(v=>v.dx>0 && v.dx<=48));
  assert.deepEqual(r.inputs.map(v=>v.ms),[198,198,660,660,660,660,660,594]);
  assert.equal(r.stats.renewals,5);
  assert.equal(r.stats.extendedHolds,6);
  assert.equal(r.stops,1);
  assert.equal(r.down,false);
  assert.equal(r.requests[0].context.phase,'curve');
  assert.ok(r.inputs.every(a=>driveAction(a,true)));
  assert.equal(r.stats.modelDispatched,r.stats.modelAccepted);
});

test('continuous movement brakes on a missing frame before rechecking and resuming the same segment',async()=>{
  let repeats=0;
  const r=await run({
    change:step=>step===3 && repeats++<7 ? {capturedAt:1000}: {},
  });
  assert.equal(r.reason,'interaction-visible');
  assert.ok(r.stats.rechecks>=7);
  const inputs=r.events.filter(e=>['key-release','input'].includes(e.event));
  assert.equal(inputs[2].active,true);
  assert.equal(inputs[3].event,'key-release');
  assert.equal(inputs[4].event,'input');
  assert.ok(inputs[4].sent - inputs[3].at > 1000);
  assert.equal(r.down,false);
});

test('the recorded target distance shortens W, including when approaching a custom stop radius',async()=>{
  const r=await run({positions:[8,6,5,4,3,2,1]});
  assert.deepEqual(r.inputs.map(a=>a.ms),[198,165,132,132,132,132]);
  assert.equal(r.reason,'near-marker');
  assert.equal(timeLimit(frame,6,5,true),132);
  assert.equal(timeLimit(frame,2,1,true),132);
  assert.equal(timeLimit(frame,14,5,true),330);
  assert.equal(timeLimit(frame,12,1,true),462);
  assert.equal(timeLimit(frame,20,1,true),594);
  assert.equal(timeLimit(frame,30,1,false),198);
  assert.equal(timeLimit(frame,undefined,1,true),198);
  const a=await run({positions:[20,19,18,17],flow:0});
  assert.ok(a.inputs.every(v=>v.ms<=198));
});

test('native slots retain onset and turn direction, while pulse mode refuses compound movement',async()=>{
  const a=await run({extra:{inputMode:'native'},positions:[22,21],change:()=>({x:.55}),
    decide:()=>drive(13,99,66)});
  assert.deepEqual(a.inputs[0],drive(13,99,66));
  assert.deepEqual(a.requests[1].history[0].value,a.inputs[0]);
  const b=await run({extra:{inputMode:'pulse',stallMs:3000}});
  assert.equal(b.inputs.length,0);
  const c=await run({positions:[24,23,22,18],extra:{inputMode:'native'}});
  assert.equal(c.requests[3].history.length,0);
});

test('conflicts and missing visual evidence cannot cause steering or an unverified extension',async()=>{
  for(const patch of [{x:.47},{prompt:true},{score:.25},{covered:true},{freeRoam:false},
    {bearingOnly:true},{x:.56,bystander:true},{passage:[34,60]},{x:.505,y:.9},{x:.56,meters:3}]) {
    const r=await run({positions:[30],change:()=>patch,decide:()=>drive(31),extra:{stallMs:3000}});
    assert.equal(r.inputs.length,0,JSON.stringify(patch));
  }
  const changed=await run({extra:{stallMs:3000},change:(n,p)=>({x:p==='model-confirm'?.474:.53}),decide:()=>drive(22)});
  assert.equal(changed.inputs.length,0);
  assert.ok(changed.stats.rejects['target-changed']);
});

test('a missing acknowledgement, cancellation or login transition brakes exactly once',async()=>{
  for (const fail of ['ack','invalid','release']) {
    const r=await run({fail});
    assert.equal(r.mode,'stop');
    assert.equal(r.reason,fail==='release'?'release-uncertain':'input-uncertain');
    assert.equal(r.stops,1);
    assert.equal(r.down,false);
  }
  const a=await run({onEvent:(e,c)=>{if(e.active)c.abort();}});
  assert.equal(a.mode,'stop');
  assert.equal(a.inputs.length,3);
  assert.equal(a.stops,1);
  for (const reason of ['expired','captcha','remoteLogin']) {
    const b=await run({change:n=>n===3?{mode:'stop',reason}:{}});
    assert.equal(b.reason,reason);
    assert.equal(b.inputs.length,3);
    assert.equal(b.stops,1);
  }
});

test('a stop or cancellation during overlapped inference wins and never renews the key',async()=>{
  for(const reason of ['expired','captcha','remoteLogin']){
    const r=await run({change:(step,phase)=>step===3 && phase==='model-confirm'?{mode:'stop',reason}:{}});
    assert.equal(r.reason,reason);
    assert.equal(r.stats.overlappedChecks,1);
    assert.equal(r.stops,1);
    assert.equal(r.stats.modelInputs,3);
    assert.equal(r.down,false);
  }
  let calls=0;
  const cancelled=await run({onEvent:(e,c)=>{
    if(e.event==='model-dispatched' && ++calls===4)c.abort();
  }});
  assert.equal(cancelled.reason,'cancelled');
  assert.equal(cancelled.stats.overlappedChecks,1);
  assert.equal(cancelled.stops,1);
  assert.equal(cancelled.inputs.length,3);
  assert.equal(cancelled.down,false);
});

test('a late overlapping frame requires another observation before renewal',async()=>{
  let checks=0, replies=0;
  const r=await run({
    onEvent:(e,c,advance)=>{if(e.event==='model-return' && ++replies===4)advance(200);},
    change:(step,phase)=>{
      if(step===3 && phase==='model-confirm' && ++checks===2)return {mode:'stop',reason:'expired'};
    },
  });
  assert.equal(r.reason,'expired');
  assert.equal(r.stats.overlappedChecks,1);
  assert.equal(r.inputs.length,3);
  assert.equal(r.stops,1);
  assert.equal(r.down,false);
});

test('single-frame paired decisions never synthesize travel results',async()=>{
  const outputs={};
  for(const inputMode of ['pulse','native','continuous']){
    outputs[inputMode]=await inspectDecision({signals:{...frame,x:.54},jpeg:jpeg(3),navigation:intent,inputMode,
      decide:async(j,ctx,point,h,send)=>{
        await send();
        return {readOnly:true,proposal:inputMode==='continuous'?drive(20):{kind:'wait'},totalMs:111};
      }});
  }
  const summary=summarizeDecisions([{outputs}]);
  assert.equal(summary.continuous.walkTurn,1);
  assert.equal(summary.native.rejections.wait,1);
  assert.equal(summary.pulse.accepted,0);
  assert.equal(summary.continuous.success,undefined);
});

test('observer drops slow frames, rejects unverified scenes and sends no tickets or task details',()=>{
  const output = new EventEmitter();
  const frames=[],callbacks=[];
  output.write=(v,cb)=>{frames.push(JSON.parse(v));callbacks.push(cb);};
  output.end=()=>{};
  let now=1000;
  const feed=previewFeed(output,()=>now);
  feed.start();
  for(let i=0;i<5;i++) feed.frame(jpeg(i),{...frame,verified:i>0,at:0,capturedAt:++now,ticket:'secret'});
  assert.equal(frames.length,1);
  callbacks.shift()();
  assert.equal(frames.length,2);
  assert.equal(frames[1].jpeg,jpeg(4).toString('base64'));
  assert.equal(feed.stats().skipped,2);
  assert.ok(!JSON.stringify(frames).includes('secret'));
  feed.close();
  callbacks.shift()();
  assert.equal(feed.stats().open,false);
});
