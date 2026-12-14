import assert from 'node:assert/strict';
import test from 'node:test';
import { runUniverseNavigation } from './universe-navigation.mjs';

const door = (x, size) => ({ scene: 'room', target: { x, y: 0.35, size, kind: 'door' } });
const atDoor = { scene: 'room', prompt: 'door' };
const routes = { scene: 'choice', uiKind: 'route' };

function harness(scenes, options = {}) {
  let clock = 1_000, index = 0;
  const inputs = [];
  return { inputs, run: (overrides = {}) => runUniverseNavigation({
    goal: 'door',
    now: () => clock,
    wait: async ms => { clock += ms; },
    observe: async () => ({ jpeg: scenes[Math.min(index++, scenes.length - 1)],
      auth: 'ready', blocker: 'none', capturedAt: clock, ...options }),
    inspect: jpeg => jpeg,
    press: async (key, ms) => { inputs.push(key); clock += ms; },
    ...overrides,
  }) };
}

test('steers from target evidence, waits for stream progress and opens a verified door once', async () => {
  const h = harness([door(0.29, 0.08), door(0.29, 0.08), door(0.51, 0.08),
    door(0.50, 0.16), atDoor, atDoor, { scene: 'other' }, routes]);
  const result = await h.run();
  assert.equal(result.mode, 'arrived');
  assert.equal(result.reason, 'choice-after-interaction');
  assert.deepEqual(h.inputs, ['a', 'w', 'w', 'f']);
  assert.equal(result.stats.observations, 8);
  assert.equal(result.stats.moves, 3);
  assert.equal(result.stats.interactions, 1);
  assert.deepEqual(result.trace.filter(s => s.action).map(s => s.action), h.inputs);
});

test('continuous travel uses longer corrections only for a distant doorway', async () => {
  const h = harness([door(.61, .2), door(.55, .19), door(.57, .34), door(.51, .37), atDoor, atDoor, routes]);
  const result = await h.run({ continuous: true });
  assert.equal(result.mode, 'arrived');
  assert.deepEqual(h.inputs, ['d', 'w', 'd', 'w', 'f']);
  assert.deepEqual(result.trace.filter(e => e.action === 'd').map(e => e.durationMs), [399, 163]);
});

test('a short step at a near door requires persistent growth at the same location', async () => {
  const near = door(.529, .651), closer = door(.529, .670);
  const h = harness([near, near, near, closer, closer, atDoor, atDoor, routes]);
  assert.equal((await h.run({ continuous: true })).mode, 'arrived');
  assert.deepEqual(h.inputs, ['w', 'w', 'f']);
  const shifted = harness([near, near, near, closer, door(.506, .670), atDoor, atDoor, routes]);
  await shifted.run({ continuous: true });
  assert.deepEqual(shifted.inputs, ['w', 'f']);
});

test('a near door crossing the centre after a strafe needs a settled frame', async () => {
  const h = harness([door(.442, .398), door(.523, .392), door(.582, .4), door(.50, .4), atDoor, atDoor, routes]);
  const result = await h.run({ continuous: true });
  assert.equal(result.trace[1].waiting, 'settle-door');
  assert.equal(result.trace[2].action, undefined);
  assert.equal(result.trace[3].action, 'w');
  assert.deepEqual(h.inputs, ['a', 'w', 'f']);
});

test('waits for the last lateral frame at an open doorway before taking one short step', async () => {
  const h = harness([door(.422,.658), door(.444,.651), door(.568,.664), door(.568,.664),
    atDoor, atDoor, routes]);
  const result = await h.run({ continuous: true });
  assert.equal(result.mode, 'arrived');
  assert.deepEqual(h.inputs, ['a', 'w', 'f']);
  assert.equal(result.trace[1].waiting, 'settle-door');
  assert.equal(result.trace[2].waiting, 'settle-door');
  assert.equal(result.trace[3].durationMs, 200);
});

test('late forward movement during a strafe waits for a settled doorway', async () => {
  const h = harness([door(.422, .354), door(.374, .582), door(.423, .582), door(.423, .582),
    door(.5, .582), atDoor, atDoor, routes]);
  const result = await h.run({ continuous: true });
  assert.equal(result.mode, 'arrived');
  assert.deepEqual(h.inputs, ['a', 'a', 'w', 'f']);
  assert.equal(result.trace[2].action, undefined);
  assert.equal(result.trace[3].action, 'a');
});

