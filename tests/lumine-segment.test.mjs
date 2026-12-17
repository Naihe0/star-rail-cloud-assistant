import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { driveLumineSegment, validSegment } from '../native/lumine/segment.mjs';
import { createSegmentMemory } from '../native/lumine/segment-state.mjs';
import { segmentContext } from '../native/lumine/client.mjs';
import { replaySegment } from '../native/lumine/segment-replay.mjs';
import { makeRouteRunner } from '../native/route-view.mjs';
import { driveRoute } from '../native/route.mjs';
import { openNativeSession } from '../native/client.mjs';

const base = {
  kind: 'adventure',
  sceneId: 'courtyard',
  tone: 'blue',
  sessionId: 'demo',
  cycleId: 'today',
  costFree: true,
  freeRoam: true,
  reversible: true,
};
const intent = { ...base, controller: 'lumine', allowMovement: true, turnVerified: true, allowDetour: true };
const jpeg = (i) => Buffer.from([255, 216, i % 256, Math.floor(i / 256), 255, 217]);
const frame = {
  ...base,
  width: 1280,
  height: 720,
  verified: true,
  covered: false,
  prompt: false,
  x: 0.5,
  y: 0.4,
  score: 0.94,
};
const forward = { kind: 'walk', key: 'W', ms: 198 };
const left = { kind: 'look', dx: -108 };
const right = { kind: 'look', dx: 107 };
const sidestep = { kind: 'walk', key: 'A', ms: 165 };
const blank = { x: undefined, y: undefined, score: undefined, searchable: true };
const prompt = { ...blank, searchable: false, prompt: true };
const choices = (proposal) => ({ proposal, readOnly: true, engineMs: 87, totalMs: 100, choiceScore: 0.81 });

async function simulate({
  frames = () => ({}),
  choose = () => forward,
  flow = () => 3,
  modify,
  patch,
  after,
  move,
} = {}) {
  let t = 500,
    seq = 0;
  const events = [],
    inputs = [],
    asked = [],
    controller = new AbortController();
  const tick = (ms) => {
    t += ms;
  };
  const api = { tick, controller, inputs, asked, events };
  const options = {
    intent: { ...intent, stallMs: 3000, signal: controller.signal, ...patch },
    now: () => t,
    wait: tick,
    read: async (phase) => {
      const capturedAt = t;
      const override = frames(seq, phase, api);
      tick(45);
      return { ...frame, jpeg: jpeg(++seq), capturedAt, ...override };
    },
    decide: async (image, context, target, history, dispatch) => {
      await dispatch();
      asked.push({ frame: image[2], context, target, history });
      tick(100);
      return choices(await choose(asked.length - 1, context, api));
    },
    move: async (a, v) => {
      if (move) await move(a, v, api);
      inputs.push({ action: a, frame: v.jpeg[2] });
      tick(a.ms ?? 55);
    },
    compare: async () => flow(inputs.length),
    record: async (e) => {
      events.push(e);
      await after?.(e, api);
    },
  };
  modify?.(options, api);
  const result = await driveLumineSegment(options);
  return { ...result, ...api };
}

test('a single review covers turns, walking and arrival with an acknowledged model request per move', async () => {
  const plan = [right, right, forward, forward, left, forward, forward, forward];
  const xs = [0.78, 0.66, 0.51, 0.5, 0.41, 0.52, 0.52, 0.51];
  const r = await simulate({
    frames: (_, phase, { inputs }) =>
      inputs.length === plan.length ? prompt : { x: xs[inputs.length], meters: 20 - inputs.length },
    choose: (i) => plan[i],
  });
  assert.deepEqual([r.mode, r.reason], ['done', 'interaction-visible']);
  const label = (a) => a.key ?? Math.sign(a.dx);
  assert.deepEqual(
    r.inputs.map((x) => label(x.action)),
    plan.map(label)
  );
  assert.equal(r.stats.modelInputs, 8);
  for (const k of [
    'inputs',
    'suggestions',
    'modelDispatched',
    'modelReturns',
    'modelAccepted',
    'modelCandidates',
  ])
    assert.equal(r.stats[k], 8);
  assert.ok(r.stats.improvements >= 2);
  assert.equal(r.stats.turns, 3);
  assert.equal(r.stats.walks, 5);
  assert.equal(r.events.filter((e) => e.event === 'model-feedback').length, 8);
  for (const [i, e] of r.events.filter((e) => e.event === 'input').entries()) {
    assert.equal(e.source, 'model');
    assert.ok(r.inputs[i].frame > r.asked[i].frame);
    assert.deepEqual(
      r.events.filter((a) => a.requestId === e.requestId).map((a) => a.event),
      ['model-request', 'model-dispatched', 'model-return', 'model-decision', 'input', 'model-feedback']
    );
  }
});

