import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouteModel } from '../native/lumine/client.mjs';
import { driveLumineSegment, driveReplaySegment } from '../native/lumine/segment.mjs';
import { auditHandoffTrace } from '../native/lumine/handoff-replay.mjs';
import { replaySegment } from '../native/lumine/segment-replay.mjs';
import { liveNavigation } from '../native/lumine-toggle.mjs';
import { bindHandoffs } from '../native/travel-handoff.mjs';
import { createHash } from 'node:crypto';

const field = {sessionId:'local', cycleId:'today', sceneId:'courtyard', kind:'adventure',
  tone:'blue', freeRoam:true, costFree:true, reversible:true};
const intent = liveNavigation({...field, allowMovement:true, turnVerified:true}, true);
const jpeg = n => Buffer.from([255,216,n,255,217]);
const frame = {...field, verified:true, covered:false, width:1280, height:720,
  prompt:false, x:.63, y:.31, score:.92, meters:31};
const drive = {kind:'drive',key:'W',start:0,ms:198,dx:108};
const never = () => assert.fail('unexpected call');

test('a quiet leg sends marker and phase to structured scoring, then emits only one handoff', async t => {
  const events=[], requests=[], inputs=[], sent=[];
  let starts=0, stops=0, now=1000, reads=0, signal, result;
  const model = createRouteModel({}, async options => {
    signal=options.signal;
    starts++;
    return {modelId:'fixture',openJourney:never,suggest:never,close(){stops++;},
      async navigate(bytes,context,target,history,dispatch) {
        requests.push({bytes,context,target,history});
        await dispatch();
        now+=110;
        return {readOnly:true,policy:'structured',choiceScore:.988,totalMs:110,
          proposal:requests.length===1 ? drive : {...drive,dx:0}};
      }};
  });
  t.after(model.close);
  assert.equal(model.openJourney,undefined);
  await assert.rejects(model.decide(),/not-ready/);
  const [ready, again]=await Promise.all([model.prepare(),model.prepare()]);
  assert.equal(ready.policy,'structured');
  assert.deepEqual(ready,again);
  assert.equal(starts,1);
  await assert.rejects(model.decide(jpeg(1),{inputMode:'native'}),/structured-navigation/);
  const runner = {
    close:model.close,
    async run() {
      result=await driveLumineSegment({
        intent,decide:model.decide,now:()=>now,wait:ms=>{now+=ms;},
        async read(phase) {
          assert.equal(sent.length,0);
          const i=inputs.length;
          const view={...frame,x:i === 0 ? .63 : .5,meters:[31,29,26,22,18][i],prompt:i>=4};
          const at=now;
          now+=45;
          events.push({...view,at,event:'view',phase});
          return {...view,capturedAt:at,jpeg:jpeg(++reads)};
        },
        record:e=>events.push(e),compare:()=>4,brake:()=>({active:false}),
        move(action){
          inputs.push(action);
          now+=198;
          return {active:action.ms>198,renewed:false};
        },
      });
      return result;
    },
  };
  const session=bindHandoffs({runner});
  await session.run({flow:'travel',reviewId:'e'.repeat(24)},{write:v=>sent.push(v),emitImage:never});
  assert.equal(sent.length,1);
  assert.equal(sent[0].state,'interaction');
  assert.equal(result.stats.policy,'structured');
  assert.deepEqual(requests[0],{bytes:jpeg(1),context:{tone:'blue',phase:'curve',meters:31,inputMode:'continuous'},
    target:[63,31],history:[]});
  assert.deepEqual(requests[1].target,[50,31]);
  assert.equal(requests[1].context.phase,'follow');
  assert.equal(requests.length,4);
  assert.equal(inputs.length,4);
  assert.equal(inputs[0].dx,108);
  assert.ok(inputs.some(a=>a.ms>198));
  assert.equal(session.totals.segments,1);
  for(const k of ['modelDispatched','modelReturns','modelAccepted','modelInputs'])
    assert.equal(session.totals[k],4);
  const audit = () => auditHandoffTrace({events,result},intent);
  assert.equal(audit().counts.calibrated,4);
  const req=events.find(e=>e.event==='model-request');
  for(const [key,bad] of [['target',undefined],['history',1],['policy','instant']]){
    const value=req[key];
    req[key]=bad;
    assert.throws(audit,/invalid-travel-trace/);
    req[key]=value;
  }
  events.find(e=>e.event==='model-return').choiceScore=2;
  assert.throws(audit,/structured-result/);
  await session.close();
  await model.close();
  assert.ok(signal.aborted);
  assert.equal(stops,1);
  assert.equal((await model.prepare()).status,'unavailable');
  await assert.rejects(model.decide(),/not-ready/);
});

test('an unavailable or cancelled scorer never starts an alternative policy',async()=>{
  const failed=createRouteModel({},async()=>{throw Error('gpu-budget');});
  assert.deepEqual(await failed.prepare(),{status:'unavailable',reason:'gpu-budget'});
  await assert.rejects(failed.decide(),/not-ready/);
  await failed.close();
  let finish,stops=0;
  const delayed=createRouteModel({},()=>new Promise(resolve=>{finish=resolve;}));
  const ready=delayed.prepare();
  const closed=delayed.close();
  finish({close:()=>{stops++;},navigate:never,openJourney:never});
  assert.equal((await ready).status,'unavailable');
  await closed;
  assert.equal(stops,1);
});

test('live driver rejects Instant and native slots before reading a frame, replay requires offline IDs',async()=>{
  const hooks={read:never,move:never,compare:never,decide:never};
  const journey={policy:'instant',decide:never,acknowledge:never};
  for(const result of [
    await driveLumineSegment({...hooks,intent,journey}),
    await driveLumineSegment({...hooks,intent:{...intent,inputMode:'native'}}),
    await driveReplaySegment({...hooks,intent,journey}),
  ]) {
    assert.equal(result.reason,'invalid-route');
    assert.equal(result.stats.modelDispatched,0);
    assert.equal(result.stats.observations,0);
  }
});

test('Instant stays available for exact offline comparisons and cannot fall back to scoring',async()=>{
  const bytes=jpeg(1);
  const row={file:'one.jpg',sha256:createHash('sha256').update(bytes).digest('hex'),signals:frame,action:drive};
  const {controller,inputMode,...navigation}=intent;
  const clip={name:'sample',navigation,rows:[row]};
  const fixture={load:async()=>bytes,compare:never,decide:never,
    openJourney:()=>({policy:'instant',acknowledge:()=>true,async decide(_,dispatch){
      await dispatch();
      return {proposal:drive,policy:'instant',readOnly:true,cold:true,cachedFrames:0};
    }})};
  const offline = await replaySegment(clip,fixture);
  assert.equal(offline.gameInputs,0);
  assert.equal(offline.stats.policy,'instant');
  assert.equal(offline.exact,1);
  const standard = await replaySegment(clip,{load:fixture.load,compare:never,
    async decide(_,context,target,history,dispatch) {
      await dispatch();
      assert.equal(context.inputMode,'continuous');
      assert.deepEqual(target,[63,31]);
      return {proposal:drive,policy:'structured',readOnly:true,choiceScore:.988};
    }});
  assert.equal(standard.stats.policy,'structured');
  assert.equal(standard.exact,1);
  await assert.rejects(replaySegment(clip,{...fixture,directional:true}),/exact-continuous/);
  await assert.rejects(replaySegment({...clip,navigation:{...intent,inputMode:'native'}},fixture),/exact-continuous/);
  await assert.rejects(replaySegment(clip,{...fixture,openJourney:()=>undefined}),/invalid-instant/);
});
