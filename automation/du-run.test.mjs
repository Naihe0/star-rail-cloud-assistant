import test from 'node:test';
import assert from 'node:assert/strict';
import { createDuProgress, duHandoff, duPollDelay, runDuRooms } from './du-run.mjs';

const room = (index, roomKind, extras = {}) => ({ kind: 'room', index, roomKind, ...extras });
const stable = (loop, view) => { loop.decide(view); return loop.decide(view); };
const choice = (kind, name, action = 'select') => ({ kind, signature: kind + name, pick: 'middle', action,
  candidates: [{ id: 'middle', score: 8, name, domain: name }], at: [.5, .5],
  selected: action === 'confirm' ? 'middle' : null });

test('hybrid chooses a known free option, agent only permits mandatory routes, defaults preserve uncertainty', () => {
  const start = strategyMode => createDuProgress({ startIndex: 8, strategyMode });
  assert.throws(() => start('blind'), /strategy/);
  assert.equal(stable(start('hybrid'), choice('blessing', 'known')).op, 'click');
  assert.equal(stable(start('agent'), choice('blessing', 'known')).reason, 'strategy-requested');
  const only = { ...choice('route', 'boss'), forced: true };
  assert.equal(stable(start('agent'), only).op, 'click');
  assert.equal(stable(start('agent'), { ...only, kind: 'miracle' }).reason, 'strategy-requested');
  assert.equal(stable(start('agent'), { ...choice('route', 'wealth'), forced: true }).reason, 'strategy-requested');
  assert.equal(start('default').scoringState().freeBlessingTie, 'first');
  assert.equal(start('hybrid').scoringState().freeBlessingTie, undefined);
  for (const mode of ['hybrid', 'default']) {
    const p = start(mode);
    assert.equal(stable(p, { kind: 'curio', action: 'review', reason: 'unknown' }).op, 'wait');
    assert.equal(stable(p, choice('freeEvent', 'unknown')).reason, 'unverified-event');
    const blocked = choice('miracle', 'fee');
    blocked.candidates[0].blocked = true;
    assert.equal(stable(p, blocked).op, 'review');
    assert.deepEqual(p.snapshot().completed, []);
  }
});

test('handoffs separate strategy from control, combat, receipts and verification', () => {
  for (const [v, reason, type] of [
    [{ kind: 'miracle' }, 'unverified', 'strategy'], [null, 'event-choice', 'strategy'],
    [room(8, 'boss'), 'unverified-encounter', 'battle'], [room(8, 'boss', { door: {} }), 'missing-target', 'navigation'],
    [{ kind: 'passTarget' }, 'unverified-pass-target', 'strategy'], [{ kind: 'dismiss' }, 'notice-transition', 'receipt'],
    [{ kind: 'route' }, 'unverified-frame', 'verification'], [null, 'run-limit', 'limit'],
  ]) assert.equal(duHandoff(v, reason, 8).kind, type);
  assert.equal(duHandoff({ kind: 'route' }, 'authentication', 8, 'stop').kind, 'safety');
});

test('three identical payouts require distinct arrival animations and a fresh close prompt each time', () => {
  const p = createDuProgress({ startIndex: 12 });
  const notice = amount => ({ kind: 'dismiss', phase: 'fragmentsObtained', signature: 'fragment', amount, at: [.4, .5] });
  const intro = amount => p.decide({ kind: 'review', phase: 'fragmentArrival', amount });
  assert.equal(stable(p, notice(75)).op, 'click');
  assert.equal(stable(p, notice(75)).op, 'wait');
  intro(75);
  p.decide(null);
  assert.equal(stable(p, notice(75)).op, 'wait');
  for (const op of ['click', 'click', 'wait']) {
    intro(75);
    assert.equal(p.decide(notice(75)).op, 'wait');
    assert.equal(p.decide(notice(75)).op, op);
  }
  intro(35);
  assert.equal(stable(p, notice(35)).op, 'click');
  assert.equal(stable(p, notice(35)).op, 'wait');
});

