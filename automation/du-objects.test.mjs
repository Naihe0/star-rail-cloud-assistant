import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDuObjectAssist, candidates } from './du-objects.mjs';
import { openGameSession } from '../session.mjs';
import { createDuProgress } from './du-run.mjs';
import jpeg from 'jpeg-js';

const rgba = { width: 1120, height: 630, data: new Uint8Array(1120 * 630 * 4) };
const frame = { rgba, jpeg: jpeg.encode(rgba).data };
const snapshot = { index: 7 };
const room = { kind: 'room', roomKind: 'wealth', index: 7 };
const chest = { kind: 'wealthChest', x: .5, y: .44, size: .18 };
const box = (kind, score = .85) => ({ kind, score, box: [.42,.32,.56,.56] });

test('reward approach requires a matching event anchor on two observations, with no prompt or door', () => {
  const view = { ...room, roomKind: 'reward', event: { kind: 'event' } };
  const p = createDuProgress({ startIndex: 7 });
  p.decide(view);
  assert.equal(p.decide(view).op, 'wait');
  const confirmed = { ...view, detection: { recovered: 'event' } };
  const q = createDuProgress({ startIndex: 7 });
  assert.equal(q.decide(confirmed).op, 'wait');
  assert.deepEqual(q.decide(confirmed), { op: 'navigate', goal: 'event' });
  const wrong = { ...confirmed, prompt: 'wealthMachine' };
  q.decide(wrong);
  assert.equal(q.decide(wrong).op, 'wait');
});

test('reject malformed, out-of-range or off-viewport model outputs', () => {
  assert.deepEqual(candidates([null, {}, box('other'), box('door', NaN), box('door', 1.2),
    box('door', .2), { ...box('door'), box: [0, .2, 1, .5] },
    { ...box('door'), box: [.6,.2,.4,.5] }, { ...box('door'), box: [0,0,.5,Infinity] }]), []);
});

test('no box alone creates a target or crosses domain, index, prompt or position boundaries', async () => {
  for (const wrong of [null, room, { ...room, chest, index: 6 }, { ...room, chest, roomKind: 'combat' },
    { ...room, chest, prompt: 'wealthChest' }, { ...room, chest: { ...chest, x: .23 } }]) {
    const a = createDuObjectAssist(() => [box('chest')], { roomRule: () => wrong });
    assert.equal((await a.room(room, frame, snapshot)).chest, undefined);
  }
  const a = createDuObjectAssist(assert.fail);
  for (const r of [null, { ...room, index: 8 }, { kind: 'battle' }, { ...room, prompt: 'door' }]) {
    assert.equal(await a.room(r, frame, snapshot), r);
  }
  assert.equal(a.stats.calls, 0);
});

test('an independent resized rule restores door, chest or event geometry without an interaction', async () => {
  for (const [domain, field, name, kind] of [['wealth','chest','chest','wealthChest'],
    ['blank','door','door','door'], ['occurrence','event','entity','goldEvent']]) {
    const view = { ...room, roomKind: domain };
    const target = { ...chest, kind };
    const a = createDuObjectAssist(() => [box(name)], { roomRule: () => ({ ...view, [field]: target }) });
    const result = await a.room(view, frame, snapshot);
    assert.deepEqual(result[field], target);
    assert.equal(result.prompt, undefined);
    assert.equal(a.stats.recovered, 1);
  }
});

test('navigation never replaces a known landmark, prompt, lock or cabinet', async () => {
  const a = createDuObjectAssist(() => [box('chest')], { roomRule: () => ({ ...room, chest }) });
  const nav = { scene:'room', roomKind: 'wealth' };
  for (const flag of [{ prompt: 'wealthChest' }, { uiKind: 'lockedDoor' }, { target: chest },
    { blockingMachine: {} }, { scene: 'other' }]) {
    const v = { ...nav, ...flag };
    assert.equal(await a.navigate(v, frame.jpeg, 'wealthChest', 7, 'wealth'), v);
  }
  assert.equal(a.stats.calls, 0);
  assert.deepEqual((await a.navigate(nav, frame.jpeg, 'wealthChest', 7, 'wealth')).target, chest);
});