test('accepts a directly recognized event prompt and never selects the event option', async () => {
  const prompt = { scene: 'room', prompt: 'event' };
  const h = harness([prompt, prompt, { scene: 'choice', uiKind: 'eventChoice' }]);
  const result = await h.run({ goal: 'event' });
  assert.equal(result.mode, 'arrived');
  assert.ok(result.trace[1].capturedAt - result.trace[0].capturedAt >= 650);
  assert.deepEqual(h.inputs, ['f']);
  const choice = harness([routes]);
  assert.equal((await choice.run()).reason, 'choice');
  assert.deepEqual(choice.inputs, []);
});

test('corrects a small lateral offset and uses placard-specific near-target steps', async () => {
  const event = (x, size) => ({ scene: 'room', target: { x, y: 0.35, size, kind: 'event' } });
  const prompt = { scene: 'room', prompt: 'event' };
  const h = harness([event(0.565, 0.082), event(0.51, 0.082), event(0.50, 0.10),
    event(0.50, 0.14), event(0.50, 0.22), prompt, prompt, { scene: 'choice', uiKind: 'eventChoice' }]);
  const r = await h.run({ goal: 'event' });
  assert.equal(r.mode, 'arrived');
  assert.deepEqual(h.inputs, ['d', 'w', 'w', 'w', 'w', 'f']);
  assert.deepEqual(r.trace.filter(e => e.action === 'w').map(e => e.durationMs), [800, 380, 225, 150]);
  const lastWalk = r.trace.find(e => e.durationMs === 150);
  const inter = r.trace.find(e => e.action === 'f');
  assert.ok(inter.capturedAt - lastWalk.capturedAt - lastWalk.durationMs >= 1300);
});

test('replays six stationary whole-door detections from run 06 and probes exactly once', async () => {
  const target = { scene: 'room', target: { x: 0.53361, y: 0.29894, size: 0.30273 } };
  const h = harness([...Array(6).fill(target), door(0.52, 0.40), door(0.51, 0.59), atDoor, atDoor, routes]);
  const result = await h.run();
  assert.equal(result.mode, 'arrived');
  assert.equal(result.stats.probes, 1);
  assert.deepEqual(result.trace.filter(e => e.action === 'w').map(e => e.durationMs), [600, 300, 350, 200]);
  assert.equal(result.trace[5].probe, true);

  const wall = harness([target]);
  const blocked = await wall.run();
  assert.equal(blocked.reason, 'no-progress');
  assert.equal(blocked.stats.probes, 1);
  assert.deepEqual(wall.inputs, ['w', 'w']);
});

test('gym whole-frame distances allow a longer approach, while repeated scales send no input', async () => {
  const placard = (size, y = 0.32) => ({ scene: 'room',
    target: { x: 0.54, y, size, scaleBasis: 'gym-full-frame' } });
  const prompt = { scene: 'room', prompt: 'event' };
  const scene = { scene: 'choice', uiKind: 'eventChoice' };
  // The far and middle sizes are from the gym range check. Five delayed,
  // bouncing frames are deliberately interleaved before the gain in scale.
  const h = harness([placard(0.15048), ...Array(5).fill(placard(0.15048, 0.34)),
    placard(0.18763), placard(0.26), placard(0.36), prompt, prompt, scene]);
  const r = await h.run({ goal: 'event' });
  assert.equal(r.mode, 'arrived');
  assert.deepEqual(r.trace.filter(e => e.action === 'w').map(e => e.durationMs), [850, 500, 275, 150]);
  assert.ok(r.trace.slice(1, 6).every(e => !e.action));
  assert.deepEqual(h.inputs, ['w', 'w', 'w', 'w', 'f']);
  const stalled = harness([placard(0.15), placard(0.15, 0.34)]);
  assert.equal((await stalled.run({ goal: 'event' })).reason, 'no-progress');
  assert.deepEqual(stalled.inputs, ['w']);
  const changed = harness([placard(0.15), { scene: 'room', target: { x: 0.54, y: 0.34, size: 0.19 } }]);
  assert.equal((await changed.run({ goal: 'event' })).reason, 'target-layout-changed');
  assert.deepEqual(changed.inputs, ['w']);
});

const gold = (x, size) => ({ scene: 'room', roomKind: 'gymOccurrence',
  target: { kind: 'goldEvent', scaleBasis: 'gym-full-frame', x, y: 0.35, size } });
const atGold = { scene: 'room', roomKind: 'gymOccurrence', prompt: 'goldEvent' };
const goldChoice = { scene: 'choice', uiKind: 'goldEventChoice' };

