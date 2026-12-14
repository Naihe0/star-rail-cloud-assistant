import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectActivityFrame } from './activity-vision.mjs';
import { activityTemplates } from './activity-templates.mjs';

function guide() {
  const width = 1280, height = 630;
  const data = new Uint8Array(width * height * 4).fill(238);
  const set = (x, y, color) => data.set(color, 4 * (y * width + x + 80));
  function draw(key, x, y, step = 2) {
    for (const [j, row] of activityTemplates[key].entries()) {
      for (let i = 0; i < row.length; i++) {
        const value = parseInt(row[i], 16) * 17;
        set(x + i * step, y + j * step, [value, value, value, 255]);
      }
    }
  }
  draw('tab', 66, 88);
  draw('heading', 221, 84);
  draw('jade', 307, 141);
  draw('denominator', 561, 139, 1);
  [3, 8, 6, 5].forEach((digit, i) => draw('digit' + digit, 494 + 17 * i, 132, 1));
  for (let x = 308; x < 493; x++) set(x, 164, [255, 190, 30, 255]);
  function row(y) {
    draw('progress', 849, y - 5);
    draw('badge', 792, y - 21, 3);
    draw('points', 353, y - 18);
    draw('amount0_225', 930, y - 8, 1);
    draw('arrow', 1018, y - 12);
  }
  return { image: { width, height, data }, draw, row, set };
}

test('a timed active row can be reviewed while story and countdown rows are excluded', () => {
  const { image, draw, row } = guide();
  row(328);
  draw('main', 354, 332);
  row(401);
  draw('clock', 353, 404, 1);
  row(510);
  draw('countdown', 353, 516);
  const result = inspectActivityFrame(image);
  assert.deepEqual(result.jade, { current: 3865, total: 6380 });
  assert.deepEqual(result.rows.map(row => row.status), ['mainStory', 'candidate', 'comingSoon']);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].remaining, 225);
  assert.deepEqual(result.candidates[0].region, [298, 369, 850, 64]);
});

test('unrecognized numbers, missing timers and inconsistent period bars stay unresolved', () => {
  const { image, row, set } = guide();
  row(328);
  for (let x = 308; x < 493; x++) set(x, 164, [140, 140, 140, 255]);
  for (let y = 319; y < 340; y++) {
    for (let x = 925; x < 982; x++) set(x, y, [255, 255, 255, 255]);
  }
  const result = inspectActivityFrame(image);
  assert.equal(result.jade, null);
  assert.equal(result.rows[0].remaining, null);
  assert.equal(result.hasUnknown, true);
  assert.deepEqual(result.candidates, []);
  assert.equal(inspectActivityFrame({ ...image, height: 500 }), null);
  assert.equal(inspectActivityFrame(null), null);
});

test('a partial progress bar disqualifies a visually matching zero suffix', () => {
  const { image, row, draw, set } = guide();
  row(401);
  draw('clock', 353, 404, 1);
  for (let x = 854; x < 910; x++) set(x, 416, [245, 181, 29, 255]);
  const result = inspectActivityFrame(image);
  assert.equal(result.rows[0].current, null);
  assert.deepEqual(result.candidates, []);
  assert.equal(result.hasUnknown, true);
});
