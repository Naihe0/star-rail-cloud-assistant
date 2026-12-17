import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayFrames } from '../native/lumine/replay.mjs';

const forward = { kind: 'walk', key: 'W', ms: 198 };
const left = { kind: 'look', dx: -102 };
const stopped = { kind: 'wait' };

test('the local replay separates direction changes from just repeating a previous action', async () => {
  const calls = [];
  const worker = {
    async suggest(jpeg, goal, target, history) {
      calls.push([jpeg, target?.[0], history.length]);
      const proposal = history[0]?.value ?? [forward, left, stopped][jpeg];
      return { proposal, totalMs: history.length ? 400 : 200, engineMs: 150 };
    },
  };
  const frames = [
    { jpeg: 0, goal: 'approach', target: [50, 38], expected: 'forward', history: [{ value: forward }] },
    { jpeg: 1, goal: 'align', target: [25, 44], expected: 'left', history: [{ value: forward }] },
    { jpeg: 2, goal: 'approach', target: [52, 53], expected: 'stop', history: [{ value: left }] },
  ];
  const r = await replayFrames(worker, frames, 1, true);
  assert.deepEqual(calls, [
    [0, 50, 0],
    [0, 50, 1],
    [0, undefined, 1],
    [1, 25, 1],
    [1, undefined, 1],
    [1, 25, 0],
    [2, undefined, 1],
    [2, 52, 0],
    [2, 52, 1],
  ]);
  assert.equal(r.inputs, 0);
  assert.equal(r.byMode.single.matched, 3);
  assert.equal(r.byMode.single.changeMatches, 2);
  for (const mode of ['history', 'no-hint']) {
    const row = r.byMode[mode];
    assert.equal(row.changes, 2);
    assert.equal(row.changeMatches, 0);
    assert.equal(row.repeatMatches, 1);
    assert.equal(row.matched, 1);
    assert.equal(row.totalMs.median, 400);
  }
});

test('a refusal can be safe without counting as an exact match, escape steps exclude forward', async () => {
  const worker = {
    suggest: async (jpeg) => ({
      proposal: [{ kind: 'decline' }, forward, { kind: 'walk', key: 'S', ms: 165 }][jpeg],
      totalMs: jpeg * 20,
    }),
  };
  const r = await replayFrames(
    worker,
    [
      { jpeg: 0, goal: 'approach', expected: 'stop' },
      { jpeg: 1, goal: 'detour', expected: 'detour' },
      { jpeg: 2, goal: 'detour', expected: 'detour' },
    ],
    1,
    false
  );
  assert.equal(r.observations[0].agreed, true);
  assert.equal(r.observations[0].matched, false);
  assert.equal(r.observations[1].matched, false);
  assert.equal(r.observations[2].matched, true);
  assert.equal(r.warmMs.median, 30);
  assert.equal(r.byMode.single.totalMs.count, 3);
});
