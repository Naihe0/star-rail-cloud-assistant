import test from 'node:test';
import assert from 'node:assert/strict';
import { calyxTemplates } from './calyx-templates.mjs';
import { inspectCalyxResult } from './calyx-result.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';

function inspect(names, shifts = {}) {
  const pad = 51, width = 880 + 2 * pad, height = 495;
  const data = new Uint8ClampedArray(4 * width * height);
  for (const name of names) {
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = calyxTemplates[name];
    const gray = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = gray[Math.floor(y * rows / h) * cols + Math.floor(x * cols / w)];
        const k = 4 * ((top + y + (shifts[name] ?? 0)) * width + pad + left + x);
        data.set([value, value, value, 255], k);
      }
    }
  }
  const image = { width, height, data };
  const result = inspectCalyxResult(image);
  assert.deepEqual(inspectCalyxResult(image, makeUniverseCanvas(image)), result);
  return result;
}

test('Calyx needs the cycle and build labels beyond ordinary battle controls', () => {
  const names = ['completed', 'exit', 'repeat', 'lineup', 'cycle', 'build'];
  assert.deepEqual(inspect(names), { kind: 'battleResult', family: 'calyx', victory: true });
  for (const missing of names) assert.equal(inspect(names.filter(n => n !== missing)), null, missing);
  assert.equal(inspect(['completed', 'exit', 'repeat', 'lineup']), null);
});

test('Chinese calyx results require six labels including the cycle counter', () => {
  const names = ['completedZh', 'exitZh', 'repeatZh', 'lineupZh', 'cycleZh', 'buildZh'];
  assert.deepEqual(inspect(names), { kind: 'battleResult', family: 'calyx', victory: true });
  for (const missing of names) assert.equal(inspect(names.filter(n => n !== missing)), null, missing);
});

test('single Exit and Next Challenge layouts never count as Calyx', () => {
  const result = { kind: 'battleResult', family: 'challenge', victory: true };
  const shifted = { completed: 40 };
  const pair = ['completed', 'rewards', 'pairedExit', 'next', 'unlock'];
  assert.deepEqual(inspect(pair, shifted), result);
  for (const missing of pair) assert.equal(inspect(pair.filter(n => n !== missing), shifted), null, missing);
  const solo = ['completed', 'rewards', 'soloExit'];
  assert.deepEqual(inspect(solo, shifted), result);
  const goals = { completed: -3, rewards: 44 };
  assert.equal(inspect(solo, goals), null);
  assert.deepEqual(inspect([...solo, 'unlock'], goals), result);
});

test('a title, blank screen and incomplete frames remain unknown', () => {
  assert.equal(inspect(['completed']), null);
  assert.equal(inspect([]), null);
  assert.equal(inspectCalyxResult(undefined), null);
  assert.equal(inspectCalyxResult({ width: 880, height: 495, data: new Uint8Array(24) }), null);
});
