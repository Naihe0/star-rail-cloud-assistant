import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectWeeklyFrame } from './weekly-vision.mjs';
import { weeklyTemplates } from './weekly-templates.mjs';

function panel() {
  const width = 1280, height = 630;
  const data = new Uint8Array(width * height * 4);
  const set = (x, y, value) => data.set([value, value, value, 255], 4 * (y * width + x + 80));
  function draw(key, x, y, step = 2) {
    for (const [j, row] of weeklyTemplates[key].entries()) {
      for (let i = 0; i < row.length; i++) {
        set(x + i * step, y + j * step, parseInt(row[i], 16) * 17);
      }
    }
  }
  draw('title', 45, 191);
  draw('label', 84, 407);
  draw('now15000', 89, 425);
  draw('cap', 155, 425);
  for (let x = 91; x < 837; x++) set(x, 386, 180);
  for (let j = 0; j < 10; j++) {
    const x = Math.round(91 + 101.55 * j);
    draw('tier' + j, x - 20, 338);
    if (j < 8) {
      draw('tick', x - 15, 286);
      set(x, 386, 235);
    } else {
      draw('item' + j, x - 20, 283, 3);
      for (let y = 273; y < 326; y++) set(x - 33, y, 215);
    }
  }
  return { image: { width, height, data }, set, draw };
}

test('ten independent rewards with 15000 points and two locked stops', () => {
  const { image } = panel();
  const page = inspectWeeklyFrame(image);
  assert.equal(page.kind, 'weeklyRewards');
  assert.equal(page.currentPoints, 15000);
  assert.equal(page.maxPoints, 18000);
  assert.equal(page.unclaimedJade, 0);
  assert.deepEqual(page.tiers.map(t => t.status), [...Array(8).fill('claimed'), 'locked', 'locked']);
  assert.deepEqual(page.tiers.map(t => t.points), Array.from({ length: 10 }, (_, j) => (j + 1) * 1800));
});

test('an obscured check cannot count as collected or available', () => {
  const { image, set } = panel();
  for (let x = 172; x < 211; x++) for (let y = 282; y < 322; y++) set(x, y, 40);
  const page = inspectWeeklyFrame(image);
  assert.equal(page.currentPoints, 15000);
  assert.equal(page.tiers[1].status, 'unknown');
  assert.equal(page.unclaimedJade, null);
});

test('rejects a conflicting progress line, missing title or invalid input', () => {
  const { image, set } = panel();
  set(844, 386, 180);
  assert.equal(inspectWeeklyFrame(image).currentPoints, null);
  set(844, 386, 0);
  set(1005, 386, 235);
  assert.equal(inspectWeeklyFrame(image).currentPoints, null);
  for (let y = 190; y < 210; y++) for (let x = 41; x < 170; x++) set(x, y, 40);
  assert.equal(inspectWeeklyFrame(image), null);
  assert.equal(inspectWeeklyFrame({ ...image, height: 540 }), null);
  assert.equal(inspectWeeklyFrame(null), null);
});

test('check the jade icon, quantity and red notification before reporting 105 available', () => {
  const { image, draw, set } = panel();
  const x = Math.round(91 + 101.55 * 6);
  for (let y = 273; y < 326; y++) {
    set(x - 33, y, 220);
    for (let u = x - 21; u <= x + 26; u++) set(u, y, 100);
  }
  draw('jade', x - 14, 283);
  draw('item6', x - 20, 283, 3);
  draw('lit105', x - 11, 310, 1);
  draw('badge', x + 10, 278, 1);
  for (let j = 0; j < 16; j++) {
    for (let i = 0; i < 16; i++) {
      const o = ((278 + j) * image.width + x + 10 + i + 80) * 4;
      const gray = image.data[o];
      image.data[o] += Math.min(255 - gray, 91);
      image.data[o + 1] = image.data[o + 2] = Math.max(0, gray - 39);
    }
  }
  const page = inspectWeeklyFrame(image);
  assert.equal(page.tiers[6].status, 'unclaimed');
  assert.equal(page.tiers[6].stellarJade, 105);
  assert.equal(page.unclaimedJade, 105);
  for (let y = 310; y < 325; y++) for (let u = x - 12; u < x + 13; u++) set(u, y, 100);
  assert.equal(inspectWeeklyFrame(image).unclaimedJade, null);
});
