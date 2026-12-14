import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDuBoss } from './du-boss.mjs';
import { duBossTemplates, bossApproach, lockFeatures } from './du-boss-labels.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';
import { finalLabels } from './du-final-labels.mjs';
import { exitLabels } from './du-final-exit.mjs';
import { nearLabels } from './du-final-near.mjs';
import { resultLabels } from './du-result-labels.mjs';
import { inspectDuResult } from './du-result.mjs';
import { classifyGameFrame } from './observe-game.mjs';

const room = { kind: 'room', roomKind: 'boss', index: 4, prompt: null, door: null };
function scene(missing, samples = duBossTemplates) {
  const width = 960, height = 495;
  const data = new Uint8Array(width * height * 4);
  for (const [key, patch] of Object.entries(samples)) {
    if (key === missing) continue;
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = patch;
    const gray = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = gray[Math.floor((y + .5) * rows / h) * cols + Math.floor((x + .5) * cols / w)];
        data.set([v, v, v, 255], 4 * ((top + y) * width + 40 + left + x));
      }
    }
  }
  return { width, height, data };
}

const primary = labels => Object.fromEntries(Object.entries(labels).filter(([key]) => !/(Wide|Alt|Fit\d+)$/.test(key)));
test('final boss approach requires the third plane and a matching view, not a red target alone', () => {
  const last = { ...room, index: 13 };
  const samples = primary(finalLabels);
  const entry = scene(null, samples);
  assert.equal(inspectDuBoss(entry, null, last)?.action, 'forward');
  for (const missing of Object.keys(samples)) {
    assert.equal(inspectDuBoss(scene(missing, samples), null, last), null, missing);
  }
  for (const change of [{ index: 9 }, { prompt: 'door' }, { door: { kind: 'door', size: .67 } }]) {
    assert.equal(inspectDuBoss(entry, null, { ...last, ...change }), null);
  }
  const close = scene(null, { ...primary(nearLabels), finalAttack: samples.finalAttack });
  assert.equal(inspectDuBoss(close, null, last), null);
  for (let y = 128; y < 158; y++) for (let x = 398; x < 428; x++) {
    const i = 4 * (y * close.width + x + 40);
    const gray = close.data[i];
    close.data[i] = Math.min(255, gray + 94);
    close.data[i + 1] = close.data[i + 2] = Math.max(0, gray - 40);
  }
  assert.equal(inspectDuBoss(close, null, last)?.action, 'attack');
});

test('the open final portal requires a pair of eyes, panel, HUD and matching geometry', () => {
  const door = { kind: 'door', x: .477, y: .29, size: .16 };
  const last = { ...room, index: 13, door };
  const samples = { ...exitLabels, finalAttack: finalLabels.finalAttack };
  const image = scene(null, samples);
  assert.equal(inspectDuBoss(image, null, last)?.phase, 'exit');
  for (const prop of [{ size: .67 }, { x: .15 }, { y: .7 }, { kind: 'event' }]) {
    assert.equal(inspectDuBoss(image, null, { ...last, door: { ...door, ...prop } }), null);
  }
  for (const missing of Object.keys(samples)) {
    assert.equal(inspectDuBoss(scene(missing, samples), null, last), null, missing);
  }
});

// Each capture has exactly one mode title and one layout. Overlaying
// several titles on the same pixels tests the last rendered one only.
const receiptLabels = (mode, variant = '') => {
  const row = variant.startsWith('Wide') ? variant : '';
  const keys = ['success', 'report', 'menu' + row, 'save' + row,
    ...(mode === 'ordinary' ? ['ordinary' + variant, 'end' + variant] :
      ['cycle' + variant, 'thirteen' + variant])];
  return Object.fromEntries(keys.map(key => [key, resultLabels[key]]));
};