test('a failed walk results in model-owned recovery using the actual pre-move frame, never a scripted escape', async () => {
  const r = await simulate({
    frames: (_, phase, { inputs }) =>
      inputs.length >= 5 ? prompt : { meters: 12 - Math.max(0, inputs.length - 3) },
    flow: (n) => (n <= 2 ? 0.2 : 3),
    choose: (i, c) => (i === 2 && c.phase === 'recover' ? sidestep : i > 2 ? right : forward),
  });
  assert.equal(r.reason, 'interaction-visible');
  assert.equal(r.stats.recoveries, 1);
  assert.deepEqual(
    r.inputs.slice(0, 3).map((i) => i.action),
    [forward, forward, sidestep]
  );
  const ask = r.asked[2];
  assert.equal(ask.context.blocked, 'W');
  assert.deepEqual(ask.history[0].value, forward);
  assert.equal(ask.history[0].jpeg[2], r.inputs[1].frame);
});

test('a fresh observation near the stall deadline hands off without dispatching a new inference', async () => {
  const r = await simulate({
    modify(options, { tick }) {
      const read = options.read;
      options.read = async (...args) => {
        tick(2700);
        return read(...args);
      };
    },
  });
  assert.equal(r.mode, 'agent');
  assert.equal(r.reason, 'stalled');
  assert.equal(r.stats.elapsedMs, 3000);
  assert.equal(r.stats.modelDispatched, 0);
  assert.equal(r.asked.length, 0);
  assert.equal(r.inputs.length, 0);
});

test('a segment can make multiple decisions before handing off a persistent wait', async () => {
  const r = await simulate({ choose: () => ({ kind: 'wait' }) });
  assert.equal(r.reason, 'stalled');
  assert.equal(r.stats.stallReason, 'wait');
  assert.ok(r.stats.suggestions > 3 && r.stats.elapsedMs >= 3000 && r.stats.elapsedMs < 3500);
  assert.equal(r.stats.inputs, 0);
  assert.equal(r.stats.rejects.wait, r.stats.modelReturns);
});

test('no camera-only, oscillating or unmeasured movement can renew a segment indefinitely', async () => {
  const r = await simulate({
    frames: () => ({ meters: 15 }),
    choose: (i) => (i % 2 ? left : right),
    flow: () => 15,
  });
  assert.equal(r.reason, 'stalled');
  assert.ok(r.stats.elapsedMs < 3600);
  assert.equal(r.stats.improvements, 0);
  const m = createSegmentMemory(0, 3000);
  m.plan({ ...frame, meters: 15 }, 0);
  for (const [n, action] of [left, right, left, right].entries())
    m.feedback(frame, action, frame, 50, 100 * (n + 1));
  assert.equal(m.plan(frame, 500).reason, 'oscillation');
  assert.ok(m.expired(3000));
});

test('no blind walks during a camera search and no walk when two goals compete', async () => {
  const r = await simulate({
    frames: (_, phase, { inputs }) =>
      inputs.length === 0 ? blank : inputs.length === 1 ? { meters: 8 } : prompt,
    choose: (i) => [forward, right, forward][i],
  });
  assert.deepEqual(
    r.inputs.map((i) => i.action),
    [right, forward]
  );
  assert.equal(r.stats.rejects['no-blind-walk'], 1);
  assert.equal(r.stats.searchInputs, 1);
  assert.equal(r.asked[0].target, undefined);
  assert.equal(r.reason, 'interaction-visible');
  const a = await simulate({ frames: () => ({ ambiguous: true }) });
  assert.equal(a.reason, 'stalled');
  assert.equal(a.asked.length, 0);
  const b = await simulate({ frames: () => ({ ...blank, searchable: false }) });
  assert.equal(b.reason, 'stalled');
  assert.equal(b.asked.length, 0);
});

