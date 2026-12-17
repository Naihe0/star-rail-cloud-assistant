import assert from 'node:assert/strict';
import test from 'node:test';
import { driveRoute } from '../native/route.mjs';
import { routeView } from '../native/route-view.mjs';
import { packHistory } from '../native/lumine/client.mjs';
import { readMinimap, angularError } from '../automation/minimap-heading.mjs';

const ids = { sessionId: 'account', cycleId: 'today', sceneId: 'test', kind: 'adventure' };
const intent = { ...ids, allowMovement: true, turnVerified: true, allowDetour: true };
const view = {
  ...ids,
  verified: true,
  covered: false,
  freeRoam: true,
  reversible: true,
  costFree: true,
  width: 1920,
  height: 1080,
  tone: 'blue',
  x: 0.5,
  y: 0.4,
  score: 0.87,
  prompt: false,
};
const jpg = (i) => Uint8Array.of(255, 216, i, 255, 217);
async function replay(steps, options = {}) {
  let t = 500,
    seq = 0;
  const inputs = [],
    events = [],
    inputProof = [];
  const result = await driveRoute({
    read: async (phase) => {
      const sample = steps[seq++];
      if (!sample) return { mode: 'agent', reason: 'no-more-evidence' };
      const capturedAt = t;
      t += 50;
      return { ...view, jpeg: jpg(seq), capturedAt, ...sample };
    },
    now: () => t,
    wait: async (ms) => {
      t += ms;
    },
    move: async (a, v) => {
      inputs.push(a);
      inputProof.push(v.jpeg[2]);
      t += a.ms ?? 50;
    },
    compare: async () => 3.5,
    record: (e) => events.push(e),
    ...options,
    intent: { ...intent, ...options.intent },
  });
  return { ...result, inputs, events, inputProof };
}
const prompt = { prompt: true };
const blank = () => ({});
test('travel requires verified unique observations and two fresh prompts, never sends F', async () => {
  const result = await replay([{}, {}, { meters: 4 }, prompt, prompt]);
  assert.equal(result.mode, 'done');
  assert.equal(result.reason, 'interaction-visible');
  assert.deepEqual(result.inputProof, [2, 3]);
  assert.deepEqual(result.inputs, [
    { kind: 'walk', key: 'W', ms: 198 },
    { kind: 'walk', key: 'W', ms: 132 },
  ]);
  assert.equal((await replay([prompt, {}])).reason, 'interaction-changed');
  assert.equal((await replay([prompt, prompt])).inputs.length, 0);
});
test('purple travel requires an explicit companion intent and matching frames', async () => {
  const purple = {kind:'companion', tone:'purple'};
  const ready = await replay([purple, purple, {...purple, ...prompt}, {...purple, ...prompt}], {intent:purple});
  assert.equal(ready.mode, 'done');
  assert.equal(ready.inputs.length, 1);
  const changed = await replay([purple, {...purple, tone:'blue'}], {intent:purple});
  assert.equal(changed.inputs.length, 0);
  assert.equal((await replay([], {intent:{tone:'purple'}})).reason, 'invalid-route');
});
test('account, cycle, mission, geometry, resources and overlays can veto any movement', async () => {
  for (const change of [
    { sessionId: 'new' },
    { cycleId: 'later' },
    { sceneId: 'elsewhere' },
    { kind: 'other' },
    { kind: 'main' },
    { tone: 'gold' },
    { verified: false },
    { costFree: false },
    { reversible: false },
    { covered: true },
    { width: 1750 },
    { freeRoam: false },
    { jpeg: [] },
    { prompt: undefined },
    { x: 0.8 },
    { via: 'green' },
  ]) {
    const r = await replay([{}, change]);
    assert.equal(r.inputs.length, 0, JSON.stringify(change));
    assert.equal(r.mode, 'agent');
  }
  for (const change of [
    { turnVerified: false },
    { allowMovement: false },
    { limit: 0 },
    { limit: 181 },
    { kind: 'story' },
  ]) {
    assert.equal((await replay([{}, {}], { intent: change })).reason, 'invalid-route');
  }
  const r = await replay([{}, {}, { mode: 'stop', reason: 'remoteLogin' }]);
  assert.equal(r.mode, 'stop');
  assert.equal(r.inputs.length, 1);
});
test('a stale post-input frame is read again and may not trigger another movement', async () => {
  const r = await replay([{}, {}, { capturedAt: 798 }, { capturedAt: 798 }, { capturedAt: 798 }]);
  assert.equal(r.reason, 'stale-frame');
  assert.equal(r.inputs.length, 1);
  assert.equal(r.stats.rechecks, 2);
  assert.equal(
    (await replay([{}, ...Array.from({ length: 4 }, () => ({ score: 0.1 }))])).reason,
    'lost-marker'
  );
});
test('repeated blocked movements allow only bounded sidesteps', async () => {
  const r = await replay([...Array.from({ length: 7 }, blank), prompt, prompt], {
    compare: async () => 0.08,
  });
  assert.equal(r.stats.escapes, 1);
  assert.deepEqual(
    r.inputs.map((a) => a.key),
    ['W', 'W', 'S', 'A', 'A']
  );
});
test('never infer a safe interaction from a distance alone', async () => {
  const r = await replay([{ meters: 1 }, { meters: 1 }, { meters: 1 }]);
  assert.equal(r.reason, 'near-marker');
  assert.equal(r.mode, 'agent');
  assert.equal(r.inputs.length, 0);
});
test('invalid local motion history is rejected before sending any model requests', () => {
  const good = { jpeg: jpg(1), value: { kind: 'look', dx: 90 } };
  assert.equal(packHistory([good])[0].jpeg, '/9gB/9k=');
  for (const h of [
    [good, good, good],
    [{ ...good, value: { kind: 'walk', key: 'F', ms: 99 } }],
    [{ ...good, value: { kind: 'wait' } }],
    [{ ...good, jpeg: Uint8Array.of(1, 2, 3, 4) }],
  ]) {
    assert.throws(() => packHistory(h), /invalid-motion-history/);
  }
  assert.throws(() => packHistory([good], 8_000_000));
});

