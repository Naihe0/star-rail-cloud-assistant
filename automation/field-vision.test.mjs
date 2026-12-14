import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectFieldFrame } from './field-vision.mjs';
import { fieldTemplates } from './field-templates.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';

function read(...names) {
  const pad = 42;
  const width = 880 + 2 * pad, height = 495;
  const data = new Uint8ClampedArray(4 * width * height);
  for (const name of names) {
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = fieldTemplates[name];
    const gray = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = gray[Math.floor(y * rows / h) * cols + Math.floor(x * cols / w)];
        const k = 4 * ((top + y) * width + pad + left + x);
        data.set([value, value, value, 255], k);
      }
    }
  }
  const rgba = { width, height, data };
  const result = inspectFieldFrame(rgba);
  assert.deepEqual(inspectFieldFrame(rgba, makeUniverseCanvas(rgba)), result);
  return result;
}

test('the ordinary field requires chat and supporting icons, with no loot banner', () => {
  assert.deepEqual(read('chat', 'phone'), { kind: 'field' });
  assert.deepEqual(read('chat', 'team', 'bag'), { kind: 'field' });
  assert.equal(read('team', 'bag'), null);
  assert.equal(read('chat', 'bag'), null);
  for (const name of ['receipt', 'closeText']) assert.equal(read('chat', 'phone', name), null);
});

test('navigation and the mission journal need two separate anchors', () => {
  for (const [kind, title, controls] of [
    ['map', 'navigation', 'mapIcons'],
    ['missions', 'missions', 'atlas'],
    ['missions', 'missionsLight', 'atlasWide'],
  ]) {
    assert.deepEqual(read(title, controls), { kind });
    assert.equal(read(title), null);
    assert.equal(read(controls), null);
  }
});

test('invalid or blank observations stay unknown', () => {
  assert.equal(read(), null);
  assert.equal(inspectFieldFrame(), null);
  assert.equal(inspectFieldFrame({ width: 880, height: 495, data: new Uint8Array(40) }), null);
});