test('a distance or F prompt needs a second fresh reading, a distant prompt requires an explicit pass', async () => {
  const a = await simulate({ frames: (i) => (i === 0 ? { meters: 1 } : i < 3 ? { meters: 8 } : prompt) });
  assert.equal(a.reason, 'interaction-visible');
  assert.equal(a.inputs.length, 1);
  const b = await simulate({ frames: () => ({ meters: 1 }) });
  assert.equal(b.reason, 'near-marker');
  assert.equal(b.asked.length, 0);
  const occluded = await simulate({ frames:i => ({ meters:i===1 ? undefined : 1 }) });
  assert.equal(occluded.reason,'near-marker');
  assert.equal(occluded.inputs.length,0);
  const missing = await simulate({ frames:i => ({meters:i===0 ? 1 : undefined}) });
  assert.equal(missing.reason,'stalled');
  assert.equal(missing.inputs.length,0);
  const c = await simulate({ frames: () => ({ prompt: true, meters: 20, distantCheck: true }) });
  assert.equal(c.reason, 'interaction-visible');
  assert.equal(c.inputs.length, 0);
  const d = await simulate({
    patch: { ignoreDistantPrompts: true },
    frames: (_, p, { inputs }) => (inputs.length ? prompt : { prompt: true, meters: 20, distantCheck: true }),
  });
  assert.equal(d.reason, 'interaction-visible');
  assert.equal(d.inputs.length, 1);
});

test('an occluded far caption cannot turn a bystander into the endpoint or allow an unverified pass',async()=>{
  const patch = {ignoreDistantPrompts:true};
  const contact = meters => ({prompt:true, distantCheck:true, meters});
  for (const distance of [21,27]) {
    const stalled = await simulate({patch,frames:i=>contact(i===0 ? distance : undefined)});
    assert.deepEqual([stalled.reason,stalled.stats.stallReason,stalled.inputs.length,stalled.asked.length],
      ['stalled','confirm-distant-prompt',0,0]);
  }
  const recovered = await simulate({
    patch,frames:(i,p,{inputs})=> inputs.length ? prompt : contact(i===0 || i>=5 ? 27 : undefined),
  });
  assert.equal(recovered.reason,'interaction-visible');
  assert.equal(recovered.inputs.length,1);
  assert.ok(recovered.asked[0].frame>=7);
  const normal = await simulate({patch,frames:i=>contact(i===0 ? 27 : i===1 ? undefined : 3)});
  assert.equal(normal.reason,'interaction-visible');
  assert.equal(normal.asked.length,0);
});

test('an intermittent capture gap can recover locally and a safety signal always wins',async()=>{
  for (const gap of [{capturedAt:500},{jpeg:jpeg(2)},{mode:'waiting',reason:'dimmed'}]) {
    const frames = i=>i<2 ? {} : i<8 ? gap : prompt;
    const ok = await simulate({frames});
    assert.deepEqual([ok.reason,ok.asked.length,ok.inputs.length],['interaction-visible',1,1]);
    assert.ok(ok.stats.rechecks>=6);
    const blocked = await simulate({frames:i=>i===5 ? {mode:'stop',reason:'captcha'} : frames(i)});
    assert.deepEqual([blocked.mode,blocked.reason,blocked.inputs.length],['stop','captcha',1]);
  }
  const late = await simulate({
    frames:(i,p,{tick})=>{
      if (i===2) return {capturedAt:500};
      if (i===3) tick(2800);
      return {meters:i<2?14:8};
    },
  });
  assert.equal(late.inputs.length,1);
  assert.equal(late.stats.improvements,0);
});

test('a slow log or cancellation between request and dispatch cannot start a doomed inference',async()=>{
  for (const delay of [2700,3050,'cancel']) {
    const r=await simulate({after(event,{tick,controller}){
      if (event.event==='model-request') delay==='cancel'?controller.abort():tick(delay);
    }});
    assert.equal(r.reason,delay==='cancel'?'cancelled':'stalled');
    assert.deepEqual(r.events.map(e=>e.event),['model-request','model-decision']);
    assert.equal(r.events[0].requestId,r.events[1].requestId);
    assert.equal(r.events[1].accepted,false);
    assert.equal(r.stats.modelDispatched,0);
    assert.equal(r.inputs.length,0);
  }
});

