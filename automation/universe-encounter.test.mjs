import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectCombatRoom, runCombatEncounter } from './universe-encounter.mjs';
import { movingLock, summonedOrb } from './du-engagement.mjs';

const sample = Uint8Array.of(1, 2, 3);

const court = { scene: 'combatRoom', layout: 'court', index: 7, silverWolf: true,
  summon: true, techniquePoints: 2, canUseTechnique: true, normalEnemies: ['left', 'right'] };
const summoned = { ...court, activeOrb: true, approach: 'court-orb', canUseTechnique: false };

async function play(frames, { identical = false, roomIndex = 7 } = {}) {
  let n = 0, t = 10000;
  const sent = [];
  const out = await runCombatEncounter({ roomIndex, now: () => t, maxFrames: frames.length,
    observe() { return { jpeg: identical ? sample : Uint8Array.of(n), auth: 'ready',
      blocker: 'none', capturedAt: t }; },
    inspect() { return frames[n++]; }, press(key, ms) { sent.push([key, ms]); },
    wait(ms) { t += ms; } });
  return { out, sent };
}

test('verified distant court formation permits one bounded approach, with or without a prior cast', async () => {
  const ongoing = [...Array(11).fill(summoned), { scene: 'blessing' }];
  for (const fresh of [true, false]) {
    const { out, sent } = await play(fresh ? [court, ...ongoing] : ongoing);
    assert.equal(out.reason, 'blessing');
    assert.equal(out.approaches, 1);
    assert.deepEqual(sent, fresh ? [['e', 65], ['w', 725]] : [['w', 725]]);
    if (fresh) assert.ok(out.trace.find(row => row.action === 'w').capturedAt >= 11750);
  }
});

test('a carried summon never recasts and a missing cue or changing room prevents walking', async () => {
  for (const change of [{ index: 8 }, { index: undefined }, { layout: 'day' }, { activeOrb: false },
    { approach: undefined }, { silverWolf: false }, { summon: false }, { normalEnemies: [] }]) {
    const { sent } = await play([summoned, { ...summoned, ...change }, summoned, court]);
    assert.deepEqual(sent, [], JSON.stringify(change));
  }
  assert.deepEqual((await play([summoned, summoned, summoned], { identical: true })).sent, []);
  assert.deepEqual((await play([court, summoned, summoned, { scene: 'battle' }])).sent, [['e', 65]]);
});

test('lock detection needs a local disc, and the summon needs both colour bands', () => {
  const c = { rgb: new Uint8Array(880 * 495 * 3) };
  const set = (x, y, colour) => c.rgb.set(colour, (y*880+x)*3);
  for (let y = 150; y <= 250; y++) for (let x = 380; x <= 490; x++) {
    if ((x-440)**2 + (y-200)**2 <= 14**2) set(x, y, [235, 80, 80]);
  }
  const box = [422, 184, 458, 216];
  assert.ok(movingLock(c, box));
  for (let y = 150; y <= 250; y++) for (let x = 380; x <= 490; x++) set(x,y,[235,80,80]);
  assert.equal(movingLock(c, box), undefined);
  for (let x = 500; x < 620; x++) for (let y = 170; y < 222; y++) set(x,y,[100,200,252]);
  assert.equal(summonedOrb(c), false);
  for (let x = 500; x < 620; x++) for (let y = 235; y < 259; y++) set(x,y,[232,146,251]);
  assert.equal(summonedOrb(c), true);
});

test('unreadable encounter pixels cannot authorize a technique or movement', async () => {
  assert.equal((await inspectCombatRoom(sample)).canUseTechnique, false);
});

test('repeated or unreadable post-cast observations cannot trigger a second cast or approach', async () => {
  let t = 10000, count = 0;
  const sent = [];
  const inspect = async () => ({ scene: 'combatRoom', layout: 'street', silverWolf: true,
    normalEnemies: ['left', 'right'], techniquePoints: count++ === 0 ? 2 : null, canUseTechnique: true });
  const out = await runCombatEncounter({ maxFrames: 7, inspect, now: () => t,
    observe: async () => ({ auth: 'ready', blocker: 'none', jpeg: sample, capturedAt: t }),
    press: async key => { sent.push(key); }, wait: async ms => { t += ms; } });
  assert.deepEqual(sent, ['e']);
  assert.equal(out.reason, 'outcome-unconfirmed');
});

test('a reported charge decrease after the cast cannot authorize movement before battle', async () => {
  for (const initial of [2, 5]) {
    let t = 10_000, n = 0;
    const sent = [];
    const inspect = () => ++n === 7 ? { scene: 'battle' } : {
      scene: 'combatRoom', layout: initial === 2 ? 'street' : 'gym', silverWolf: true,
      normalEnemies: ['left', 'right'], techniquePoints: n === 1 ? initial : initial - 1,
      canUseTechnique: n === 1,
    };
    const result = await runCombatEncounter({ inspect, now: () => t,
      observe: () => ({ auth: 'ready', blocker: 'none', jpeg: sample, capturedAt: t }),
      press: key => sent.push(key), wait: ms => { t += ms; } });
    assert.deepEqual(sent, ['e']);
    assert.equal(result.approaches, 0);
    assert.equal(result.reason, 'battle');
  }
});