test('navigates to the selected gold placard, checking each sidestep and handing off the result', async () => {
  const middle = gold(0.51, 0.18);
  const h = harness([gold(0.73, 0.13), middle, ...Array(7).fill(middle),
    gold(0.45, 0.18), gold(0.44, 0.205), gold(0.49, 0.206), atGold, atGold, goldChoice]);
  const r = await h.run({ goal: 'goldEvent' });
  assert.equal(r.mode, 'arrived');
  assert.deepEqual(h.inputs, ['d', 'w', 'd', 'w', 'a', 'w', 'f']);
  assert.deepEqual(r.trace.filter(row => row.recovery).map(row => row.recovery), ['sidestep', 'pass-obstacle']);
  assert.equal(r.stats.detours, 1);
  assert.equal(r.stats.interactions, 1);
});

test('gold target loss, failed sidestep or purple interaction never advances a gold route', async () => {
  const mid = gold(0.5, 0.16);
  const lost = harness([mid, { scene:'room', roomKind:'gymOccurrence', target:null }]);
  assert.equal((await lost.run({ goal:'goldEvent' })).reason, 'missing-target');
  assert.deepEqual(lost.inputs, ['w']);
  const blocked = harness([mid]);
  assert.equal((await blocked.run({ goal:'goldEvent' })).reason, 'no-progress');
  assert.deepEqual(blocked.inputs, ['w','d']);
  const wrong = harness([{...atGold, prompt:'event'}]);
  assert.equal((await wrong.run({ goal:'goldEvent' })).reason, 'other-prompt');
  assert.deepEqual(wrong.inputs, []);
  const unrelated = harness([atGold, atGold, {scene:'choice', uiKind:'blessing'}]);
  assert.equal((await unrelated.run({ goal:'goldEvent' })).reason, 'unexpected-choice-after-interaction');
  assert.deepEqual(unrelated.inputs, ['f']);
});

test('accepts small lateral progress in the live 03/04 gold approaches after it settles on two frames', async () => {
  const h = harness([gold(0.579,0.123), gold(0.57,0.122), gold(0.571,0.123),
    gold(0.565,0.12), gold(0.565,0.12), gold(0.52,0.125), atGold, atGold, goldChoice]);
  const r = await h.run({ goal:'goldEvent' });
  assert.equal(r.mode,'arrived');
  assert.ok(r.trace.filter(v => v.action === 'd').every(v => v.durationMs >= 310));
  assert.deepEqual(h.inputs, ['d','d','d','w','f']);
});

test('waits for the specific gold event result after a common Occurrence splash', async () => {
  const generic = { scene:'choice', uiKind:'eventChoice' };
  const h = harness([atGold, atGold, generic, generic, goldChoice]);
  assert.equal((await h.run({ goal:'goldEvent' })).mode, 'arrived');
  assert.deepEqual(h.inputs, ['f']);
  const stuck = harness([atGold, atGold, generic]);
  assert.equal((await stuck.run({ goal:'goldEvent' })).reason, 'unconfirmed-interaction');
  assert.deepEqual(stuck.inputs, ['f']);
});

test('exit 12 accepts the positive door shift only after two settled fresh readings', async () => {
  const h = harness([door(0.574,0.224), door(0.566,0.224), door(0.567,0.224),
    door(0.525,0.224), atDoor, atDoor, routes]);
  const r = await h.run();
  assert.equal(r.mode, 'arrived');
  assert.deepEqual(h.inputs,['d','d','w','f']);
  assert.equal(r.trace[1].action, undefined);
});

test('wealth room chest requires its own target, prompt and receipt; other devices never count', async () => {
  const chest = size => ({ scene:'room', roomKind:'wealth',
    target:{ kind:'wealthChest', scaleBasis:'wealth-chest', x:0.49, y:0.43, size } });
  const prompt = {scene:'room', roomKind:'wealth', prompt:'wealthChest'};
  const receipt = {scene:'choice', uiKind:'wealthChestReward'};
  const run = harness([chest(0.12), chest(0.159), chest(0.27), prompt, prompt, receipt]);
  const result = await run.run({goal:'wealthChest'});
  assert.deepEqual(run.inputs, ['w','w','w','f']);
  assert.equal(result.mode,'arrived');
  for (const view of [atGold, {...chest(0.19), roomKind:'gymOccurrence'},
    {...prompt, roomKind:undefined}, {...prompt, prompt:'wealthMachine'}]) {
    const wrong = harness([view]);
    assert.equal((await wrong.run({goal:'wealthChest'})).mode,'agent');
    assert.deepEqual(wrong.inputs, []);
  }
  const noReceipt = harness([prompt,prompt,goldChoice]);
  assert.equal((await noReceipt.run({goal:'wealthChest'})).reason,'unexpected-choice-after-interaction');
  assert.deepEqual(noReceipt.inputs, ['f']);
});

