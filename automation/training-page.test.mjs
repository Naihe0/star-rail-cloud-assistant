import assert from 'node:assert/strict';
import test from 'node:test';
import codec from 'jpeg-js';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { recognizeTrainingPage } from './training-page.mjs';
import { trainingTemplates } from './training-templates.mjs';

// Draw only a panel anchor, the displayed activity digit and the five gifts.
// The fixture is generated in memory and contains no account screenshot.
function dailyPanel({ amount = '0', ticks = false, badges = 6, mixed = false } = {}) {
  const width = 1120, height = 630;
  const data = new Uint8Array(width * height * 4).fill(48);
  const paint = (x, y, w, h, valueAt) => {
    for (let row = 0; row < h; row++) {
      for (let column = 0; column < w; column++) {
        const gray = valueAt(column, row);
        data.set([gray, gray, gray, 255], 4 * ((y + row) * width + x + column));
      }
    }
  };
  const drawPatch = (rows, x, y, w, h, glyph = false) => {
    paint(x, y, w, h, (column, row) => {
      const hex = rows[Math.floor(row * rows.length / h)][Math.floor(column * rows[0].length / w)];
      const value = parseInt(hex, 16);
      return glyph ? 232 - 14 * value : 17 * value;
    });
  };
  paint(138, 147, 850, 4, () => 215);
  drawPatch(trainingTemplates.tab, 199, 110, 27, 27);
  drawPatch(trainingTemplates.neighbor, 265, 109, 31, 30);
  paint(180, 199, 39, 20, () => 232);
  for (const [i, digit] of [...amount].entries()) {
    drawPatch(trainingTemplates.glyphs[digit][0].rows, 185 + i * 9, 201, 7, 10, true);
  }
  for (const x of [372, 514, 655, 797, 939]) {
    const icon = ticks ? (mixed && x === 797 ? 'claimable' : 'claimed') : 'locked';
    drawPatch(trainingTemplates[icon], x - 15, 166, 31, 31);
    if (!ticks) continue;
    for (let y = 166; y < 197; y++) for (let col = x - 15; col <= x + 15; col++) {
      const at = 4 * (y * width + col);
      const gray = data[at];
      data.set([Math.min(255, gray + 28), gray, Math.max(0, gray - 68), 255], at);
    }
    for (let n = 0; n < badges; n++) {
      data.set([230, 43, 40, 255], 4 * ((159 + 2 * Math.floor(n / 9)) * width + x + 3 + (n % 9) * 2));
    }
  }
  return { width, height, data };
}

test('recognizes an empty daily panel from a compressed synthetic frame', async () => {
  const jpeg = codec.encode(dailyPanel(), 90).data;
  const image = await decodeTrainingJpeg(jpeg);
  const result = recognizeTrainingPage(image);
  assert.deepEqual(result, { training: { activity: 0, tiers: Array(5).fill('locked') }, targets: [] });
  for (let row = 166; row < 197; row++) {
    image.data.fill(48, 4 * (row * image.width + 350), 4 * (row * image.width + 395));
  }
  assert.equal(recognizeTrainingPage(image), null);
});

test('noisy checkmarks have a read-only fallback at 500 with all five ticks', () => {
  const options = { amount: '500', ticks: true };
  for (const badges of [4, 6, 9, 12]) {
    assert.deepEqual(recognizeTrainingPage(dailyPanel({ ...options, badges }), {readCards:true}), {
      training: { activity:500, tiers:Array(5).fill('claimed') }, targets:[],
      cardRead: { cards:[], targets:[], complete:false },
    });
  }
  for (const change of [{badges:13}, {amount:'400'}, {mixed:true}]) {
    assert.equal(recognizeTrainingPage(dailyPanel({ ...options, ...change })), null);
  }
});