test('forward strides require opt-in from the route and the verified scene and measured progress', async () => {
  const long = [30, 30, 29, 28, 26, 25].map((meters) => ({ meters, allowStride: true }));
  const r = await replay([...long, prompt, prompt], { intent: { allowStride: true } });
  assert.equal(r.stats.strides, 3);
  assert.deepEqual(
    r.inputs.slice(0, 3).map((a) => a.ms),
    [198, 198, 396]
  );
  assert.equal((await replay(long)).stats.strides, 0);
  for (const patch of [
    { allowStride: false },
    { meters: 6 },
    { score: 0.61 },
    { x: 0.549 },
    { meters: null },
  ]) {
    const steps = long.map((x) => ({ ...x, ...patch }));
    assert.equal((await replay(steps, { intent: { allowStride: true } })).stats.strides, 0);
  }
});
test('map guide follows a verified waypoint and stops there, with no interaction', async () => {
  const steps = [34, 34, 31, 24, 12, 9, 9].map((radius) => ({ via: 'green', radius, bearingError: 1 }));
  const r = await replay(steps, { intent: { via: 'green' } });
  assert.equal(r.mode, 'done');
  assert.equal(r.reason, 'waypoint-reached');
  assert.equal(r.inputs.length, 4);
  assert.equal(
    (await replay([{ ...steps[0], radius: undefined }], { intent: { via: 'green' } })).inputs.length,
    0
  );
  assert.equal(angularError(1, 355), 6);
  assert.equal(angularError(354, 2), -8);
  assert.equal(readMinimap({ width: 1280, height: 720, data: new Uint8Array(1280 * 720 * 4) }), undefined);
});

