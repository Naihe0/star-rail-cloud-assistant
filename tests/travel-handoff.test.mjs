import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compressViewport } from '../automation/tab-observer.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { bindHandoffs, travelHandoff, handoffType } from '../native/travel-handoff.mjs';
import { listenForTravelCancel, openTravelAgent } from '../native/travel-agent.mjs';
import { auditHandoffTrace } from '../native/lumine/handoff-replay.mjs';

const id = 'a'.repeat(24);
const nextId = 'b'.repeat(24);
const leg = { flow:'travel', reviewId:id };
const reached = { mode:'done', reason:'interaction-visible' };
const next = { fromTravel:id, reviewId:nextId };
const file = 'travel-' + id + '.jpg';
test('preflight refusal is separate from movement and cannot conceal an incomplete run', () => {
  const trace = {sceneId:'corner',reviewId:id};
  const result = {mode:'agent',reason:'invalid-route'};
  const refusal = {trace,events:[],result};
  assert.deepEqual(auditHandoffTrace(refusal,trace),{rejected:true,reason:'invalid-route'});
  for (const bad of [
    { ...refusal, result:{...result,stats:{modelInputs:0}} },
    { ...refusal, result:{...result,mode:'done'} },
    { ...refusal, result:{...result,reason:'stalled'} },
    { ...refusal, events:[{event:'input'}] },
    { ...refusal, trace:{...trace,proof:{}} },
    { ...refusal, preview:{} },
    { ...refusal, trace:{...trace,reviewId:'bad'} },
  ]) assert.throws(()=>auditHandoffTrace(bad,bad.trace), /invalid-travel-trace/);
});
async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'travel-handoff-'));
  t.after(async () => {
    for (const name of [file, 'cancel-' + id, 'cancel-' + nextId])
      await unlink(join(path,name)).catch(e => { if (e.code !== 'ENOENT') throw e; });
    await rmdir(path);
  });
  return pathToFileURL(path + sep);
}
async function proof(root, color = 96) {
  const jpeg = await compressViewport({width:1280, height:720, data:Buffer.alloc(1280*720*4,color)});
  await writeFile(new URL(file,root),jpeg);
  const sha256 = createHash('sha256').update(jpeg).digest('hex');
  return { file, sha256, next };
}

test('one pending leg, no polls or automatic follow-up, a compact terminal packet and reusable local handle', async t => {
  const root = await directory(t);
  const review = await proof(root);
  const messages = [], images = [];
  const host = { write:v => messages.push(v), emitImage:j => images.push(j) };
  let resolve, count = 0, closed = 0;
  const runner = {
    async run(request) {
      count++;
      assert.deepEqual(request,leg);
      return new Promise(done => { resolve = done; });
    },
    async close() { closed++; },
  };
  const channel = bindHandoffs({runner,root});
  await assert.rejects(channel.run(leg,{}), /invalid-travel-host/);
  await assert.rejects(channel.run({...leg,flow:'stage'}), /invalid-or-used/);
  const pending = channel.run(leg,host);
  assert.equal(channel.totals,undefined);
  await assert.rejects(channel.run({...leg,reviewId:nextId}), /busy/);
  assert.deepEqual([messages,images,channel.next,count],[[],[],undefined,1]);
  resolve({ ...reached, review, stats:{observations:200, secret:'not-visible'} });
  assert.equal(await pending,undefined);
  assert.deepEqual(messages,[{state:'interaction', reason:'interaction-visible',reusable:true}]);
  assert.equal(images.length,1);
  const frame = await decodeTrainingJpeg(images[0]);
  assert.deepEqual([frame.width,frame.height],[768,432]);
  assert.ok(frame.data[4*(420*768+40)]<6);
  assert.ok(frame.data[4*(420*768+200)]>80);
  assert.deepEqual(channel.next,next);
  assert.equal(channel.totals.observations,200);
  assert.equal(channel.totals.secret,undefined);
  assert.deepEqual(channel.totals.states,{interaction:1});
  channel.totals.states.interaction = 4;
  assert.equal(channel.totals.states.interaction,1);
  assert.ok(Object.isFrozen(channel.next));
  await assert.rejects(channel.run(leg), /invalid-or-used/);
  await Promise.all([channel.close(),channel.close()]);
  assert.deepEqual([count,closed,channel.next],[1,1,undefined]);
  assert.equal(channel.totals.images,1);
  await assert.rejects(channel.run({...leg,reviewId:nextId}), /closed/);
});

test('no image or authorization from blank, replaced, stale, missing or incorrectly named evidence', async t => {
  const root = await directory(t);
  const dark = await proof(root,0);
  const black = await travelHandoff({...reached,review:dark},id,root);
  assert.equal(black.summary.frame,'blank');
  const normal = await proof(root);
  for (const received of [
    black,
    await travelHandoff({...reached,review:dark},id,root),
    await travelHandoff({...reached,review:{...normal,file:'../'+file}},id,root),
    await travelHandoff({...reached,review:normal,mode:'agent',reason:'stale-frame'},id,root),
    await travelHandoff(reached,id,root),
  ]) {
    assert.equal(received.summary.freshPreview,true);
    assert.equal(received.summary.next,undefined);
    assert.equal(received.jpeg,undefined);
  }
  const replay = bindHandoffs({ root, replay:true, runner:{
    async run() { return {...reached,review:normal}; }, async close() {},
  }});
  const packet = await replay.run(leg);
  assert.deepEqual(packet.summary,{state:'interaction',reason:'interaction-visible',replay:true});
  assert.ok(packet.jpeg);
  assert.equal(replay.next,undefined);
  await replay.close();
});