test('a verified fixed spawn permits a single delayed forward retry and no attack retry', () => {
  const p = createDuProgress({ startIndex: 9 });
  const entry = room(9, 'boss', { boss: { index: 9, phase: 'entry', fixedEntry: true, action: 'forward', key: 'w', durationMs: 890 } });
  assert.equal(stable(p, entry).op, 'approach');
  assert.equal(stable(p, entry).op, 'wait');
  assert.equal(p.decide(entry).recovery, 'retry-fixed-entry');
  assert.equal(stable(p, entry).op, 'wait');
  const target = room(9, 'boss', { boss: { index: 9, phase: 'near', action: 'attack', at: [.8, .9] } });
  assert.equal(stable(p, target).op, 'click');
  assert.equal(stable(p, target).op, 'wait');
});

test('combat auto wait, free blessing, notice, exit, route and a new room join without double counting', () => {
  const p = createDuProgress({ startIndex: 2, maxRooms: 2 });
  assert.equal(stable(p, room(2, 'combat')).op, 'encounter');
  p.arrived('encounter');
  assert.equal(p.decide({ kind: 'battle', autoBattle: true }).op, 'wait');
  const bless = choice('blessing', 'a');
  assert.equal(stable(p, bless).action, 'select');
  assert.equal(p.decide(bless).op, 'wait');
  assert.equal(stable(p, choice('blessing', 'a', 'confirm')).action, 'confirm');
  assert.equal(stable(p, room(2, 'combat', { door: {} })).goal, 'door');
  const notice = { kind: 'dismiss', phase: 'maskLevelUp', at: [.4, .5] };
  assert.equal(stable(p, notice).op, 'click');
  assert.equal(p.decide(notice).op, 'wait');
  for (const [index, domain] of [[3, 'wealth'], [4, 'boss']]) {
    assert.equal(stable(p, choice('route', domain)).op, 'click');
    assert.equal(stable(p, choice('route', domain, 'confirm')).op, 'click');
    assert.equal(p.decide(null).op, 'wait');
    const arrival = room(index, domain, { chest: {}, door: {} });
    assert.equal(p.decide(arrival).op, 'wait');
    assert.equal(p.snapshot().index, index - 1);
    const next = p.decide(arrival);
    if (index === 3) {
      assert.equal(next.goal, 'wealthChest');
      p.arrived(next.goal);
      assert.equal(stable(p, arrival).goal, 'wealthDoor');
    } else assert.equal(next.op, 'done');
  }
  assert.deepEqual(p.snapshot().completed, [2, 3]);
});

test('no action on ties, mismatches, unowned confirmation, incomplete route or unexpected notice', () => {
  const p = createDuProgress({ startIndex: 7 });
  assert.equal(stable(p, { kind: 'dismiss', phase: 'refill' }).op, 'wait');
  assert.equal(stable(p, choice('route', 'respite', 'confirm')).op, 'wait');
  const candidate = choice('route', 'combat');
  candidate.candidates.push({ id: 'right', score: 8 });
  assert.equal(stable(p, candidate).op, 'review');
  assert.equal(stable(p, choice('route', 'wealth')).op, 'click');
  assert.equal(stable(p, choice('route', 'boss', 'confirm')).op, 'review');
  assert.deepEqual(p.snapshot().completed, []);
});

test('wealth chest and machine cannot be confused, wait for lateral motion before advancing', () => {
  const p = createDuProgress({ startIndex: 7 });
  const cabinet = x => room(7, 'wealth', { doorOccluded: true, blockingMachine: { kind: 'wealthMachine', x, size: .32 } });
  assert.equal(stable(p, cabinet(.5)).op, 'wait');
  p.arrived('wealthChest');
  assert.equal(stable(p, cabinet(.5)).op, 'strafe');
  assert.equal(stable(p, cabinet(.5)).op, 'wait');
  assert.equal(stable(p, { ...cabinet(.65), door: {} }).op, 'approach');
});