test('distant contacts need corroboration, suppress strides and never cause an F', async () => {
  const contact = { prompt: true, distantCheck: true, meters: 42, allowStride: true };
  const r = await replay(
    [
      contact,
      contact,
      contact,
      { ...contact, meters: 41 },
      { ...contact, meters: null },
      { prompt: true, distantCheck: true, meters: 3 },
      prompt,
    ],
    { intent: { allowStride: true } }
  );
  assert.equal(r.reason, 'interaction-visible');
  assert.equal(r.stats.strides, 0);
  assert.deepEqual(
    r.inputs.map((a) => a.key),
    ['W', 'W', 'W']
  );
  assert.equal((await replay([prompt, prompt])).inputs.length, 0);
  const near = { ...contact, meters: 3 };
  assert.equal((await replay([near, near])).inputs.length, 0);
});
test('geometry cannot grant movement through a modal or a login problem', () => {
  const q = { field: true, tone: 'blue' };
  const state = { evidence: { auth: 'ready', screenVerified: true, blocker: 'none', navigation: q } };
  const ui = { status: 'ready', readOnly: true, objects: [], covered: false };
  for (const auth of ['captcha', 'remoteLogin', 'expired']) {
    assert.equal(routeView({ evidence: { auth } }, null, null, null).mode, 'stop');
  }
  for (const kind of ['power_quote', 'modal_dialog', 'power_counter', 'reward_overlay', 'run_selector']) {
    assert.equal(routeView(state, null, null, { ...ui, objects: [{ kind }] }).mode, 'agent');
  }
});

test('an occluded 12 read as 2 prompts a stationary reread against the last plausible distance', async () => {
  const mk = (meters) => ({ meters });
  const r = await replay([mk(14), mk(14), mk(2), mk(12), prompt, prompt]);
  assert.equal(r.stats.rechecks, 2);
  assert.deepEqual(r.inputProof, [2, 4]);
  const bad = await replay([mk(14), mk(14), mk(2), mk(1), mk(2)]);
  assert.equal(bad.reason, 'distance-jump');
  assert.equal(bad.inputs.length, 1);
});

test('two fresh matching frames recover a dim HUD without replaying a plan', async () => {
  const dim = { mode: 'waiting', reason: 'dimmed' };
  const r = await replay([{}, {}, dim, dim, { x: 0.48 }, { x: 0.48 }, prompt, prompt]);
  assert.equal(r.stats.waitReads, 2);
  assert.ok(r.stats.waitMs >= 1200);
  assert.equal(r.reason, 'interaction-visible');
  assert.deepEqual(r.inputProof, [2, 6]);
  for (const step of [{ x: 0.71 }, { sessionId: 'other' }, { sceneId: 'another' }, { width: 1872 }]) {
    const a = await replay([{}, {}, dim, {}, step]);
    assert.equal(a.mode, 'agent');
    assert.equal(a.inputs.length, 1);
  }
  const revoked = await replay([{}, {}, dim, { mode: 'stop', reason: 'captcha' }]);
  assert.equal(revoked.mode, 'stop');
  assert.equal(revoked.inputs.length, 1);
  const frozen = { jpeg: jpg(2) };
  const stopped = await replay([{}, {}, frozen, frozen, frozen, frozen]);
  assert.equal(stopped.reason, 'frozen-feedback');
  assert.equal(stopped.inputs.length, 1);
  const stale = await replay([{}, {}, {}], {
    move() {
      throw Error('timeout');
    },
  });
  assert.equal(stale.reason, 'input-uncertain');
  assert.equal(stale.mode, 'agent');
});

test('one bad increase while moving forward cannot poison the next distance check', async () => {
  const r = await replay([63, 63, 67, 62, 61, 60].map((meters) => ({ meters })).concat(prompt, prompt));
  assert.equal(r.reason, 'interaction-visible');
  assert.deepEqual(r.inputProof, [2, 4, 5, 6]);
  const flat = Array.from({ length: 6 }, () => ({ meters: 38, allowStride: true }));
  assert.equal((await replay(flat, { intent: { allowStride: true } })).stats.strides, 0);
});

