import test from 'node:test';
import assert from 'node:assert/strict';
import { createDialogueProbe, watchDialogue } from '../native/story-watch.mjs';

function card({ row = 0, skip = false, hidden = false } = {}) {
  const data = new Uint8Array(1280 * 720 * 4).fill(25);
  const pattern = (x, y, w, h) => {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const value = (i * 2 + j * 7) % 13 < 6 ? 241 : 34;
        data.set([value, value, value, 255], 4 * (1280 * (y + j) + x + i));
      }
  };
  if (!hidden)
    for (const box of [
      [53, 30, 25, 18],
      [138, 30, 21, 20],
      [1041, 29, 26, 21],
      [1120, 30, 27, 16],
      [1200, 28, 24, 22],
    ])
      pattern(...box);
  if (row) pattern(871, row, 24, 17);
  if (skip) pattern(962, 31, 24, 18);
  return { width: 1280, height: 720, data };
}
const talk = card(),
  choice = card({ row: 441 }),
  skip = card({ skip: true });
const probe = createDialogueProbe({ talk, choice, skip });
test('read-only dialogue hints require control strip and detect only the inspected rows', () => {
  assert.equal(probe(talk), 'dialogue');
  assert.equal(probe(skip), 'skip-candidate');
  for (const row of [332, 385, 441, 496, 498]) assert.equal(probe(card({ row })), 'choice-candidate');
  assert.equal(probe(card({ row: 441, hidden: true })), 'changed');
  assert.equal(probe({ width: 1280, height: 720 }), 'unavailable');
  assert.throws(() => createDialogueProbe({ talk, choice: talk, skip }));
});

async function replay(frames, opts = {}) {
  let t = 100,
    n = 0;
  return watchDialogue({
    probe,
    autoPlayVerified: true,
    now: () => t,
    wait: async (ms) => {
      t += ms;
    },
    read: async () => ({ verified: true, auth: 'ready', capturedAt: t, image: talk, ...frames[n++] }),
    ...opts,
  });
}
test('the observer only hands off repeated cues and never requests input', async () => {
  const r = await replay([{}, { image: skip }, {}, { image: choice }, { image: choice }]);
  assert.equal(r.reason, 'choice-candidate');
  assert.equal(r.stats.observations, 5);
  assert.equal(r.stats.inputs, 0);
  assert.equal(r.readOnly, true);
  for (const [opt, reason] of [
    [{ autoPlayVerified: false }, 'invalid-dialogue-watch'],
    [{ timeoutMs: 500 }, 'dialogue-timeout'],
    [{ signal: AbortSignal.abort() }, 'cancelled'],
  ])
    assert.equal((await replay([], opt)).reason, reason);
});
test('freshness, login and ownership checks outrank dialogue auto-play', async () => {
  for (const auth of ['captcha', 'remoteLogin', 'expired']) {
    const r = await replay([{ image: skip }, { auth, image: skip }]);
    assert.equal(r.mode, 'stop');
    assert.equal(r.reason, auth);
  }
  for (const invalid of [
    { verified: false },
    { capturedAt: 100 },
    { auth: 'unknown' },
    { capturedAt: 999 },
  ]) {
    assert.equal((await replay([{}, invalid])).reason, 'unverified-frame');
  }
});

test('dialogue bar variants are immutable and cannot be mixed one icon at a time', () => {
  const invert = (image, x, y, w, h) => {
    for (let i = x; i < x + w; i++)
      for (let j = y; j < y + h; j++) {
        const k = 4 * (1280 * j + i);
        image.data[k] = 255 - image.data[k];
      }
  };
  const first = card(),
    second = card(),
    mixed = card();
  invert(second, 53, 30, 25, 18);
  invert(second, 138, 30, 21, 20);
  invert(mixed, 53, 30, 25, 18);
  const other = structuredClone(second);
  const match = createDialogueProbe({ talk: [first, second], choice, skip });
  assert.equal(probe(second), 'changed');
  assert.equal(match(second), 'dialogue');
  assert.equal(match(mixed), 'changed');
  second.data.fill(0);
  first.data.fill(0);
  assert.equal(match(other), 'dialogue');
  assert.equal(match(talk), 'dialogue');
  for (const talk of [[], [first], [null], Array(5).fill(card()), Array(3)])
    assert.throws(() => createDialogueProbe({ talk, choice, skip }), /invalid-dialogue/);
});
