import test from 'node:test';
import assert from 'node:assert/strict';
import codec from 'jpeg-js';
import { battleTemplates } from './battle-templates.mjs';
import { calyxTemplates } from './calyx-templates.mjs';
import { fieldTemplates } from './field-templates.mjs';
import { runBattleResume } from './battle-resume.mjs';

// Artificial letterboxed JPEGs contain only the controls being exercised.
function image(kind, variant = 0, enabled = true) {
  const width = 960, height = 495, pad = 40;
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(variant * 64, 0, 40 * 4);
  const put = (x, y, value) => data.set([value, value, value, 255], ((pad + x) + width * y) * 4);
  if (enabled && ['calyx', 'currency', 'relic'].includes(kind)) {
    const [cx, cy] = kind === 'currency' ? [440, 411] : [328, 447];
    for (let y = -10; y <= 10; y++) {
      for (let x = -77; x <= 77; x++) put(cx + x, cy + y, 225);
    }
  }
  const names = { calyx: ['exit', 'repeat', 'lineup', 'completed', 'cycle', 'build'],
    relic: ['exit', 'repeat', 'changeLineup', 'relicSettings', 'conversion', 'completed'],
    field: ['chat', 'phone'], currency: ['coins', 'completed', 'continueChallenge'],
    preparation: ['battle', 'bench'] };
  for (const name of names[kind] ?? []) {
    const p = (kind === 'calyx' ? calyxTemplates : kind === 'field' ? fieldTemplates : battleTemplates)[name];
    const [left, top, w, h] = p.box ?? [p.x, p.y, p.width * p.step, p.height * p.step];
    const [cols, rows] = p.grid ?? [p.width, p.height];
    const pixels = Buffer.from(p.pixels, 'base64');
    const title = name === 'completed' && kind === 'relic';
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = pixels[Math.floor(y * rows / h) * cols + Math.floor(x * cols / w)];
        put(left + x, top + y + (title ? 9 : 0), value - (title ? 60 : 0));
      }
    }
  }
  return codec.encode({ width, height, data }, 97).data;
}

const win = image('calyx'), confirmation = image('calyx', 1), field = image('field');
const node = image('currency'), nextNode = image('currency', 1);
const currency = { version: '4.7', season: 'Voyage Into the Canvas', runMode: 'overclock',
  goal: { kind: 'weekly', runMode: 'overclock' }, finalNode: false, pendingChoice: false };
const scope = { sessionId: 'demo', cycleId: 'today' };

async function replay(frames, options = {}, getAXState = () => {}) {
  const clicks = [], receipts = [], widths = [], samples = [];
  const now = options.now ?? Date.now;
  const tab = { click(point) { clicks.push(point); }, getAXState };
  const result = await runBattleResume(tab, { ...scope, intervalMs: 100, family: 'calyx',
    selectedStageId: 'a', plan: { stageIds: ['a'] }, currency,
    observe({ preferredWidth }) {
      const item = frames[widths.length];
      if (!item) throw new Error('missing replay frame');
      widths.push(preferredWidth);
      const [jpeg, changes] = Array.isArray(item) ? item : [item];
      return { jpeg, observation: { ...scope, auth: 'ready', blocker: 'none',
        coordinateSpace: 'tab-click', width: 1920, height: 990, capturedAt: now(), ...changes } };
    },
    onReceipt(receipt, jpeg) { receipts.push([receipt.family, jpeg]); },
    record(sample) { samples.push(sample); },
    ...options,
  });
  assert.notEqual(result.reason, 'missing replay frame');
  return { ...result, clicks, widths, samples, saved: receipts };
}

test('two fresh results bind one Exit to the second capture, then wait for a known destination', async () => {
  const r = await replay([win, confirmation, confirmation, win, field]);
  assert.equal(r.mode, 'done');
  assert.equal(r.next, 'field');
  assert.equal(r.view.kind, 'field');
  assert.deepEqual(r.widths.slice(0, 2), [1120, 1200]);
  assert.deepEqual(r.clicks, [[736, 894]]);
  assert.deepEqual(r.actions, [{ action: 'daily.leaveResult' }]);
  assert.deepEqual(r.saved, [['calyx', confirmation]]);
  assert.equal(r.samples.length, 2);
  assert.equal(r.stats.repeats, 1);
});

test('alternating unknown and recognized results stop after three failed confirmations', async () => {
  const incomplete = image('unknown');
  const result = await replay([incomplete, win, incomplete, win, incomplete, win, incomplete]);
  assert.equal(result.mode, 'agent');
  assert.equal(result.stats.unconfirmedResults, 3);
  assert.equal(result.stats.observations, 7);
  assert.deepEqual(result.saved, []);
  assert.deepEqual(result.clicks, []);
  const transient = await replay([win, incomplete, win, confirmation, field]);
  assert.equal(transient.mode, 'done');
  assert.equal(transient.stats.unconfirmedResults, 1);
  assert.equal(transient.clicks.length, 1);
});

