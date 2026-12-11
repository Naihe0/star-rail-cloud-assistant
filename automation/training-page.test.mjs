import assert from 'node:assert/strict';
import test from 'node:test';
import codec from 'jpeg-js';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { recognizeTrainingPage } from './training-page.mjs';
import { trainingTemplates } from './training-templates.mjs';

// Draw only a panel anchor, the displayed activity digit and the five gifts.
// The fixture is generated in memory and contains no account screenshot.
function zeroActivityPanel() {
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
  drawPatch(trainingTemplates.glyphs[0][0].rows, 185, 201, 7, 10, true);
  for (const x of [372, 514, 655, 797, 939]) drawPatch(trainingTemplates.locked, x - 15, 166, 31, 31);
  return { width, height, data };
}

test('recognizes an empty daily panel from a compressed synthetic frame', async () => {
  const jpeg = codec.encode(zeroActivityPanel(), 90).data;
  const image = await decodeTrainingJpeg(jpeg);
  const result = recognizeTrainingPage(image);
  assert.deepEqual(result, { training: { activity: 0, tiers: Array(5).fill('locked') }, targets: [] });
  for (let row = 166; row < 197; row++) {
    image.data.fill(48, 4 * (row * image.width + 350), 4 * (row * image.width + 395));
  }
  assert.equal(recognizeTrainingPage(image), null);
});