test('no unapproved movement, wrong controller or implicit fallback when disabled', async () => {
  for (const change of [
    { controller: 'other' },
    { turnVerified: false },
    { costFree: false },
    { kind: 'main' },
    { tone: 'gold' },
    { reversible: false },
    { allowMovement: false },
    { stallMs: 99999 },
    { limit: 0 },
    { timeoutMs: 180001 },
    { clearance: { key: 'A' } },
    { waypoints: [[1, 1]] },
    { allowStride: true },
    { selectedMarker: [0.1, 0.95] },
  ]) {
    assert.equal(validSegment({ ...intent, ...change }), false);
    const result = await simulate({ patch: change });
    assert.equal(result.stats.observations, 0);
  }
  assert.equal((await driveRoute({ intent, read() {}, move() {}, compare() {} })).reason, 'invalid-route');
  const runner = makeRouteRunner({});
  assert.equal((await runner({ intent })).reason, 'continuous-takeover-only');
  const live={...intent,inputMode:'continuous'};
  assert.equal((await runner({ intent:live })).reason, 'segment-disabled');
  const cold = makeRouteRunner({ segment: { prepare: async () => ({ status: 'unavailable' }) } });
  assert.equal((await cold({ intent:live })).reason, 'model-unavailable');
  await assert.rejects(
    openNativeSession({ routeLumineMode: 'segment', lumineMode: 'off' }),
    /invalid-lumine-mode/
  );
  await assert.rejects(
    openNativeSession({ replay: true, routeAssist: true, routeLumineMode: 'segment', lumineMode: 'off' }),
    /route-mode/
  );
  const absent = await simulate({
    modify: (o) => {
      o.decide = undefined;
    },
  });
  assert.equal(absent.reason, 'model-unavailable');
  assert.equal(absent.inputs.length, 0);
  const error = await simulate({
    choose() {
      throw Error('unavailable');
    },
  });
  assert.equal(error.reason, 'model-unavailable');
  assert.equal(error.inputs.length, 0);
});

test('only one plain movement can spend the fresh ticket, never a key sequence or F/click', async () => {
  for (const proposal of [
    { kind: 'key', key: 'F' },
    { ...forward, key: 'F' },
    [left, forward],
    { kind: 'click', x: 1, y: 2 },
    { ...forward, ms: 330 },
    { ...right, dx: 121 },
    { ...forward, extra: 'S' },
    { kind: 'stride', ms: 396 },
  ]) {
    const r = await simulate({ choose: () => proposal });
    assert.equal(r.inputs.length, 0);
    assert.equal(r.stats.modelCandidates, 0);
  }
  const noDispatch = await simulate({
    modify: (o) => {
      o.decide = async () => choices(forward);
    },
  });
  assert.equal(noDispatch.inputs.length, 0);
  assert.equal(noDispatch.reason, 'unverified-inference');
});

test('a changed target, blocked overlay, wrong tone, account, scene, or viewport invalidates advice', async () => {
  for (const sample of [
    { covered: true },
    { tone: 'purple' },
    { sceneId: 'new' },
    { kind: 'companion' },
    { costFree: false },
    { verified: false },
    { width: 1344 },
    { cycleId: 'next' },
    { sessionId: 'other' },
    { mode: 'stop', reason: 'captcha' },
    { mode: 'stop', reason: 'expired' },
    { mode: 'stop', reason: 'remoteLogin' },
  ]) {
    const r = await simulate({ frames: (i) => (i ? sample : {}) });
    assert.equal(r.inputs.length, 0);
    assert.equal(r.asked.length, 1);
    if (sample.mode) assert.equal(r.mode, 'stop');
  }
  const r = await simulate({ frames: (i) => (i === 1 ? { x: 0.68 } : i > 1 ? prompt : {}) });
  assert.equal(r.inputs.length, 0);
  assert.equal(r.stats.rejects['target-changed'], 1);
  const delayed = await simulate({
    choose: (_, c, { tick }) => {
      tick(1220);
      return forward;
    },
  });
  assert.equal(delayed.inputs.length, 0);
  const stale = await simulate({ frames: (i) => (i ? { capturedAt: 500 } : {}) });
  assert.equal(stale.reason, 'stale-frame');
  assert.equal(stale.inputs.length, 0);
});

