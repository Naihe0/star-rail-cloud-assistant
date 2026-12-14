import test from 'node:test';
import assert from 'node:assert/strict';
import { timeBankLabels } from './du-dialogue-labels.mjs';
import { inspectDuDialogue } from './du-dialogue.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';

function frame(id, { omit, previous = id, option = false, pad = 40 } = {}) {
  const width = 880 + 2 * pad, height = 495;
  const data = new Uint8Array(width * height * 4);
  const offset = (x, y) => 4 * ((x + pad) + y * width);
  for (const key of ['occurrence', 'timeBank', 'partOne', 'arrow', 'line' + id, 'prior' + previous]) {
    if (key === omit) continue;
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = timeBankLabels[key];
    const bytes = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = bytes[Math.floor((y + .5) * rows / h) * cols + Math.floor((x + .5) * cols / w)];
        data.set([value, value, value, 255], offset(left + x, top + y));
      }
    }
  }
  if (option) data.fill(255, offset(617, 325), offset(835, 325));
  return { width, height, data };
}

test('six Time Bank lines have stable per-room signatures across letterbox sizes', () => {
  for (let id = 1; id <= 6; id++) {
    const rgba = frame(id);
    const result = inspectDuDialogue(rgba, makeUniverseCanvas(rgba));
    assert.deepEqual(result, { kind: 'dialogue', phase: 'timeBank', signature: 'timeBank:' + id,
      at: [765 / 960, 334 / 495] });
    assert.equal(inspectDuDialogue(frame(id, { pad: 0 })).signature, result.signature);
  }
});

test('dialogue needs the occurrence, exact title, matching text and unobstructed arrow', () => {
  for (const omit of ['occurrence', 'timeBank', 'arrow', 'line5', 'prior5']) {
    assert.equal(inspectDuDialogue(frame(5, { omit })), null);
  }
  assert.equal(inspectDuDialogue(frame(5, { previous: 4 })), null);
  assert.equal(inspectDuDialogue(frame(5, { option: true })), null);
  assert.equal(inspectDuDialogue(frame(5, { option: true, omit: 'arrow' })), null);
  assert.equal(inspectDuDialogue(null), null);
  assert.equal(inspectDuDialogue(frame(1), makeUniverseCanvas(frame(1, { pad: 0 }))), null);
});
