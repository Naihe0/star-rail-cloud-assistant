import assert from 'node:assert/strict';
import codec from 'jpeg-js';
import test from 'node:test';
import { driveUniverseRoom } from './drive-universe-room.mjs';

const target = { scene: 'room', target: { x: 0.5, y: 0.4, size: 0.1, kind: 'event' } };
const prompt = { scene: 'room', prompt: 'event' };
const event = { scene: 'choice', uiKind: 'eventChoice' };
function game(scenes) {
  let clock = 1000, frame = 0;
  const calls = [];
  const tab = {
    pressKey: async (...args) => calls.push(['key', ...args]),
    getAXState: async (...args) => calls.push(['ax', ...args]),
  };
  return { calls, tab, run: (overrides = {}) => driveUniverseRoom({
    goal: 'event', tab, roomKey: 'cyclical-2-reward',
    observe: async current => {
      assert.equal(current, tab);
      return { jpeg: Uint8Array.of(0xff, 0xd8, frame++, 0xff, 0xd9),
        observation: { capturedAt: clock, auth: 'ready', blocker: 'none' } };
    },
    inspect: jpeg => scenes[Math.min(jpeg[2], scenes.length - 1)],
    now: () => clock, wait: async ms => { clock += ms; }, ...overrides,
  }) };
}

test('presses keys on the bound tab, checks state and samples each verified phase once after navigation', async () => {
  const g = game([target, target, prompt, prompt, event]);
  const samples = [];
  const result = await g.run({ record: async sample => {
    assert.equal(g.calls.length, 4);
    assert.deepEqual(Object.keys(sample).sort(), ['auth', 'jpeg', 'reason', 'stateKey']);
    assert.equal(sample.auth, 'ready');
    samples.push(sample);
    return 'saved';
  } });
  assert.deepEqual(g.calls, [
    ['key', null, 'w', { durationMs: 380 }], ['ax', { emit: false }],
    ['key', null, 'f', { durationMs: 60 }], ['ax', { emit: false }],
  ]);
  assert.equal(result.mode, 'arrived');
  assert.deepEqual(samples.map(s => s.jpeg[2]), [0, 2, 4]);
  assert.deepEqual(samples.map(s => s.reason), ['screen-change', 'screen-change', 'action-result']);
  assert.deepEqual(result.sampled.map(s => s.status), ['saved', 'saved', 'saved']);
});

test('passes through observed authentication, skips ambiguous frames and isolates sampling failures', async () => {
  const g = game([prompt]);
  let recordings = 0;
  const record = async () => { recordings++; throw new Error('disk full'); };
  const loggedOut = await g.run({ observe: async () => ({ jpeg: [], auth: 'remoteLogin', blocker: 'none', capturedAt: 1000 }), record });
  assert.equal(loggedOut.mode, 'stop');
  assert.equal(recordings, 0);
  assert.equal((await g.run({ observe: async () => ({ jpeg: [], capturedAt: 1000 }) })).reason, 'unverified-screen');
  const unknown = await g.run({ inspect: () => ({ scene: 'other' }), record });
  assert.deepEqual(unknown.sampled, []);
  assert.equal(recordings, 0);
  assert.deepEqual(g.calls, []);
  const choice = await g.run({ inspect: () => event, record });
  assert.equal(choice.reason, 'choice');
  assert.equal(choice.sampled[0].message, 'disk full');
});

test('stops for every workflow login status in flat or nested frames; explicit blocking wins over conflicting metadata', async () => {
  const g = game([prompt]);
  const meta = { auth: 'ready', blocker: 'none', capturedAt: 1000 };
  for (const auth of ['expired', 'captcha', 'remoteLogin']) {
    for (const frame of [{ ...meta, auth }, { observation: { ...meta, auth } }, { auth, observation: meta }]) {
      const result = await g.run({ observe: async () => ({ jpeg: [], ...frame }) });
      assert.equal(result.mode, 'stop');
      assert.equal(result.stats.inspectedFrames, 0);
    }
  }
  for (const frame of [{ ...meta, screenVerified: false }, { observation: { ...meta, screenVerified: false } },
    { observation: meta, blocker: 'unexpected-dialog' }, { observation: { ...meta, blocker: 'refill' } }]) {
    const result = await g.run({ observe: async () => ({ jpeg: [], ...frame }) });
    assert.equal(result.reason, 'unverified-screen');
  }
  assert.deepEqual(g.calls, []);
});

test('unrelated menu after input is captured as a screen change, never as a verified action result', async () => {
  const g = game([prompt, prompt, { scene: 'choice', uiKind: 'blessing' }]);
  const reasons = [];
  const result = await g.run({ record: s => { reasons.push(s.reason); return 'saved'; } });
  assert.equal(result.mode, 'agent');
  assert.deepEqual(reasons, ['screen-change', 'screen-change']);
});

test('records an exit obscured by the Wealth cabinet once and makes no input on an open wheel menu', async () => {
  const cabinet = { scene:'room', roomKind:'wealth', blockingMachine:{ kind:'wealthMachine', x:.51, y:.42, size:.4 } };
  const offer = { scene:'choice', uiKind:'wealthMachineOffer' };
  const g = game([cabinet, cabinet, offer]);
  const samples = [];
  const result = await g.run({goal:'wealthDoor', roomKey:'wealth-arcade', record: sample => {
    samples.push([JSON.parse(sample.stateKey).at(-1), sample.reason]);
    return 'saved';
  }});
  assert.equal(result.reason, 'choice');
  assert.deepEqual(g.calls, []);
  assert.deepEqual(samples, [['exit-behind-machine','screen-change'], ['wealthMachineOffer','screen-change']]);
});

test('prevents a second runner on the same tab and releases the tab after interruption', async () => {
  const g = game([event]);
  const resting = [];
  await assert.rejects(g.run({ onStep: async () => {
    await assert.rejects(g.run(), /already running/);
    resting.push(true);
    throw new Error('interrupted');
  } }), /interrupted/);
  assert.equal(resting.length, 1);
  assert.equal((await g.run()).reason, 'choice');
});

test('default JPEG observer hands a blank game view back without input', async () => {
  const jpeg = codec.encode({ width: 880, height: 495, data: Buffer.alloc(880 * 495 * 4, 100) }).data;
  const calls = [];
  const result = await driveUniverseRoom({ goal: 'event',
    tab: { pressKey: async () => calls.push('key'), getAXState: async () => calls.push('ax') },
    observe: async () => ({ jpeg, auth: 'ready', blocker: 'none', capturedAt: Date.now() }),
  });
  assert.deepEqual(calls, []);
  assert.equal(result.reason, 'unrecognized-room');
});