for (const [mode, variants] of [
  ['cyclical', ['', 'Alt', 'Wide', 'WideAlt', 'Fit1200', 'Fit1120', 'Fit960']],
  ['ordinary', ['1200', '1120', '960']],
]) {
  for (const variant of variants) test(mode + ' success ' + variant + ' requires the full receipt', () => {
    const labels = receiptLabels(mode, variant);
    assert.deepEqual(inspectDuResult(scene(null, labels)),
      { kind: 'duResult', index: 13, phase: 'success', signature: mode + ':13/13' });
    for (const missing of Object.keys(labels)) {
      assert.equal(inspectDuResult(scene(missing, labels)), null, missing);
    }
  });
}

test('the result-only scanner reads a receipt without inferring battle actions', async () => {
  assert.equal(inspectDuResult(null), null);
  const end = await classifyGameFrame(scene(null, receiptLabels('cyclical')), { scope: 'duResult' });
  assert.equal(end.kind, 'duResult');
  assert.equal(end.action, undefined);
  const partial = await classifyGameFrame(scene('save', receiptLabels('cyclical')), { scope: 'duResult' });
  assert.equal(partial.kind, 'unknown');
});

test('first boss approach requires the encounter, two side labels, closed exit and HUD', () => {
  const image = scene();
  const valid = inspectDuBoss(image, makeUniverseCanvas(image), room);
  assert.equal(valid?.action, 'forward');
  assert.equal(valid.key, 'w');
  assert.ok(valid.durationMs > 0 && valid.durationMs <= 800);
  assert.equal(valid.at, undefined);
  for (const missing of ['question', 'firstEnemy', 'sleep', 'reviver', 'workbench', 'attack']) {
    assert.equal(inspectDuBoss(scene(missing), null, room), null, missing);
  }
});

test('prompts, open doors, other rooms and missing room evidence suppress movement', () => {
  const image = scene();
  assert.equal(inspectDuBoss(image), null);
  assert.equal(inspectDuBoss(null, null, room), null);
  for (const change of [{ index: null }, { index: 7 }, { roomKind: 'combat' }, { door: {} }, { prompt: 'door' }]) {
    assert.equal(inspectDuBoss(image, null, { ...room, ...change }), null);
  }
});

test('the second boss requires a current target label, weakness row and both side labels', () => {
  const second = { ...room, index: 9 };
  const entries = Object.fromEntries(Object.entries(bossApproach).filter(([key]) => !key.endsWith('Alt')));
  const valid = inspectDuBoss(scene(null, entries), null, second);
  assert.equal(valid?.action, 'forward');
  assert.equal(valid.key, 'w');
  for (const missing of Object.keys(entries)) {
    assert.equal(inspectDuBoss(scene(missing, entries), null, second), null, missing);
  }
  assert.equal(inspectDuBoss(scene(null, entries), null, { ...second, prompt: 'door' }), null);
  assert.equal(inspectDuBoss(scene(null, entries), null, room), null);
});

test('only a close, red target ring together with the boss and attack icon supports a normal attack', () => {
  const second = { ...room, index: 9 };
  const entries = { attack: duBossTemplates.attack, ...Object.fromEntries(
    Object.entries(lockFeatures).filter(([key]) => !key.endsWith('Alt'))) };
  const image = scene(null, entries);
  assert.equal(inspectDuBoss(image, null, second), null);
  function tint(left, right) {
    for (let y = 169; y < 200; y++) {
      for (let x = left; x < right; x++) {
        const i = 4 * (y * image.width + x + 40);
        const value = image.data[i];
        image.data[i] = Math.min(255, value + 95);
        image.data[i + 1] = image.data[i + 2] = Math.max(0, value - 40);
      }
    }
  }
  tint(255, 270);
  assert.equal(inspectDuBoss(image, null, second), null);
  tint(270, 286);
  const valid = inspectDuBoss(image, null, second);
  assert.equal(valid?.action, 'attack');
  assert.equal(valid.phase, 'near');
  assert.deepEqual(valid.at, [(40 + 811) / 960, 447 / 495]);
  assert.equal(inspectDuBoss(image, null, { ...second, door: {} }), null);
  for (let y = 18; y < 35; y++) {
    const k = 4 * (y * image.width + 40 + 376);
    image.data.fill(0, k, k + 116 * 4);
  }
  assert.equal(inspectDuBoss(image, null, second), null);
});