test('enemy detections only request confirmation of both bodies and existing technique requirements', async () => {
  const view = { scene: 'combatRoom', layout: 'gym', techniquePoints: 2, silverWolf: true, summon: true,
    canUseTechnique: false, normalEnemies: [] };
  const pair = [box('enemy'), { ...box('enemy'), box: [.6, .34, .68, .52] }];
  const verified = { ...view, canUseTechnique: true, normalEnemies: ['left','right'] };
  for (const row of [[pair, view], [[pair[0]], verified], [[pair[0],pair[0]], verified],
    [pair, { ...verified, techniquePoints: 5 }]]) {
    const a = createDuObjectAssist(() => row[0], { combatRule: () => row[1] });
    assert.equal(await a.combat(view, frame.jpeg), view);
  }
  const a = createDuObjectAssist(() => pair, { combatRule: () => verified });
  for (const change of [{ techniquePoints: 0 }, { silverWolf: false }, { summon: false }]) {
    assert.equal((await a.combat({ ...view, ...change }, frame.jpeg)).canUseTechnique, false);
  }
  assert.equal(a.stats.calls, 0);
  assert.equal((await a.combat(view, frame.jpeg)).detection.recovered, 'enemy');
});

test('direct credit needs both flanking machines and independent open-door evidence', async () => {
  const gate = { ...room, door: { kind: 'door', x: .5, y: .38, size: .18 } };
  const sign = box('door');
  const left = { ...box('entity'), box: [.31, .27, .38, .46] };
  const right = { ...box('entity'), box: [.62, .27, .70, .46] };
  const all = [sign, left, right];
  const check = (rows, overrides = {}) => createDuObjectAssist(() => rows,
    { roomRule: () => ({ ...gate, ...overrides }) }).clearedChest(frame.jpeg, 7);
  assert.equal(await check(all), true);
  for (const change of [{ index: 6 }, { door: null }, { chest }, { prompt: 'wealthMachine' },
    { doorOccluded: true }, { roomKind: 'reward' }]) assert.equal(await check(all, change), false);
  for (const rows of [[sign,left], [left,right], [sign,right,right], [...all,box('chest', .26)],
    [box('door', .63), left, right]]) assert.equal(await check(rows), false);
});

test('blue reward proposal needs one high-confidence entity and reverified artwork', async () => {
  const view = { ...room, roomKind: 'reward' };
  const event = { ...chest, variant: 'blue', kind: 'event' };
  const check = async (rows, change = {}) => {
    const a = createDuObjectAssist(() => rows, { roomRule: (_, __, goal, hint) =>
      goal === 'event' && hint?.variant === 'blue' ? { ...view, event, ...change } : view });
    return (await a.room(view, frame, snapshot)).event;
  };
  assert.deepEqual(await check([box('entity')]), event);
  for (const rows of [[box('door')], [box('entity', .60)], [box('entity'),box('entity')]]) {
    assert.equal(await check(rows), undefined);
  }
  for (const change of [{ chest }, { door: {} }, { prompt: 'event' }, { index: 8 }, { event: null }]) {
    assert.equal(await check([box('entity')], change), undefined);
  }
});

test('missing detector or worker crash falls back without repeated load attempts', async () => {
  const profileFile = new URL('../config/profile.example.json', import.meta.url);
  assert.equal((await openGameSession({}, { profileFile })).duModel.status, 'off');
  const game = await openGameSession({}, { profileFile, duObjectAssist: true,
    duModelFile: new URL('./missing-du-model.json', import.meta.url) });
  assert.equal((await game.prepareDuDetector()).status, 'unavailable');
  assert.deepEqual((await game.inspectDuObjects(frame.jpeg)).objects, []);
  await game.closeDuDetector();
  const a = createDuObjectAssist(() => { throw Error(); });
  for (let i = 0; i < 2; i++) assert.equal((await a.room(room, frame, snapshot)).chest, undefined);
  assert.equal(a.stats.errors, 1);
});
