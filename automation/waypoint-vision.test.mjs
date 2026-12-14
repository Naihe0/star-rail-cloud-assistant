import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectWaypointFrame } from './waypoint-vision.mjs';
import { waypointTemplates } from './waypoint-templates.mjs';
import { compareStrategyFrame } from './strategy-vision.mjs';

function example(labels) {
  const width = 880, height = 495;
  const data = new Uint8Array(width * height * 4);
  for (const label of labels) {
    const [key, shift] = Array.isArray(label) ? label : [label, 0];
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = waypointTemplates[key];
    const bytes = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = bytes[Math.floor((y + .5) * rows / h) * cols + Math.floor((x + .5) * cols / w)];
        data.set([value, value, value, 255], 4 * ((top + y) * width + left + x + shift));
      }
    }
  }
  return { width, height, data };
}

const scope = { family: 'divergent', version: '4.7', expansion: 'arcadian_chronicles',
  state: { mask: 'Camera Mask' } };

test('a single header is insufficient and animated pass labels cannot trigger ranking', () => {
  assert.equal(inspectWaypointFrame(null), null);
  assert.equal(inspectWaypointFrame(example(['header'])), null);
  const view = inspectWaypointFrame(example(['header', 'info', 'CombatIcon', 'AberrationIcon', 'StoreIcon']));
  assert.equal(view?.kind, 'strategy');
  assert.equal(view.choiceKind, 'route');
  assert.equal(view.complete, false);
  assert.equal(view.reviewRegions.length, 3);
  assert.deepEqual(compareStrategyFrame(view, scope).preferredIds, []);
});

test('route advice requires a verified objective or supporting mask and a complete candidate list', () => {
  const route = inspectWaypointFrame(example(['header', 'info', 'Combat', 'CombatIcon', 'Aberration',
    'AberrationIcon', 'Store', 'StoreIcon', ['one', -121], 'one', ['one', 121], 'highlight']));
  assert.deepEqual(route.candidates.map(c => c.domain), ['combat', 'aberration', 'store']);
  assert.deepEqual(compareStrategyFrame(route, scope).preferredIds, ['middle']);
  assert.deepEqual(compareStrategyFrame(route, { ...scope, state: {} }).preferredIds, []);
  assert.deepEqual(compareStrategyFrame({ ...route, complete: false }, scope).preferredIds, []);
});
