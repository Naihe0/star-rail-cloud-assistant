import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlanarResultObserver } from './planar-result.mjs';

test('a custom planar reference requires matching controls before binding Exit', () => {
  const width = 1120, height = 630;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const x = i / 4 % width, y = Math.floor(i / 4 / width);
    const value = (x * 71 + y * 31) % 251;
    data.set([value, value, value, 255], i);
  }
  const reference = { width, height, data };
  const observe = buildPlanarResultObserver(reference);
  assert.deepEqual(observe(reference), { screen: 'daily.staminaResult', exit: [418, 569] });
  assert.equal(buildPlanarResultObserver()(reference), null);
  for (let y = 540; y < 600; y++) data.fill(50, 4 * (y * width + 290), 4 * (y * width + 540));
  assert.equal(observe(reference), null);
});