test('wealth spawn waits through long character-idle occlusion without moving and then reacquires the chest', async () => {
  const hidden = {scene:'room', roomKind:'wealth', target:null};
  const chest = { ...hidden, target:{kind:'wealthChest', scaleBasis:'wealth-chest', x:0.5,y:0.43,size:0.16} };
  const at = {scene:'room',roomKind:'wealth',prompt:'wealthChest'};
  const run = harness([...Array(18).fill(hidden),chest,at,at,{scene:'choice',uiKind:'wealthChestReward'}]);
  const result = await run.run({goal:'wealthChest'});
  assert.equal(result.mode,'arrived');
  assert.ok(result.trace.slice(0,18).every(v => !v.action && v.waiting === 'reacquire-target'));
  assert.deepEqual(run.inputs,['w','f']);
  const hiddenForever = harness([hidden]);
  const timeout = await hiddenForever.run({goal:'wealthChest'});
  assert.equal(timeout.reason,'missing-target');
  assert.equal(timeout.stats.elapsedMs,8000);
  assert.deepEqual(hiddenForever.inputs,[]);
});

test('wealth approach waits on a missing HUD anchor before the named F appears', async () => {
  const chest = { scene:'room', roomKind:'wealth',
    target:{ kind:'wealthChest', scaleBasis:'wealth-chest', x:0.50, y:0.51, size:0.261 } };
  const hudGap = {scene:'other'};
  const at = {scene:'room', roomKind:'wealth', prompt:'wealthChest'};
  const h = harness([chest,hudGap,hudGap,{scene:'other',uiKind:'unverifiedWealthInteraction'},
    at,at,{scene:'choice',uiKind:'wealthChestReward'}]);
  const r = await h.run({goal:'wealthChest'});
  assert.equal(r.mode,'arrived');
  assert.deepEqual(h.inputs,['w','f']);
  assert.equal(r.trace[1].waiting,'recheck-wealth-room');
  const unknown = harness([chest,hudGap]);
  assert.equal((await unknown.run({goal:'wealthChest'})).reason,'unrecognized-room');
  assert.deepEqual(unknown.inputs,['w']);
});

const machine = (x,size) => ({kind:'wealthMachine',scaleBasis:'wealth-machine',x,y:0.40,size});
const wealthDoor = (x,size) => ({kind:'wealthDoor',x,y:0.40,size});
const wealthView = (target, prompt = null, blockingMachine = null) =>
  ({scene:'room',roomKind:'wealth',target,prompt,blockingMachine});

test('approaches the wealth machine, presses its F once and leaves a price or reward choice untouched', async () => {
  const m = wealthView(null,'wealthMachine');
  const offer = {scene:'choice',uiKind:'wealthMachineOffer'};
  const h = harness([wealthView(machine(0.50,0.14)), wealthView(machine(0.5,0.22)),
    wealthView(machine(0.50,0.31)),m,m,offer]);
  const r = await h.run({goal:'wealthMachine'});
  assert.equal(r.mode,'arrived');
  assert.deepEqual(h.inputs,['w','w','w','f']);
  const wrong = harness([wealthView(null,'wealthChest')]);
  assert.equal((await wrong.run({goal:'wealthMachine'})).reason,'other-prompt');
  assert.deepEqual(wrong.inputs,[]);
  const alreadyInside = harness([offer]);
  assert.equal((await alreadyInside.run({goal:'wealthMachine'})).reason,'choice');
  assert.deepEqual(alreadyInside.inputs,[]);
});

