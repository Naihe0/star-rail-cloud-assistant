import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { createTrainingCapture, withTrainingCapture } from './capture.mjs';

test('can start with the default home in a CUA session without a process global', t => {
  t.mock.getter(globalThis, 'process', () => undefined);
  assert.equal(typeof createTrainingCapture({ session: '2001-02-03' }), 'function');
});

test('saves selected frames once and keeps authentication and byte payloads out of game observations', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'star-rail-capture-'));
  try {
    const session = '2001-02-03';
    const record = createTrainingCapture({ session, home });
    const observation = { auth: 'ready', stateKey: 'reward screen' };
    const jpeg = runInNewContext('Uint8Array.from([255, 216, 1, 255, 217])');
    assert.equal(jpeg instanceof Uint8Array, false);
    const trainingSample = { jpeg, reason: 'action-result' };
    const observe = withTrainingCapture(async () => ({ observation, trainingSample, flow: 'daily' }), record);
    assert.deepEqual(await observe(), { observation, flow: 'daily' });
    await observe();
    const unknown = { observation: { auth: 'captcha', stateKey: 'account' }, trainingSample };
    await withTrainingCapture(async () => unknown, () => { assert.fail('unexpected capture'); })();
    assert.equal((await readdir(path.join(home, 'incoming', session))).length, 1);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('automatically collects verified page changes and filters repeats, blockers and unverified screens', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'star-rail-pages-'));
  try {
    const session = '2001-02-04';
    const record = createTrainingCapture({ session, home });
    let frame;
    const read = withTrainingCapture(() => frame, record);
    const observation = { auth: 'ready', blocker: 'none', screenVerified: true, stateKey: 'page-1' };
    const jpeg = n => Uint8Array.from([255, 216, n, 255, 217]);
    frame = { view: { screen: 'weekly-rewards' }, observation, jpeg: jpeg(1) };
    assert.deepEqual(await read(), { view: frame.view, observation });
    for (const overrides of [{ auth: 'captcha' }, { blocker: 'unknown' }, { screenVerified: false },
      { screenVerified: undefined }, { blocker: undefined }, { stateKey: '' }]) {
      frame = { screen: 'test', observation: { ...observation, ...overrides }, jpeg: jpeg(2) };
      await read();
    }
    frame = { view: { screen: 'weekly-rewards' }, observation, jpeg: jpeg(3) };
    await read();
    frame.observation = { ...observation, stateKey: 'page-2' };
    await read();
    frame = { screen: 'event-rewards', observation, jpeg: jpeg(3) };
    await read();
    frame.observation = { ...observation, stateKey: 'claimed' };
    frame.jpeg = jpeg(4);
    await read();
    assert.equal((await readdir(path.join(home, 'incoming', session))).length, 3);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