test('reroute once through a reviewed green landmark and reacquire the original quest', async () => {
  const green = { x: -3, y: 34, radius: 34 };
  const blocked = { allowGreenDetour: true, map: { heading: 90, green }, meters: 28 };
  const waypoint = { via: 'green', map: { heading: 87, green }, bearingError: 4, radius: 34 };
  const close = { ...waypoint, radius: 8 };
  const route = [
    blocked,
    blocked,
    blocked,
    blocked,
    blocked,
    waypoint,
    waypoint,
    close,
    close,
    {},
    {},
    prompt,
    prompt,
  ];
  const r = await replay(route, { intent: { allowGreenDetour: true }, compare: async () => 0.18 });
  assert.equal(r.stats.waypoints, 1);
  assert.equal(r.reason, 'interaction-visible');
  assert.deepEqual(r.inputProof, [2, 3, 7, 11]);
  const no = await replay(route, { compare: async () => 0.18 });
  assert.equal(no.stats.waypoints, 0);
  assert.ok(!no.events.some((x) => x.event === 'reroute'));
});

test('a reviewed minimap path can sidestep, turn a corner and return to the world marker', async () => {
  const leg = (radius, bearingError) => ({
    via: 'pin',
    radius,
    bearingError,
    x: bearingError === 0 ? 0.5 : 0.13,
  });
  const first = leg(25, -90),
    next = leg(24, 0);
  const r = await replay(
    [first, first, leg(4, -78), leg(4, -78), next, next, leg(4, 0), leg(4, 0), {}, {}, prompt, prompt],
    {
      intent: {
        waypoints: [
          [-20, 20],
          [-10, 0],
        ],
      },
    }
  );
  assert.equal(r.reason, 'interaction-visible');
  assert.equal(r.stats.waypoints, 2);
  assert.deepEqual(
    r.inputs.map((a) => a.key),
    ['A', 'W', 'W']
  );
  assert.deepEqual(r.inputProof, [2, 6, 10]);
  for (const waypoints of [[], [,], [[0]], [[16, 50]], [[3, '4']], [[0, ,]], null]) {
    assert.equal((await replay([first, first], { intent: { waypoints } })).reason, 'invalid-waypoints');
  }
});

test('extended turns need independent yaw progress and a finite budget', async () => {
  const spin = Array.from({ length: 21 }, (_, i) => ({ x: 0.85, map: { heading: (340 + 6 * i) % 360 } }));
  const r = await replay([...spin, prompt, prompt]);
  assert.equal(r.reason, 'interaction-visible');
  assert.equal(r.stats.turns, 20);
  assert.equal((await replay(spin.map(() => ({ x: 0.85 })))).reason, 'turn-limit');
  const reverse = spin.map((v, i) => ({ ...v, map: { heading: 260 - 6 * i } }));
  assert.equal((await replay(reverse)).reason, 'turn-limit');
});
test('slow optical flow forces a fresh lock before moving', async () => {
  let t = 0,
    i = 0,
    slowed = false;
  const proof = [];
  const r = await driveRoute({
    intent,
    now: () => t,
    wait: async (ms) => {
      t += ms;
    },
    read: async () => {
      const capturedAt = t;
      t += 60;
      i++;
      return { ...view, jpeg: jpg(i), prompt: i >= 5, capturedAt };
    },
    compare: async () => {
      if (!slowed) t += 480;
      slowed = true;
      return 4;
    },
    move: async (a, v) => {
      proof.push(v.jpeg[2]);
      t += 150;
    },
  });
  assert.equal(r.reason, 'interaction-visible');
  assert.deepEqual(proof, [2, 4]);
});