test('walks around the cabinet on a verified machine prompt and presses F only on the named exit', async () => {
  const blocked = wealthView(null,'wealthMachine',machine(0.51,0.39));
  const gap = wealthView(wealthDoor(0.58,0.28),'wealthMachine',machine(0.64,0.37));
  const path = wealthView(wealthDoor(0.55,0.34),'wealthMachine',machine(0.67,0.42));
  const atExit = wealthView(null,'wealthDoor');
  const h = harness([blocked,blocked,gap,path,atExit,atExit,routes]);
  const r = await h.run({goal:'wealthDoor'});
  assert.equal(r.mode,'arrived');
  assert.equal(r.trace[1].waiting,'check-machine-sidestep');
  assert.deepEqual(h.inputs,['a','w','w','f']);
  assert.deepEqual(r.trace.filter(v=>v.recovery).map(v=>v.recovery),['clear-machine','pass-machine']);
  assert.ok(r.trace.filter(v=>v.action==='f').every(v=>v.prompt==='wealthDoor'));
  const stuck = harness([blocked]);
  assert.equal((await stuck.run({goal:'wealthDoor'})).reason,'machine-did-not-shift');
  assert.deepEqual(stuck.inputs,['a']);
  const onlyName = harness([wealthView(null,'wealthMachine')]);
  assert.equal((await onlyName.run({goal:'wealthDoor'})).reason,'other-prompt');
  assert.deepEqual(onlyName.inputs,[]);
  const other = harness([atExit,atExit,{scene:'choice',uiKind:'wealthMachineOffer'}]);
  assert.equal((await other.run({goal:'wealthDoor'})).reason,'unexpected-choice-after-interaction');
});

test('a missing, locked, off-centre or shifting door cannot authorize a probe', async () => {
  for (const afterMove of [
    { scene: 'room', target: null }, { ...door(0.50, 0.30), uiKind: 'lockedDoor' },
    door(0.57, 0.30), door(0.53, 0.30),
  ]) {
    const h = harness([door(0.50, 0.30), afterMove]);
    const result = await h.run();
    assert.equal(result.stats.probes, 0);
    assert.deepEqual(h.inputs, ['w']);
  }
});

test('waits through a brief lost landmark on the run 14 combat-room approach', async () => {
  const first = { scene: 'room', target: { x: 0.49231, y: 0.33860, size: 0.15723 } };
  const second = { scene: 'room', target: { x: 0.49116, y: 0.33522, size: 0.17924 } };
  const hidden = { scene: 'room', target: null, prompt: null };
  const h = harness([first, second, hidden, hidden, door(0.49, 0.21), atDoor, atDoor, routes]);
  const result = await h.run();
  assert.equal(result.mode, 'arrived');
  assert.deepEqual(h.inputs, ['w', 'w', 'w', 'f']);
  assert.deepEqual(result.trace.slice(2, 4).map(e => [e.waiting, e.action]),
    [['reacquire-target', undefined], ['reacquire-target', undefined]]);

  const initial = harness([hidden]);
  const timeout = await initial.run();
  assert.equal(timeout.reason, 'missing-target');
  assert.equal(timeout.stats.observations, 4);
  assert.ok(timeout.stats.elapsedMs <= 1500);
  assert.deepEqual(initial.inputs, []);
  const revealed = harness([hidden, hidden, first, atDoor, atDoor, routes]);
  assert.equal((await revealed.run()).mode, 'arrived');
  assert.deepEqual(revealed.inputs, ['w', 'f']);
  for (const start of [{ ...hidden, uiKind: 'lockedDoor' }, { ...hidden, scene: 'other' }]) {
    const blocked = harness([start]);
    assert.equal((await blocked.run()).stats.observations, 1);
    assert.deepEqual(blocked.inputs, []);
  }
  const lost = harness([first, hidden]);
  const failed = await lost.run();
  assert.equal(failed.reason, 'missing-target');
  assert.equal(failed.stats.observations, 5);
  assert.ok(failed.trace.at(-1).capturedAt - failed.trace[1].capturedAt <= 1500);
  assert.deepEqual(lost.inputs, ['w']);
});

test('withholds F when an approaching character crosses the interaction range on a delayed frame', async () => {
  const h = harness([door(0.51, 0.11), atDoor, door(0.49, 0.25)]);
  const result = await h.run();
  assert.equal(result.reason, 'prompt-disappeared');
  assert.deepEqual(h.inputs, ['w']);
});

test('an unrelated blessing, wrong menu or untyped choice cannot verify door or event interaction', async () => {
  for (const goal of ['event', 'door']) {
    const prompt = { scene: 'room', prompt: goal };
    const wrong = goal === 'event' ? 'route' : 'eventChoice';
    for (const uiKind of ['blessing', wrong, undefined]) {
      const h = harness([prompt, prompt, { scene: 'choice', uiKind }]);
      const result = await h.run({ goal });
      assert.equal(result.mode, 'agent');
      assert.equal(result.reason, 'unexpected-choice-after-interaction');
      assert.deepEqual(h.inputs, ['f']);
    }
  }
});