test('a verified entry tolerates a bounded load animation, never an intervening blocker', async () => {
  const load = Array.from({ length: 6 }, (_, i) => image('unknown', i % 3));
  const opts = { verifiedBattleEntry: true };
  const r = await replay([...load, win, confirmation, field], opts);
  assert.equal(r.mode, 'done');
  assert.equal(r.stats.transitionPolls, 3);
  assert.deepEqual(r.clicks, [[736, 894]]);
  const blocked = await replay([...load, [win, { blocker: 'refill' }]], opts);
  assert.equal(blocked.clicks.length, 0);
  const stale = await replay([...load, ...load], opts);
  assert.equal(stale.stats.observations, 9);
  assert.equal(stale.clicks.length, 0);
});

for (const version of ['4.7', '4.8']) test(`Currency Wars ${version} only continues an approved intermediate win`, async () => {
  const r = await replay([node, nextNode, image('preparation')], { family: 'currency', currency: { ...currency, version } });
  assert.equal(r.mode, 'done');
  assert.equal(r.next, 'currency');
  assert.deepEqual(r.clicks, [[960, 822]]);
  assert.deepEqual(r.actions, [{ action: 'currency.continueNode' }]);
  for (const change of [{ pendingChoice: true }, { finalNode: true }, { finalNode: undefined },
    { version: 'unknown' }, { goalSatisfied: true }, { runMode: 'standard' }]) {
    const blocked = await replay([node, nextNode], { family: 'currency', currency: { ...currency, version, ...change } });
    assert.equal(blocked.mode, 'agent');
    assert.deepEqual(blocked.clicks, []);
  }
});

test('unknown images, missing authorization, unlit button and a different family never click', async () => {
  for (const [frames, options] of [
    [Array(4).fill(image('unknown'))], [Array(5).fill(win)], [[win, confirmation], { selectedStageId: 'b' }],
    [[win, confirmation], { plan: undefined }], [[image('calyx', 0, false)]], [[win, node]],
    [[win], { family: 'ornament' }], [[win, [confirmation, { width: 960, height: 495 }]]],
  ]) {
    const r = await replay(frames, options);
    assert.equal(r.mode, 'agent');
    assert.deepEqual(r.clicks, []);
    assert.deepEqual(r.saved, []);
  }
});

test('every confirmation rechecks scope, freshness, blockers and login, even on duplicate bytes', async () => {
  for (const change of [{ cycleId: 'another' }, { sessionId: 'other' }, { blocker: 'refill' },
    { capturedAt: 2 }, { screenVerified: false }, { auth: 'captcha' }, { auth: 'remoteLogin' }]) {
    const r = await replay([win, [win, change]]);
    assert.equal(r.mode, change.auth ? 'stop' : 'agent');
    assert.deepEqual(r.clicks, []);
  }
  const expired = await replay([win, confirmation, [confirmation, { auth: 'expired' }]]);
  assert.equal(expired.mode, 'stop');
  assert.equal(expired.view, undefined);
  assert.equal(expired.clicks.length, 1);
});

test('a slow or failed archive and an aborted operation prevent the click', async () => {
  let time = 100;
  const controller = new AbortController();
  for (const onReceipt of [() => { time += 16_000; }, () => { throw new Error('storage'); }, () => controller.abort()]) {
    const r = await replay([win, confirmation], { onReceipt, now: () => ++time, signal: controller.signal });
    assert.equal(r.mode, 'agent');
    assert.deepEqual(r.clicks, []);
  }
});

test('no second action after unexpected results, a frozen page or an unknown transition', async () => {
  for (const tail of [[node], Array(4).fill(confirmation), Array(4).fill(image('unknown'))]) {
    const r = await replay([win, confirmation, ...tail]);
    assert.equal(r.mode, 'agent');
    assert.equal(r.next, 'review');
    assert.equal(r.clicks.length, 1);
  }
});

test('an AX failure after the relic Exit still reports the one attempted click', async () => {
  const r = await replay([image('relic'), image('relic', 1)], { family: 'relic' },
    () => { throw new Error('AX unavailable'); });
  assert.equal(r.mode, 'agent');
  assert.equal(r.reason, 'AX unavailable');
  assert.deepEqual(r.clicks, [[736, 894]]);
  assert.deepEqual(r.actions, [{ action: 'daily.leaveResult' }]);
});

test('standard 4.8 battle entry waits through cut-ins without extending input authorization', async () => {
  const load = Array.from({ length: 10 }, (_, i) => image('unknown', i % 3));
  const opts = { family: 'currency', verifiedBattleEntry: true, currency: { ...currency, version: '4.8',
    runMode: 'standard', goal: { kind: 'rank', runMode: 'standard' } } };
  const r = await replay([...load, node, nextNode, image('preparation')], opts);
  assert.equal(r.stats.transitionPolls, 7);
  assert.equal(r.next, 'currency');
  assert.deepEqual(r.actions, [{ action: 'currency.continueNode' }]);
  const blocked = await replay([...load, [node, { auth: 'captcha' }]], opts);
  assert.equal(blocked.mode, 'stop');
  assert.deepEqual(blocked.clicks, []);
  assert.equal((await replay([...load, ...load.slice(1)], opts)).stats.observations, 17);
});