test('stop walking when a down arrow replaces a near-centred quest caption', async () => {
  const rim = { x: 0.475, y: 0.877 };
  const result = await replay([
    { meters: 19, y: 0.79 },
    { meters: 19, y: 0.79 },
    { meters: 17, y: 0.81 },
    rim,
    rim,
  ]);
  assert.equal(result.reason, 'lower-rim-marker');
  assert.equal(result.inputs.length, 2);
  assert.equal((await replay([rim, rim])).inputs.length, 0);
  const recovered = await replay([{}, {}, rim, { meters: 8 }, prompt, prompt]);
  assert.deepEqual(recovered.inputProof, [2, 4]);
});
test('network waits count even if a new scene or a deadline interrupts them', async () => {
  const dim = { mode: 'waiting', reason: 'dimmed' };
  const r = await replay([dim, dim, { mode: 'agent', reason: 'unverified-field' }]);
  assert.equal(r.inputs.length, 0);
  assert.ok(r.stats.waitMs >= 1200 && r.stats.waitMs <= r.stats.elapsedMs);
  const timeout = await replay([dim, dim, dim], { intent: { timeoutMs: 1000 } });
  assert.equal(timeout.reason, 'route-timeout');
  assert.ok(timeout.stats.waitMs >= 1000);
});

test('leave only the reviewed starting conversation and stop on a new or nearby one', async () => {
  const original = { prompt: true, distantCheck: true, initialPrompt: true, x: 0.15 };
  const next = { ...original, initialPrompt: false, x: 0.5 };
  const opts = { intent: { leaveInitialPrompt: true } };
  const r = await replay([original, original, original, { ...original, x: 0.205 }, next, next], opts);
  assert.equal(r.reason, 'interaction-visible');
  assert.equal(r.inputs.length, 1);
  assert.equal(r.inputs[0].kind, 'look');
  assert.equal((await replay([original, original])).inputs.length, 0);
  const close = { ...original, meters: 3 };
  assert.equal((await replay([close, close], opts)).inputs.length, 0);
  const repeated = await replay(
    Array.from({ length: 18 }, () => ({ ...original, x: 0.5 })),
    opts
  );
  assert.equal(repeated.inputs.length, 6);
});

test('a reviewed exit from a corner still needs new evidence for each step', async () => {
  const opts = { intent: { clearance: { key: 'A', steps: 3 } } };
  const r = await replay([{}, {}, {}, {}, {}, prompt, prompt], opts);
  assert.deepEqual(
    r.inputs.map((x) => x.key),
    ['A', 'A', 'A', 'W']
  );
  assert.deepEqual(r.inputProof, [2, 3, 4, 5]);
  assert.equal((await replay([{}, {}, { meters: 3 }], opts)).reason, 'clearance-near-goal');
  assert.equal((await replay([{}, {}, prompt, prompt], opts)).inputs.length, 1);
  for (const clearance of [
    null,
    {},
    { key: 'A', steps: 7 },
    { key: 'W', steps: 2 },
    { key: 'F', steps: 1 },
  ]) {
    assert.equal((await replay([{}, {}], { intent: { clearance } })).reason, 'invalid-clearance');
  }
});

test('a projected map icon authorizes orientation only, and cannot become a distance', async () => {
  const face = (bearingError) => ({
    via: 'bearing',
    radius: 55,
    bearingError,
    x: 0.5 + Math.min(0.37, bearingError / 106),
  });
  const opts = { intent: { facePin: true } };
  const rows = [65, 65, 42, 19, 9, 9].map(face);
  const r = await replay([...rows, {}, {}, prompt, prompt], opts);
  assert.deepEqual(
    r.inputs.map((a) => a.kind),
    ['look', 'look', 'look', 'walk']
  );
  assert.equal(r.stats.orientations, 1);
  assert.equal(r.stats.waypoints, 0);
  const missing = await replay([...rows, ...Array.from({ length: 5 }, () => ({ score: 0 }))], opts);
  assert.equal(missing.reason, 'lost-marker');
  assert.ok(missing.inputs.every((a) => a.kind === 'look'));
  assert.equal((await replay(rows, { intent: { facePin: true, waypoints: [[1, 1]] } })).inputs.length, 0);
});