test('a boss approach cannot replay on cloud lag or interact with a nearby device', () => {
  const p = createDuProgress({ startIndex: 9 });
  const boss = { index: 9, phase: 'entry', action: 'forward', key: 'w', durationMs: 1050 };
  const arriving = room(9, 'boss', { boss });
  assert.equal(stable(p, { ...arriving, prompt: 'reviver' }).op, 'wait');
  assert.equal(stable(p, arriving).op, 'approach');
  assert.equal(stable(p, arriving).op, 'wait');
  const near = room(9, 'boss', { boss: { ...boss, phase: 'near', action: 'attack', at: [.9, .9] } });
  assert.equal(stable(p, near).op, 'click');
  assert.equal(stable(p, near).op, 'wait');
});

test('a verified equation affects subsequent scoring, with no repeated credit for one blessing', () => {
  const state = { paths: { elation: 1 } };
  const p = createDuProgress({ startIndex: 9, state });
  const eq = choice('equation', 'The Wellerman');
  eq.candidates[0].progress = [{ count: 2, required: 4 }, { count: 6, required: 2 }];
  const confirm = view => ({ ...view, selected: 'middle', action: 'confirm' });
  assert.equal(stable(p, eq).action, 'select');
  assert.equal(stable(p, confirm(eq)).action, 'confirm');
  assert.equal(p.scoringState().equation, undefined);
  const b = choice('blessing', 'Sands of Sunrise: Solo Dance');
  b.candidates[0].path = 'elation';
  assert.equal(stable(p, b).reason, 'rescore');
  assert.equal(p.scoringState().equation, 'The Wellerman');
  assert.equal(stable(p, b).action, 'select');
  assert.equal(stable(p, confirm(b)).action, 'confirm');
  assert.equal(p.scoringState().paths.elation, 2);
  const upgraded = { kind: 'dismiss', phase: 'waypointUpgrade' };
  stable(p, upgraded);
  stable(p, upgraded);
  assert.deepEqual(p.scoringState().paths, { elation: 3, hunt: 6 });
  assert.deepEqual(state.paths, { elation: 1 });
});

test('chain separate equation receipts and do not repeat a door interaction on a delayed stream', () => {
  const p = createDuProgress({ startIndex: 9, state: { equation: 'The Wellerman', paths: { elation: 3 } } });
  p.arrived('door');
  assert.equal(stable(p, room(9, 'boss', { door: {} })).op, 'wait');
  const a = { kind: 'dismiss', phase: 'equationExpanded', name: 'Bald Creator', signature: 'expanded:Bald Creator' };
  const b = { ...a, name: 'The Wellerman', signature: 'expanded:The Wellerman', confirmedPaths: { elation: 4, hunt: 7 } };
  assert.equal(stable(p, a).op, 'click');
  assert.equal(stable(p, a).op, 'wait');
  assert.equal(p.decide(b).op, 'wait');
  assert.equal(p.decide(b).op, 'click');
  assert.equal(p.scoringState().equation, undefined);
  assert.deepEqual(p.scoringState().paths, b.confirmedPaths);
  assert.equal(stable(p, b).op, 'wait');
});

test('an event needs a verified placard, and a known open exit takes precedence', () => {
  const p = createDuProgress({ startIndex: 10 });
  const event = { kind: 'event' };
  assert.equal(stable(p, room(10, 'occurrence', { prompt: 'event' })).op, 'wait');
  assert.equal(stable(p, room(10, 'occurrence', { event, prompt: 'reviver' })).op, 'wait');
  assert.equal(stable(p, room(10, 'occurrence', { event })).goal, 'event');
  assert.equal(stable(p, room(10, 'occurrence', { event, door: {} })).goal, 'door');
});

test('known dialogue arrows can only advance once per room and never choose an answer', () => {
  const p = createDuProgress({ startIndex: 10 });
  const page = { kind: 'dialogue', phase: 'timeBank', signature: 'timeBank:1', at: [.8, .67] };
  assert.equal(stable(p, page).op, 'click');
  assert.equal(stable(p, page).op, 'wait');
  assert.equal(stable(p, { ...page, signature: 'timeBank:2' }).op, 'click');
  assert.equal(stable(p, page).op, 'wait');
  assert.equal(stable(p, { ...page, signature: 'timeBank:select' }).op, 'wait');
});

