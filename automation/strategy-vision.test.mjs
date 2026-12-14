import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectStrategyFrame, compareStrategyFrame } from './strategy-vision.mjs';
import { strategyTemplates } from './strategy-templates.mjs';

function frame() {
  const width = 960, height = 495;
  return { width, height, data: new Uint8Array(width * height * 4) };
}

// Rebuild only the small labels with 40 px side bars. The order is deliberately
// different from the source samples, so positions cannot substitute for names.
function stamp(image, key, offset = 0) {
  const { box: [x, y, w, h], grid: [cols, rows], pixels } = strategyTemplates[key];
  const bytes = Buffer.from(pixels, 'base64');
  for (let v = -1; v <= h; v++) {
    for (let u = -1; u <= w; u++) {
      const row = Math.min(rows - 1, Math.max(0, Math.floor((v + .5) * rows / h)));
      const col = Math.min(cols - 1, Math.max(0, Math.floor((u + .5) * cols / w)));
      const pixel = bytes[row * cols + col];
      const i = ((v + y) * image.width + 40 + offset + x + u) * 4;
      image.data.set([pixel, pixel, pixel, 255], i);
    }
  }
  // Compensate for the label scorer averaging the left and lower neighbors.
  for (let row = rows - 1; row >= 0; row--) {
    for (let col = 0; col < cols; col++) {
      const sx = Math.floor((col + .5) * w / cols) + 40 + offset + x;
      const sy = Math.floor((row + .5) * h / rows) + y;
      const i = (sy * image.width + sx) * 4;
      const other = image.data[i - 4] + image.data[i + image.width * 4];
      const value = Math.round(Math.max(0, Math.min(255, 2 * bytes[row * cols + col] - other / 2)));
      image.data.set([value, value, value, 255], i);
    }
  }
}

const scope = { family: 'currency', season: 'Voyage Into the Canvas', runMode: 'overclock',
  version: '4.7', state: { investmentGoal: 'damage' } };

test('isolated labels and unrelated pages do not establish a strategy page', () => {
  assert.equal(inspectStrategyFrame(null), null);
  const image = frame();
  assert.equal(inspectStrategyFrame(image), null);
  stamp(image, 'strategy');
  assert.equal(inspectStrategyFrame(image), null);
});

test('investment cards follow their titles and descriptions, not the old slot order', () => {
  const image = frame();
  stamp(image, 'strategy');
  stamp(image, 'investmentHeader');
  for (const [name, offset] of [['Trauma Team', -229], ['Obstinate', 229], ['Market Vitality', 0]]) {
    stamp(image, name, offset);
    stamp(image, name + '-detail', offset);
  }
  const result = inspectStrategyFrame(image);
  assert.equal(result.kind, 'strategy');
  assert.deepEqual(result.candidates.map(c => c.name), ['Trauma Team', 'Obstinate', 'Market Vitality']);
  assert.deepEqual(compareStrategyFrame(result, scope).preferredIds, ['left']);
  assert.deepEqual(compareStrategyFrame(result, { ...scope, version: 'unknown' }).preferredIds, []);
  assert.equal('action' in result, false);

  for (let y = 238; y < 263; y++) {
    image.data.fill(0, (y * image.width + 400) * 4, (y * image.width + 560) * 4);
  }
  const partial = inspectStrategyFrame(image);
  assert.equal(partial.complete, false);
  assert.equal(partial.candidates[1].name, undefined);
  assert.deepEqual(partial.reviewRegions, [{ left: 393, top: 215, width: 174, height: 160 }]);
  assert.deepEqual(compareStrategyFrame(partial, scope).preferredIds, []);
});

test('a known path with an unfamiliar title is a partial read, not a ranked choice', () => {
  const image = frame();
  stamp(image, 'blessingHeader');
  stamp(image, 'blessingSub');
  stamp(image, 'elation');
  stamp(image, 'hunt');
  stamp(image, 'harmony');
  stamp(image, 'Arrows Leap Like Meteors');
  stamp(image, 'Serene Storm');
  const view = inspectStrategyFrame(image);
  assert.equal(view.choiceKind, 'blessing');
  assert.equal(view.candidates[0].path, 'elation');
  assert.equal(view.candidates[0].name, undefined);
  assert.equal(view.complete, false);
  assert.equal(view.reviewRegions.length, 1);
  const context = { family: 'divergent', expansion: 'arcadian_chronicles', version: '4.7',
    state: { equation: 'Comet Handler', paths: { hunt: 3, elation: 2 } } };
  assert.deepEqual(compareStrategyFrame(view, context).preferredIds, []);
  stamp(image, "Long Day's Journey into Day");
  const complete = inspectStrategyFrame(image);
  assert.deepEqual(compareStrategyFrame(complete, context).preferredIds, ['middle']);
});