test('clear a visible corner while tracking a rim icon and then reacquire the world objective', async () => {
  const pin = { via: 'clearance', radius: 55, bearingError: 150, x: 0.035, y: 0.16 };
  const opts = { intent: { clearance: { key: 'A', steps: 2, pinCentre: [44, 125] } } };
  const short = await replay([pin, pin, pin, pin, pin], { intent: { ...opts.intent, limit: 2 } });
  assert.equal(short.reason, 'clearance-finished');
  assert.equal(short.stats.observations, 5);
  assert.deepEqual(
    short.inputs.map((v) => v.key),
    ['A', 'A']
  );
  const r = await replay([pin, pin, pin, pin, pin, {}, {}, prompt, prompt], opts);
  assert.deepEqual(
    r.inputs.map((x) => x.key),
    ['A', 'A', 'W']
  );
  assert.equal(r.stats.waypoints, 0);
  const missing = await replay([pin, pin, ...Array.from({ length: 4 }, () => ({ ambiguous: true }))], opts);
  assert.equal(missing.inputs.length, 1);
  assert.equal(missing.reason, 'uncertain-map');
  const interrupted = await replay([pin, pin, { mode: 'waiting', reason: 'dimmed' }, pin, pin], opts);
  assert.equal(interrupted.inputs.length, 1);
  assert.equal(interrupted.reason, 'clearance-finished');
});

test('reread a lone low digit against two anchors before accepting a correction', async () => {
  const readings = [10, 10, 9, null, 5, 7, 7].map((meters) => ({ meters }));
  const r = await replay([...readings, prompt, prompt]);
  assert.equal(r.reason, 'interaction-visible');
  assert.equal(r.stats.meterRepairs, 1);
  assert.deepEqual(r.inputProof, [2, 3, 4, 5, 7]);
  const rise = await replay([10, 10, 9, 8, 10, 10, 10].map((meters) => ({ meters })));
  assert.equal(rise.reason, 'distance-jump');
  assert.equal(rise.stats.meterRepairs, 0);
});

test('reviewed corridor length is finite, walks only and stops on missing motion or a prompt', async () => {
  const v = { corridorSteps: 3, x: undefined, y: undefined, score: undefined };
  const opts = { intent: { corridorSteps: 3, limit: 3 } };
  const steps = Array(5).fill(v);
  const r = await replay(steps, opts);
  assert.equal(r.reason, 'corridor-complete');
  assert.deepEqual(r.inputProof, [2, 3, 4]);
  assert.ok(r.inputs.every((a) => a.key === 'W' && a.ms === 198));
  for (const change of [
    { corridorSteps: 4 },
    { tone: 'gold' },
    { covered: true },
    { ambiguous: true },
    { freeRoam: false },
    { kind: 'other' },
    { mode: 'waiting', reason: 'dimmed' },
  ]) {
    const short = await replay([v, v, { ...v, ...change }, v, v], opts);
    assert.equal(short.inputs.length, 1);
  }
  for (const px of [0.01, NaN, null, 81]) {
    const short = await replay(steps, { ...opts, compare: async () => px });
    assert.equal(short.inputs.length, 1);
    assert.equal(short.reason, 'corridor-motion');
  }
  assert.equal((await replay([v, v, prompt, prompt], opts)).inputs.length, 1);
  assert.equal((await replay(steps, { intent: { corridorSteps: 21 } })).inputs.length, 0);
  assert.equal(
    (await replay(steps, { intent: { corridorSteps: 3, ignoreDistantPrompts: true } })).inputs.length,
    0
  );
});

test('delayed corridor motion needs a second observation, never a second walk', async () => {
  const v = { corridorSteps: 1 };
  let i = 0;
  const r = await replay([v, v, v, v], {
    intent: { corridorSteps: 1, limit: 1 },
    compare: async () => [0.77, 2.02][i++],
  });
  assert.equal(r.reason, 'corridor-complete');
  assert.equal(r.inputs.length, 1);
  assert.equal(r.stats.rechecks, 1);
});

