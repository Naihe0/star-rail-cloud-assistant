import test from 'node:test';
import assert from 'node:assert/strict';
import { deployFromBench } from './currency-deploy.mjs';

const frame = { screen: 'preparation', auth: 'ready', blocker: 'none', coordinateSpace: 'tab-click',
  capturedAt: 200, width: 600, height: 300, fromBench: [32, 262], toEmptySlot: [200, 100], count: 2, capacity: 3 };
function harness(rejectIndex) {
  const events = [], delays = [], observations = [];
  const cloud = { capabilities: { async get(capability) {
    assert.equal(capability, 'cdp');
    return { async send(method, params) {
      assert.equal(method, 'Input.dispatchMouseEvent');
      events.push(params);
      if (events.length === rejectIndex) throw new Error('interrupted');
    } };
  } } };
  const game = { async getAXState(options) { observations.push(options); } };
  const options = { now: () => 250, wait: async ms => { delays.push(ms); } };
  return { events, delays, observations, drag: f => deployFromBench(cloud, game, f, options) };
}

test('one paced drag releases at the selected slot and requests a fresh formation count', async () => {
  const h = harness();
  assert.deepEqual(await h.drag(frame), { expectedCount: 3 });
  assert.equal(h.events.length, 15);
  assert.equal(h.events[1].type, 'mousePressed');
  assert.ok(h.events.slice(2, -1).every(e => e.type === 'mouseMoved' && e.button === 'left' && e.buttons === 1));
  assert.deepEqual(h.events.at(-1), { type: 'mouseReleased', x: 200, y: 100, button: 'left', buttons: 0, clickCount: 1 });
  assert.deepEqual(h.delays, [300, ...Array(12).fill(35), 180]);
  assert.deepEqual(h.observations, [{ emit: false }]);
});

test('checks screenshot evidence before input and releases on an interrupted drag', async () => {
  for (const change of [{ capturedAt: -20_000 }, { auth: 'expired' }, { count: 3 },
    { blocker: 'dialog' }, { coordinateSpace: 'resized' }, { toEmptySlot: [0, 300] }]) {
    const h = harness();
    await assert.rejects(h.drag({ ...frame, ...change }), /整备/);
    assert.equal(h.events.length, 0);
  }
  const h = harness(5);
  await assert.rejects(h.drag(frame), /interrupted/);
  assert.equal(h.events.at(-1).type, 'mouseReleased');
  assert.notEqual(h.events.at(-1).x, frame.toEmptySlot[0]);
  assert.deepEqual(h.observations, [{ emit: false }]);
});