test('disabled lateral movement, other side turns and overlong near strides are vetoed', async () => {
  const detour = await simulate({ patch: { allowDetour: false }, choose: () => sidestep });
  assert.equal(detour.inputs.length, 0);
  const wrong = await simulate({ frames: () => ({ x: 0.79 }), choose: () => left });
  assert.equal(wrong.inputs.length, 0);
  const near = await simulate({ frames: () => ({ meters: 3 }) });
  assert.equal(near.inputs.length, 0);
});

test('cancel, timeout, delayed event logging and a missing receipt cannot leak another input', async () => {
  for (const event of ['model-request', 'model-return', 'model-decision']) {
    const r = await simulate({
      after: (e, { controller }) => {
        if (e.event === event) controller.abort();
      },
    });
    assert.equal(r.reason, 'cancelled');
    assert.equal(r.inputs.length, 0);
  }
  const log = await simulate({
    after: (e, { tick }) => {
      if (e.event === 'model-decision') tick(610);
    },
  });
  assert.equal(log.inputs.length, 0);
  assert.ok(log.stats.modelAccepted > 0);
  const timed = await simulate({
    patch: { timeoutMs: 1000 },
    choose: (_, c, { tick }) => {
      tick(1500);
      return forward;
    },
  });
  assert.equal(timed.reason, 'route-timeout');
  assert.equal(timed.inputs.length, 0);
  const uncertain = await simulate({
    move() {
      throw Error('lost receipt');
    },
  });
  assert.equal(uncertain.reason, 'input-uncertain');
  assert.equal(uncertain.mode, 'stop');
  assert.equal(uncertain.asked.length, 1);
  assert.equal(uncertain.stats.modelInputs, 0);
});

test('repeated pixels after motion do not count as progress, fresh images are required', async () => {
  const r = await simulate({ frames: () => ({ jpeg: jpeg(1) }) });
  assert.equal(r.reason, 'frozen-feedback');
  assert.equal(r.inputs.length, 1);
  assert.equal(r.asked.length, 1);
  assert.equal(r.stats.improvements, 0);
  const dim = await simulate({
    frames: (i) => (i === 1 ? { mode: 'waiting', reason: 'dimmed' } : i > 1 ? prompt : {}),
  });
  assert.equal(dim.inputs.length, 0);
  assert.equal(dim.reason, 'interaction-visible');
});

test('a purple companion segment preserves the confirmed goal, and enforces the move bound', async () => {
  const purple = { tone: 'purple', kind: 'companion' };
  const r = await simulate({ patch: { ...purple, limit: 3 }, frames: () => purple });
  assert.equal(r.reason, 'route-limit');
  assert.equal(r.inputs.length, 3);
  assert.equal(
    r.asked.every((a) => a.context.tone === 'purple'),
    true
  );
  assert.throws(() => segmentContext({ ...purple, phase: 'follow' }), /invalid-segment/);
  for (const extra of [
    { prompt: 'custom' },
    { blocked: 'F' },
    { tone: 'gold' },
    { meters: -1 },
    { phase: 'press' },
  ])
    assert.throws(() => segmentContext({ tone: 'blue', phase: 'follow', ...extra }), /invalid-segment/);
});