test('a reviewed camera sweep stops when a marker returns and must reacquire it before moving', async () => {
  const intent = { sweep: -6 };
  const turn = { sweep: -6, x: undefined, y: undefined };
  const r = await replay([turn, turn, turn, { ...turn, acquired: true }, {}, {}, prompt, prompt], { intent });
  assert.equal(r.reason, 'interaction-visible');
  assert.deepEqual(
    r.inputs.map((a) => a.dx ?? a.key),
    [-106, -106, 'W']
  );
  assert.deepEqual(r.inputProof, [2, 3, 6]);
  assert.equal(
    (await replay([turn, turn, turn, turn], { intent, compare: async () => 0 })).reason,
    'sweep-motion'
  );
  let attempt = 0;
  const retry = await replay([turn, turn, turn, { ...turn, acquired: true }, {}, {}, prompt, prompt], {
    intent,
    compare: async () => [null, 12][attempt++],
  });
  assert.equal(retry.reason, 'interaction-visible');
  assert.deepEqual(
    retry.inputs.map((a) => a.dx ?? a.key),
    [-106, 'W']
  );
  assert.equal(
    (await replay([turn, turn, turn, prompt, prompt], { intent, compare: async () => null })).inputs.length,
    1
  );
  assert.equal((await replay([turn, prompt, prompt], { intent })).stats.inputs, 0);
  assert.equal((await replay([turn, { ...turn, ambiguous: true }], { intent })).stats.inputs, 0);
  for (const change of [
    { sweep: 0 },
    { sweep: 11 },
    { limit: 1 },
    { selectedMarker: [0.2, 0.6] },
    { corridorSteps: 1 },
    { ignoreDistantPrompts: true },
    { clearance: { key: 'S', steps: 2 } },
    { facePin: true },
  ]) {
    assert.equal((await replay([], { intent: { ...intent, ...change } })).reason, 'invalid-sweep');
  }
  const budget = await replay([turn, turn, ...Array(6).fill(turn)], { intent: { ...intent, limit: 6 } });
  assert.equal(budget.reason, 'sweep-complete');
  assert.equal(budget.stats.walks, 0);
});

test('an adjacent wrong interaction permits only the reviewed sidestep and stops on a name change', async () => {
  const v = { prompt: true, distantCheck: true, initialPrompt: true, meters: 4 };
  const intent = {
    clearance: { steps: 4, key: 'A' },
    passNearPrompt: true,
    ignoreDistantPrompts: true,
    selectedMarker: [0.45, 0.2],
    leaveInitialPrompt: true,
  };
  const other = { ...v, initialPrompt: false };
  const r = await replay([...Array(4).fill(v), other, other], { intent });
  assert.equal(r.reason, 'interaction-visible');
  assert.ok(r.inputs.length > 0);
  assert.ok(r.inputs.every((a) => a.key === 'A'));
  assert.equal((await replay([v, v], { intent: { ...intent, passNearPrompt: false } })).inputs.length, 0);
  for (const change of [
    { clearance: undefined },
    { clearance: { key: 'W', steps: 2 } },
    { leaveInitialPrompt: false },
    { selectedMarker: undefined },
    { ignoreDistantPrompts: false },
    { clearance: { steps: 6, key: 'S' } },
  ]) {
    assert.equal((await replay([], { intent: { ...intent, ...change } })).reason, 'invalid-clearance');
  }
});

test('a reviewed stand-off distance hands off at a photo spot without taking a picture', async () => {
  const opts = { intent: { stopDistance: 8 } };
  const r = await replay([{ meters: 9 }, { meters: 9 }, { meters: 8 }, { meters: 8 }], opts);
  assert.equal(r.reason, 'near-marker');
  assert.equal(r.inputs.length, 1);
  assert.equal(r.mode, 'agent');
  assert.equal((await replay([{ meters: 8 }, { meters: 8 }, {}], opts)).reason, 'check-distance');
  for (const stopDistance of [0, 2.5, 16, '10'])
    assert.equal((await replay([], { intent: { stopDistance } })).reason, 'invalid-stop-distance');
});