test('cancellation, authentication, lost focus and uncertain receipts revoke the session without emitting a screenshot', async () => {
  for (const reason of ['cancelled','login-required','focus-lost','input-uncertain','release-uncertain']) {
    let closed = 0;
    const session = bindHandoffs({runner:{
      async run() { return {mode:reason==='input-uncertain' ? 'agent' : 'stop',reason,review:{file,next}}; },
      async close() { closed++; },
    }});
    assert.deepEqual(await session.run(leg),{summary:{state:reason==='cancelled' ? 'cancelled':'stop',reason}});
    await assert.rejects(session.run({...leg,reviewId:nextId}),/closed/);
    await session.close();
    assert.equal(closed,1);
  }
  assert.equal(handoffType({mode:'done',reason:'near-marker'}),'near');
  assert.equal(handoffType({mode:'agent',reason:'unexpected-tracker'}),'review');
  assert.equal(handoffType({mode:'agent',reason:'route-limit'}),'stalled');
  assert.equal(handoffType({mode:'agent',reason:'near-marker'}),'review');
});

test('no resend if the host or transport fails after consuming a leg', async () => {
  for (const transportError of [false,true]) {
    let closed = 0, runs = 0;
    const session = bindHandoffs({runner:{
      async run() { runs++; if (transportError) throw Error('adapter'); return reached; },
      async close() { closed++; },
    }});
    await assert.rejects(session.run(leg,{write(){throw Error('host');},emitImage(){}}),transportError?/adapter/:/host/);
    await assert.rejects(session.run({...leg,reviewId:nextId}),/closed/);
    assert.deepEqual([runs,closed],[1,1]);
  }
});

test('a scoped stop flag interrupts a busy channel without polling, and cannot initiate a new action', async t => {
  const root = await directory(t);
  let release, closed = 0;
  const session = bindHandoffs({
    runner:{
      run(){ return new Promise(done=>{release=done;}); },
      async close(){ closed++; release({mode:'stop',reason:'cancelled'}); },
    },
    onBegin:(request,stop)=>listenForTravelCancel(root,request.reviewId,stop),
  });
  const waiting = session.run(leg);
  try {
    await writeFile(new URL('cancel-'+nextId,root),'');
    assert.equal(closed,0);
    await writeFile(new URL('cancel-'+id,root),'');
    let timer;
    try {
      const limit = new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('cancel-flag-not-seen')),3500);});
      assert.equal((await Promise.race([waiting,limit])).summary.state,'cancelled');
    } finally { clearTimeout(timer); }
    assert.equal(closed,1);
    assert.throws(()=>listenForTravelCancel(root,id,session.close),/already-cancelled/);
    assert.throws(()=>listenForTravelCancel(root,'../bad',session.close),/invalid-travel-review/);
  } finally { await session.close(); }
  await assert.rejects(openTravelAgent({signal:AbortSignal.abort()}),{name:'AbortError'});
  await assert.rejects(openTravelAgent({watch:'yes'}),/invalid-travel-watch/);
});

function recorded() {
  const action = {kind:'walk',key:'W',ms:132};
  const frame = at => ({event:'view', at, x:.5, y:.33, meters:14, score:.9, prompt:false});
  const requestId = 'one';
  const events = [
    frame(100),
    {event:'model-request',requestId, at:200, goal:'segment',before:{capturedAt:100}, context:{inputMode:'continuous',phase:'follow'}},
    {event:'model-dispatched',requestId, at:201},
    {event:'model-return',requestId, at:250, proposal:action},
    frame(260),
    {event:'model-decision',requestId, at:299,accepted:true,action,confirm:{capturedAt:260}},
    {event:'input',requestId,at:400,sent:300,ended:400,source:'model',action,from:260},
    {event:'model-feedback',requestId,at:450,before:{capturedAt:260},outcome:'cancelled'},
  ];
  const stats = {controller:'lumine',inputMode:'continuous',elapsedMs:350,observations:2,suggestions:1,
    modelDispatched:1,modelReturns:1,modelAccepted:1,modelInputs:1,inputs:1};
  return {events,result:{mode:'stop',reason:'cancelled',stats}};
}

test('replay matches each movement to an actual model decision, fresh frame and receipt',()=>{
  assert.equal(auditHandoffTrace(recorded(),{}).counts.modelInputs,1);
  for (const mutate of [
    e=>{e[6].source='rule';},
    e=>{e[6].from=100;},
    e=>{e[6].action={kind:'interaction'};},
    e=>{e[3].proposal={kind:'walk',key:'W',ms:99};},
    e=>{e.splice(2,0,e[1]);},
    e=>{e.pop();},
    e=>{e.splice(2,1);},
    e=>{e[3].requestId='other';},
    e=>{e[6].ended=290;},
  ]) {
    const data=recorded();
    mutate(data.events);
    assert.throws(()=>auditHandoffTrace(data,{}),/invalid-travel-trace/);
  }
  const mismatch = recorded();
  mismatch.result.stats.modelInputs = 2;
  assert.throws(()=>auditHandoffTrace(mismatch,{}),/count-modelInputs/);
});
