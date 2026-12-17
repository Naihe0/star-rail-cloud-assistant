import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { setImmediate as next } from 'node:timers/promises';
import { runTravelConsole } from '../native/travel-console.mjs';

const first = { flow: 'travel', reviewId: 'a'.repeat(24) };
const second = { flow: 'travel', reviewId: 'b'.repeat(24) };
function start({ run, readLeg, idleMs, signal } = {}) {
  const input = new PassThrough(),
    events = [],
    calls = [],
    files = [];
  const runner = {
    startupMs: 1500,
    run: async (request) => {
      calls.push(request.reviewId);
      return run ? run() : { mode: 'agent', reason: 'near-marker' };
    },
    close: async () => calls.push('close'),
  };
  const done = runTravelConsole({
    runner,
    input,
    signal,
    idleMs,
    emit: (e) => events.push(e),
    readLeg: async (name) => {
      files.push(name);
      return readLeg ? readLeg(name) : name === 'one' ? first : second;
    },
  });
  return { input, events, calls, files, done };
}

test('the console drops queued commands without even reading them', async () => {
  const h = start();
  assert.deepEqual(h.events, [{ event: 'ready', startupMs: 1500 }]);
  h.input.write('one\r\ntwo\n');
  await next();
  assert.equal(h.events[1].reason, 'busy');
  assert.equal(h.events[2].event, 'result');
  assert.deepEqual(h.files, ['one']);
  h.input.write('one\n');
  await next();
  assert.equal(h.events.at(-1).reason, 'invalid-or-used-review');
  h.input.write('two\n');
  await next();
  h.input.write('end\n');
  assert.equal(await h.done, 'end');
  assert.deepEqual(h.calls, [first.reviewId, second.reviewId, 'close']);
  assert.equal(h.events.at(-1).event, 'closed');
});

test('the warm console only accepts names for local reviewed travel', async () => {
  const h = start({
    readLeg: (name) => {
      if (name === 'missing') throw Error('private path');
      return name === 'daily' ? { ...first, flow: 'stage' } : { ...first, reviewId: 'old' };
    },
  });
  for (const invalid of [
    '',
    '../one',
    'one.json',
    'AUX',
    'aux',
    'com1',
    'a b',
    'a'.repeat(49),
    'c:\\foo',
    'a/b',
  ]) {
    h.input.write(invalid + '\n');
    assert.equal(h.events.at(-1).reason, 'invalid-name');
  }
  for (const name of ['daily', 'bad-id', 'missing']) {
    h.input.write(name + '\n');
    await next();
  }
  h.input.end();
  assert.equal(await h.done, 'eof');
  assert.deepEqual(h.files, ['daily', 'bad-id', 'missing']);
  assert.deepEqual(h.calls, ['close']);
  assert.ok(!JSON.stringify(h.events).includes('private path'));
});
test('an auth stop or uncertain input shuts down the console and conveys the reason', async () => {
  for (const result of [
    { mode: 'stop', reason: 'captcha' },
    { mode: 'agent', reason: 'input-uncertain' },
    { mode: 'agent', reason: 'observation-error' },
  ]) {
    const h = start({ run: () => result });
    h.input.write('one\n');
    assert.equal(await h.done, result.mode === 'stop' ? 'stop' : 'interrupted');
    assert.deepEqual(h.events[1].result, result);
    assert.deepEqual(h.calls, [first.reviewId, 'close']);
  }
  const h = start({
    run: () => {
      throw Error('execution-failed');
    },
  });
  h.input.write('one\n');
  assert.equal(await h.done, 'review-or-execution-error');
  assert.deepEqual(h.calls, [first.reviewId, 'close']);
});
test('idle shutdown or terminal loss cancels a request being read', async () => {
  const idle = start({ idleMs: 10 });
  assert.equal(await idle.done, 'idle');
  assert.deepEqual(idle.calls, ['close']);
  for (const command of ['end', 'eof', 'cancelled']) {
    const stop = new AbortController(),
      file = Promise.withResolvers();
    const h = start({ signal: stop.signal, readLeg: () => file.promise });
    h.input.write('one\n');
    if (command === 'end') h.input.write('end\n');
    if (command === 'eof') h.input.end();
    if (command === 'cancelled') stop.abort();
    await next();
    file.resolve(first);
    assert.equal(await h.done, command);
    assert.deepEqual(h.calls, ['close']);
  }
});
