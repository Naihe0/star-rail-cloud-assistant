import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectCombatRoom, runCombatEncounter } from './universe-encounter.mjs';

const sample = Uint8Array.of(1, 2, 3);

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
