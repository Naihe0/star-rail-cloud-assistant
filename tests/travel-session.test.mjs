import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTravelSession } from '../native/travel-session.mjs';

const identity = { sessionId: 'demo', cycleId: 'one' };
const request = (reviewId = 'r1') => ({ ...identity, flow: 'travel', reviewId });
function fixture({ status = 'ready', execute, load, stop } = {}) {
  const calls = [];
  const used = new Set();
  let verify;
  const options = {
    ...identity,
    open: async (check) => {
      verify = check;
      return {
        game: {
          prepareUiDetector: async () => {
            calls.push('load');
            return { status };
          },
          closeUiDetector: async () => calls.push('close-ui'),
          closeDuDetector: async () => calls.push('close-du'),
        },
        tab: { stop: stop ?? (() => calls.push('stop')) },
        travel: async () => ({ mode: 'agent', binding: verify() }),
      };
    },
    load:
      load ??
      (async ({ reviewId }, replay) => {
        assert.equal(replay, false);
        if (used.has(reviewId)) throw Error('already-reviewed');
        used.add(reviewId);
        return () => reviewId;
      }),
    execute: execute ?? (async (_, run) => run()),
  };
  return { calls, start: () => createTravelSession(options), check: () => verify() };
}

test('repeated trips share one model and never reuse authority between requests', async () => {
  const f = fixture(),
    runner = await f.start();
  assert.equal(f.check().readOnly, true);
  assert.equal((await runner.run(request())).binding, 'r1');
  assert.equal(f.check().screenVerified, false);
  await assert.rejects(runner.run(request()), /already-reviewed/);
  assert.equal(f.check().readOnly, true);
  for (const patch of [{ flow: 'stage' }, { sessionId: 'another' }, { cycleId: 'tomorrow' }])
    await assert.rejects(runner.run({ ...request('r2'), ...patch }), /different-travel-session/);
  assert.equal((await runner.run(request('r2'))).binding, 'r2');
  await runner.close();
  await runner.close();
  assert.deepEqual(f.calls, ['load', 'stop', 'close-ui', 'close-du']);
  await assert.rejects(runner.run(request()), /closed/);
});
test('a paused or stopped session cannot queue another command', async () => {
  let done;
  const f = fixture({
    load: () =>
      new Promise((r) => {
        done = r;
      }),
  });
  const runner = await f.start(),
    first = runner.run(request());
  await assert.rejects(runner.run(request('r2')), /busy/);
  await runner.close();
  done(() => true);
  await assert.rejects(first, /closed/);
  assert.equal(f.check().readOnly, true);
});
test('fail closed after a lost input receipt, an auth stop or an unavailable model', async () => {
  for (const outcome of [
    { mode: 'stop' },
    { mode: 'agent', reason: 'input-uncertain' },
    { mode: 'agent', reason: 'observation-error' },
  ]) {
    const f = fixture({ execute: async () => outcome }),
      runner = await f.start();
    assert.deepEqual(await runner.run(request()), outcome);
    assert.equal(f.check().readOnly, true);
    await assert.rejects(runner.run(request()), /closed/);
    assert.deepEqual(f.calls, ['load', 'stop', 'close-ui', 'close-du']);
  }
  const f = fixture({ status: 'unavailable' });
  await assert.rejects(f.start(), /ui-required/);
  assert.deepEqual(f.calls, ['load', 'stop', 'close-ui', 'close-du']);
});

test('execution errors revoke the session even when no travel result was returned', async () => {
  const f = fixture({
    execute() {
      throw Error('lost-receipt');
    },
  });
  const runner = await f.start();
  assert.equal(runner.engine,'rules');
  assert.equal(runner.modelReady,undefined);
  await assert.rejects(runner.run(request()), /lost-receipt/);
  assert.equal(f.check().readOnly, true);
  await assert.rejects(runner.run(request('r2')), /closed/);
  assert.deepEqual(f.calls, ['load', 'stop', 'close-ui', 'close-du']);
});

test('each cleanup is attempted once even if stopping the adapter throws', async () => {
  const f = fixture({
    stop() {
      throw Error('stop-failed');
    },
  });
  const runner = await f.start();
  await assert.rejects(runner.close(), /stop-failed/);
  await assert.rejects(runner.close(), /stop-failed/);
  await assert.rejects(runner.run(request()), /closed/);
  assert.deepEqual(f.calls, ['load', 'close-ui', 'close-du']);
});

test('closing a running leg cancels it and waits for in-flight inference before cleanup', async () => {
  const started = Promise.withResolvers();
  const f = fixture({
    execute: async (_, travel, signal) => {
      started.resolve();
      await new Promise((done) => signal.addEventListener('abort', done, { once: true }));
      f.calls.push('cancelled');
      assert.equal(f.check().readOnly, true);
      return { mode: 'agent', reason: 'cancelled' };
    },
  });
  const runner = await f.start(),
    leg = runner.run(request());
  await started.promise;
  await runner.close();
  assert.equal((await leg).reason, 'cancelled');
  assert.deepEqual(f.calls, ['load', 'stop', 'cancelled', 'close-ui', 'close-du']);
});