test('agreement uses physical drift, including near a rounding boundary', () => {
  const p = createDuProgress({ startIndex: 11 });
  const a = choice('miracle', 'free fragments');
  assert.equal(p.decide({ ...a, at: [.5, .4] }).op, 'wait');
  assert.equal(p.decide({ ...a, at: [.73494, .4] }).op, 'wait');
  assert.equal(p.decide({ ...a, at: [.73506, .4] }).action, 'select');
});

test('final boss shape never authorizes a door and only a confirmed exit earns the last room', () => {
  const p = createDuProgress({ startIndex: 13 });
  const door = room(13, 'boss', { door: { kind: 'door' } });
  const success = { kind: 'duResult', index: 13, phase: 'success', signature: 'cyclical:13/13' };
  assert.equal(stable(p, door).op, 'wait');
  assert.equal(stable(p, { ...door, prompt: 'door' }).op, 'wait');
  assert.equal(stable(p, { ...door, boss: { index: 13, phase: 'exit', action: 'door' } }).goal, 'door');
  p.arrived('door');
  assert.equal(stable(p, { ...success, phase: 'failed' }).op, 'review');
  assert.deepEqual(p.snapshot().completed, []);
  assert.equal(p.decide(success).op, 'wait');
  assert.deepEqual(p.decide(success), { op: 'done', reason: 'du-success' });
  p.decide(success);
  assert.deepEqual(p.snapshot().completed, [13]);
  const resumed = createDuProgress({ startIndex: 13 });
  assert.equal(stable(resumed, success).reason, 'already-complete');
  assert.deepEqual(resumed.snapshot().completed, []);
});

test('only battle animation polling backs off, stable confirmation and menu input stay fast', () => {
  assert.equal(duPollDelay('battle-in-progress', true, 0), 1100);
  assert.equal(duPollDelay('transition', true, 3000), 800);
  assert.equal(duPollDelay('transition', false, 3000), 265);
  assert.equal(duPollDelay('transition', true, 18000), 265);
  assert.equal(duPollDelay('stabilizing', true, 1000), 265);
});

test('timing separates acquisition from the rest even if a fresh frame is blocked', async () => {
  let time = 100;
  const r = await runDuRooms({}, {
    sessionId: 'a', cycleId: 'today', version: '4.7', expansion: 'arcadian_chronicles', startIndex: 13,
    now: () => time, observe() { time += 47; return { observation: { auth: 'expired' } }; },
  });
  assert.deepEqual(r.stats.timing, { observeMs: 47, inputMs: 0, waitMs: 0, otherMs: 0 });
  assert.equal(r.stats.elapsedMs, 47);
  assert.deepEqual(r.stats.fullRooms, []);
});

test('login stops and changing accounts never reach inputs', async () => {
  for (const auth of ['ready','captcha','expired','remoteLogin']) {
    const r = await runDuRooms({ click: assert.fail, pressKey: assert.fail }, {
      sessionId: 'a', cycleId: 'today', version: '4.7', expansion: 'arcadian_chronicles', startIndex: 7,
      observe: () => ({ observation: { auth, sessionId: 'b' } }),
    });
    assert.equal(r.mode, auth === 'ready' ? 'agent' : 'stop');
    assert.equal(r.stats.actions, 0);
  }
});

test('4.8 Arcadian resume keeps identity and expansion guards', async () => {
  const options = { sessionId: 'a', cycleId: 'today', version: '4.8', expansion: 'arcadian_chronicles',
    startIndex: 1, observe: () => ({ observation: { auth: 'captcha' } }) };
  assert.equal(createDuProgress(options).scoringState().gameVersion, '4.8');
  assert.equal((await runDuRooms({ click: assert.fail, pressKey: assert.fail }, options)).mode, 'stop');
  await assert.rejects(runDuRooms({}, { ...options, version: '4.9' }), TypeError);
  await assert.rejects(runDuRooms({}, { ...options, expansion: 'unknown' }), TypeError);
});
