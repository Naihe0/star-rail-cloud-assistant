import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { fieldTemplates } from './field-templates.mjs';
import { storyTemplates } from './story-templates.mjs';
import { inspectStoryFrame } from './story-vision.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';

// Build only the controls being tested, with no personal captures or text.
function fixture(names, { scale = 1, color = 'blue' } = {}) {
  const pad = 42, width = 880 * scale + 2 * pad, height = 495 * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const item of names) {
    const [name, dy = 0] = Array.isArray(item) ? item : [item];
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = storyTemplates[name] ?? fieldTemplates[name];
    const gray = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h * scale; y++) {
      for (let x = 0; x < w * scale; x++) {
        const v = gray[Math.floor(y * rows / (h * scale)) * cols + Math.floor(x * cols / (w * scale))];
        const k = 4 * (((top + dy) * scale + y) * width + pad + left * scale + x);
        if (name === 'diamond' && color === 'blue') data.set([v - 35, v + 10, v + 37, 255], k);
        else if (name === 'diamond' && color === 'gold') data.set([v + 77, v + 32, v - 65, 255], k);
        else data.set([v, v, v, 255], k);
      }
    }
  }
  return { width, height, data };
}

function read(names, options) {
  const frame = fixture(names, options);
  const result = inspectStoryFrame(frame);
  assert.deepEqual(inspectStoryFrame(frame, makeUniverseCanvas(frame)), result);
  return result;
}

const dialogue = ['log', 'settings', 'hide', 'fast'];
const options = ['one', 'two', 'arrow', ['arrow', 37]];
const journal = ['missions', 'atlas'];
const tracker = ['missionIcon', 'diamond', 'keyV', 'target'];

test('dialogue toolbar and numbered alternatives are evidence only', () => {
  for (const scale of [1, 2]) {
    assert.deepEqual(read([...dialogue, 'skip', ...options], { scale }), {
      kind: 'story', phase: 'dialogue', requiresReview: true, skipCandidate: true, optionsVisible: true,
    });
  }
  assert.deepEqual(read([...dialogue, 'one', 'arrow']), {
    kind: 'story', phase: 'dialogue', requiresReview: true, skipCandidate: null, optionsVisible: null,
  });
  assert.equal(read(['fast', 'skip', 'hide', ...options]), null);
  assert.equal(read(['log', 'settings', ...options]), null);
});

test('journal tab and navigation labels must agree with independent controls', () => {
  assert.deepEqual(read([...journal, 'adventureTab', 'adventure', 'navigate']), {
    kind: 'story', phase: 'missions', requiresReview: true, missionTab: 'adventure', navigation: 'navigate',
  });
  assert.deepEqual(read([...journal, 'allTab', 'all', 'go', 'stopNav']), {
    kind: 'story', phase: 'missions', requiresReview: true, missionTab: 'all', navigation: 'tracked',
  });
  assert.deepEqual(read([...journal, 'allTab', 'adventure', 'go']), {
    kind: 'story', phase: 'missions', requiresReview: true, missionTab: 'unknown', navigation: 'unknown',
  });
  assert.equal(read(['adventureTab', 'adventure', 'navigate']), null);
});

test('blue target hint needs a mission icon, key and matching label on the same line', () => {
  for (const offset of [0, -12]) {
    const result = read(['missionIcon', 'diamond', ['keyV', offset], ['target', offset]]);
    assert.deepEqual(result, {
      kind: 'story', phase: 'trackedMission', requiresReview: true, marker: 'blue', missionTargetVisible: true,
    });
  }
  for (const omitted of tracker) assert.equal(read(tracker.filter(k => k !== omitted)), null);
  assert.equal(read(['missionIcon', 'diamond', 'keyV', ['target', -12]]), null);
});

test('main quest color, ambiguous markers and loot overlays suppress navigation', () => {
  for (const color of ['gold', 'gray']) assert.equal(read(tracker, { color }), null);
  for (const label of ['receipt', 'closeText']) assert.equal(read([...tracker, label]), null);
  assert.equal(read([...tracker, 'navigation', 'mapIcons']), null);
});

test('invalid frames and stale canvas dimensions stay unknown', () => {
  assert.equal(inspectStoryFrame(), null);
  assert.equal(inspectStoryFrame({ width: 880, height: 495, data: new Uint8Array(40) }), null);
  assert.equal(inspectStoryFrame(fixture(dialogue), makeUniverseCanvas(fixture(dialogue, { scale: 2 }))), null);
  assert.equal(read([]), null);
});