test('lost optical flow during the first transition is checked once from the same original frame', async () => {
  const v = { corridorSteps: 1 };
  const pairs = [];
  const r = await replay([v, v, v, v], {
    intent: { corridorSteps: 1, limit: 1 },
    compare: async (a, b) => {
      pairs.push([a[2], b[2]]);
      return pairs.length === 1 ? null : 2;
    },
  });
  assert.equal(r.reason, 'corridor-complete');
  assert.deepEqual(pairs, [
    [2, 3],
    [2, 4],
  ]);
  assert.equal(r.inputs.length, 1);
});

test('the rule controller never requests model suggestions while escaping', async () => {
  const r = await replay([...Array.from({ length: 5 }, blank), prompt, prompt], {
    compare: async () => 0,
    advise: () => assert.fail('retired mode'),
  });
  assert.ok(!r.events.some(e => e.event.startsWith('model-')));
  assert.deepEqual(
    r.inputs.map((a) => a.key),
    ['W', 'W', 'S']
  );
});

test('a reviewed map pin can guide a short step away from the same bystander but never advance through a changed prompt', async () => {
  const v = {
    prompt: true,
    distantCheck: true,
    initialPrompt: true,
    via: 'clearance',
    x: 0.073,
    y: 0.14,
    radius: 27,
    bearingError: 137,
  };
  const intent = {
    clearance: { steps: 3, key: 'D', pinCentre: [72, 118] },
    passNearPrompt: true,
    leaveInitialPrompt: true,
    ignoreDistantPrompts: true,
  };
  const changed = { ...v, initialPrompt: false };
  const r = await replay([v, v, v, v, changed, changed], { intent });
  assert.equal(r.reason, 'interaction-visible');
  assert.deepEqual(
    r.inputs.map((a) => a.key),
    ['D', 'D']
  );
  for (const patch of [{ radius: 20 }, { initialPrompt: false }, { distantCheck: false }]) {
    const bad = { ...v, ...patch };
    assert.equal((await replay([bad, bad], { intent })).inputs.length, 0);
  }
  const full = await replay(Array(8).fill(v), { intent });
  assert.equal(full.reason, 'interaction-visible');
  assert.deepEqual(
    full.inputs.map((a) => a.key),
    ['D', 'D', 'D']
  );
});

test('a failed sidestep with stationary distance and moving foreground avoids a second detour', async () => {
  const still = { meters: 39 };
  const leading = Array.from({ length: 9 }, () => still);
  const prepare = () => {
    let n = 0;
    return { compare: async () => (++n <= 2 ? 0.04 : 8.7) };
  };
  const r = await replay([...leading, still, {}, still, {}, still, still, still, still], prepare());
  assert.equal(r.reason, 'blocked');
  assert.equal(r.stats.escapes, 1);
  assert.equal(r.events.at(-1).event, 'plateau');
  assert.equal(r.events.at(-1).steps, 7);
  const moved = await replay(
    [...leading, still, {}, still, {}, still, still, { meters: 38 }, prompt, prompt],
    prepare()
  );
  assert.equal(moved.reason, 'interaction-visible');
  const auth = await replay(
    [...leading, still, {}, still, {}, still, still, still, { mode: 'stop', reason: 'captcha' }],
    prepare()
  );
  assert.equal(auth.mode, 'stop');
  assert.equal(auth.reason, 'captcha');
});
test('the horizontal pan fallback is requested only immediately after a reviewed sweep', async () => {
  const seen = [];
  const opts = {
    compare: async (a, b, d) => {
      seen.push(d);
      return 32;
    },
  };
  const sweep = { sweep: -2 };
  const result = await replay([sweep, sweep, sweep, sweep], { ...opts, intent: { sweep: -2, limit: 2 } });
  assert.equal(result.reason, 'sweep-complete');
  assert.deepEqual(seen, [-1, -1]);
  await replay([{}, {}, {}, prompt, prompt], opts);
  assert.equal(seen.at(-1), undefined);
});