test('recordings cannot advance on a mismatching command or a modified JPEG', async () => {
  const rows = [frame, frame, { ...frame, ...prompt }, { ...frame, ...prompt }].map((signals, i) => ({
    signals,
    file: i,
    sha256: createHash('sha256').update(jpeg(i)).digest('hex'),
    ...(i === 1 && { action: forward }),
  }));
  const clip = { name: 'recording', navigation: intent, rows };
  const replay = (proposal, directional = false) =>
    replaySegment(clip, {
      load: jpeg,
      compare: () => 3,
      directional,
      decide: async (j, c, t, h, send) => {
        await send();
        return choices(proposal);
      },
    });
  const ok = await replay(forward);
  assert.deepEqual([ok.status, ok.matched, ok.exact], ['interaction-visible', 1, 1]);
  const short = await replay({ ...forward, ms: 165 });
  assert.deepEqual([short.status, short.matched, short.difference.sameDirection], ['diverged', 0, true]);
  const loose = await replay({ ...forward, ms: 165 }, true);
  assert.deepEqual([loose.status, loose.matched, loose.exact], ['interaction-visible', 1, 0]);
  const wrong = await replay(sidestep, true);
  assert.equal(wrong.status, 'diverged');
  assert.equal(wrong.matched, 0);
  clip.navigation = {...intent, inputMode:'continuous'};
  const straight = {kind:'drive',key:'W',start:0,ms:198,dx:0};
  assert.equal((await replay(straight)).status, 'diverged');
  const equivalent = await replay(straight,true);
  assert.equal(equivalent.simulatedReceipts,1);
  assert.equal(equivalent.exact,0);
  rows[1].action = straight;
  const drive = await replay(straight);
  assert.deepEqual([drive.status,drive.exact,drive.simulatedReceipts],['interaction-visible',1,1]);
  rows[1].action = {...straight,dx:40};
  assert.equal((await replay(straight,true)).status,'diverged');
  rows[0].sha256 = 'wrong';
  await assert.rejects(replay(forward), /invalid-clip/);
});

test('abort interrupts an outstanding inference, even if the model never resolves', async () => {
  let release;
  const r = await simulate({
    modify: (o, { controller }) => {
      o.decide = async (j, c, t, h, dispatch) => {
        await dispatch();
        queueMicrotask(() => controller.abort());
        return new Promise((resolve) => {
          release = resolve;
        });
      };
    },
  });
  assert.equal(r.mode, 'stop');
  assert.equal(r.reason, 'cancelled');
  assert.equal(r.stats.modelReturns, 0);
  release(choices(forward));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.inputs.length, 0);
});

test('a measured stairway can compete with an off-axis objective, never with a changed frame', async () => {
  const route = { x: 0.32, y: 0.17, passage: [47, 64] };
  const r = await simulate({ frames: (_, p, { inputs }) => (inputs.length ? prompt : route) });
  assert.equal(r.asked[0].context.phase, 'passage');
  assert.deepEqual(r.asked[0].context.passage, [47, 64]);
  assert.equal(r.inputs[0].action.key, 'W');
  const leftSpan = { ...route, passage: [24, 38] };
  for (const first of [route, leftSpan]) {
    const other = await simulate({ frames: (i) => (i ? leftSpan : first) });
    assert.equal(other.inputs.length, 0);
    assert.equal(other.reason, 'stalled');
  }
  const aim = await simulate({
    frames: (_, p, { inputs }) => (inputs.length ? prompt : { ...route, passage: [58, 75] }),
    choose: () => right,
  });
  assert.equal(aim.inputs[0].action.dx, right.dx);
  assert.throws(() => segmentContext({ tone: 'blue', phase: 'passage', passage: [89, 71] }));
  assert.throws(() => segmentContext({ tone: 'blue', phase: 'follow', passage: [50, 65] }));
});

test('one meter glitch or oscillating around a previous best never renews a stalled route', () => {
  const m = createSegmentMemory(0, 3000);
  const v = { ...frame, meters: 22 };
  m.plan(v, 0);
  for (const [i, d] of [2, 22, 22, 21, 22, 21, 22].entries()) {
    const e = m.feedback(v, forward, { ...frame, meters: d }, 9, (i + 1) * 300);
    assert.equal(e.progress, false);
  }
  assert.equal(m.best, 22);
  assert.ok(m.expired(3000));
});

test('the compass can confirm a long rim turn, with a finite rotation budget', () => {
  const m = createSegmentMemory(0, 3000);
  const view = (h) => ({ ...frame, x: 0.85, map: { heading: h } });
  m.plan(view(0), 0);
  let sum = 0;
  for (let n = 1; n <= 19; n++)
    sum += m.feedback(view((n - 1) * 10), right, view(n * 10), 34, n * 300).rotation;
  assert.equal(sum, 160);
  assert.ok(m.expired(7800));
});