test('replays the reward-room door approach, waiting without input through a fading F label', async () => {
  // Target positions from the 05-reward-door run; the streamed prompt was
  // initially unreadable and the next observation identified Everywhere Door.
  const at = (x, y, size) => ({ scene: 'room', target: { x, y, size, kind: 'door' } });
  const fading = { scene: 'other', uiKind: 'unverifiedInteraction' };
  const h = harness([at(0.55062, 0.33302, 0.02766), at(0.56195, 0.32284, 0.03153),
    at(0.56558, 0.32505, 0.03595), at(0.53620, 0.32505, 0.03595),
    at(0.54913, 0.30619, 0.04672), fading, fading, atDoor, atDoor,
    { scene: 'other' }, fading, routes]);
  const result = await h.run();
  assert.equal(result.mode, 'arrived');
  assert.deepEqual(h.inputs, ['w', 'd', 'w', 'w', 'f']);
  assert.deepEqual(result.trace.filter(e => e.waiting === 'read-prompt').map(e => e.action), [undefined, undefined]);
  assert.equal(result.trace[7].waiting, 'confirm-prompt');
});

test('hands off a persistent, vanishing or mismatched F label; other unknown screens stop immediately', async () => {
  const fading = { scene: 'other', uiKind: 'unverifiedInteraction' };
  for (const [scenes, reason] of [
    [[fading], 'unverified-interaction'], [[fading, door(0.5, 0.22)], 'prompt-disappeared'],
    [[fading, { scene: 'room', prompt: 'event' }], 'other-prompt'],
    [[{ scene: 'other', uiKind: 'unexpected-dialog' }], 'unrecognized-room'],
  ]) {
    const h = harness(scenes);
    const result = await h.run();
    assert.equal(result.reason, reason);
    assert.ok(result.stats.elapsedMs <= 2000);
    assert.deepEqual(h.inputs, []);
  }
});

test('refuses unknown or conflicting cues, stalled movement, and a second interaction', async () => {
  for (const [scene, reason] of [
    [{ scene: 'room', prompt: 'event' }, 'other-prompt'],
    [{ scene: 'room', prompt: 'door', target: { kind: 'event' } }, 'other-target'],
    [{ scene: 'room', target: { x: 2, y: 0.4, size: 0.1 } }, 'missing-target'],
    [{ scene: 'other' }, 'unrecognized-room'],
  ]) {
    const h = harness([scene]);
    assert.equal((await h.run()).reason, reason);
    assert.deepEqual(h.inputs, []);
  }
  for (const [scene, reason, input] of [
    [door(0.60, 0.1), 'no-progress', 'd'], [atDoor, 'unconfirmed-interaction', 'f'],
  ]) {
    const h = harness([scene]);
    assert.equal((await h.run()).reason, reason);
    assert.deepEqual(h.inputs, [input]);
  }
});

test('uses camera steering when available and obeys the action budget', async () => {
  const turns = [];
  const h = harness([door(0.74, 0.1), door(0.52, 0.1)]);
  const result = await h.run({ maxActions: 1, turn: (...args) => turns.push(args) });
  assert.deepEqual(turns, [['right', 0.24]]);
  assert.deepEqual(h.inputs, []);
  assert.equal(result.reason, 'action-limit');
  assert.equal(result.stats.turns, 1);
});

test('refuses cached frames, authentication changes, blocking UI, and cancellation', async () => {
  const cached = harness([door(0.50, 0.12), atDoor], { capturedAt: 1000 });
  const result = await cached.run();
  assert.equal(result.reason, 'stale-frame');
  assert.equal(result.stats.inspectedFrames, 1);
  assert.ok(result.stats.observations > result.stats.inspectedFrames);
  assert.deepEqual(cached.inputs, ['w']);
  for (const auth of ['expired', 'captcha', 'remoteLogin']) {
    const h = harness([atDoor], { auth });
    assert.equal((await h.run()).mode, 'stop');
    assert.deepEqual(h.inputs, []);
  }
  const blocker = harness([atDoor], { blocker: 'dialog' });
  assert.equal((await blocker.run()).reason, 'unverified-screen');
  assert.deepEqual(blocker.inputs, []);
  const aborted = harness([atDoor]);
  const controller = new AbortController();
  assert.equal((await aborted.run({ signal: controller.signal, onStep: () => controller.abort() })).mode, 'stop');
  assert.deepEqual(aborted.inputs, []);
});
