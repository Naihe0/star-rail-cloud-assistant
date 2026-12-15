import assert from 'node:assert/strict';
import test from 'node:test';
import { assignmentPatches } from './assignment-templates.mjs';
import {
  assignmentCloseAt, assignmentItems, matchesAssignmentReceipt, recognizeAssignmentPage,
} from './assignment-vision.mjs';

function panel(suffix = '') {
  const image = { width: 1280, height: 630, data: new Uint8Array(1280 * 630 * 4).fill(48) };
  function fill(x, y, width, height, color) {
    for (let dy = 0; dy < height; dy++) {
      for (let dx = 0; dx < width; dx++) {
        image.data.set(color, 4 * ((y + dy) * image.width + 80 + x + dx));
      }
    }
  }
  function draw({ x, y, step, rows }) {
    for (const [j, row] of rows.entries()) {
      for (let i = 0; i < row.length; i++) {
        const value = parseInt(row[i], 16) * 17;
        fill(x + i * step, y + j * step, step, step, [value, value, value, 255]);
      }
    }
  }
  draw(assignmentPatches['title' + suffix]);
  draw(assignmentPatches['activeSlots' + suffix]);
  draw(assignmentPatches['rewardHeading' + suffix]);
  function claimButton() {
    fill(748, 521, 252, 41, [255, 202, 79, 255]);
    const patch = assignmentPatches['claimLabel' + suffix];
    for (const [j, row] of patch.rows.entries()) {
      for (let i = 0; i < row.length; i++) {
        const value = parseInt(row[i], 16) * 17;
        if (value < 170) fill(patch.x + i * 2, patch.y + j * 2, 2, 2, [value, value, value, 255]);
      }
    }
  }
  return { image, fill, draw, claimButton };
}

test('Chinese assignments distinguish ready and empty states without inferring a receipt', () => {
  const ready = panel('Zh');
  assert.equal(recognizeAssignmentPage(ready.image), null);
  ready.claimButton();
  assert.deepEqual(recognizeAssignmentPage(ready.image), { kind: 'assignments', readyCount: 1, claimAt: [955, 541] });
  assert.equal(assignmentItems(ready.image), null);
  const done = panel('Zh');
  done.draw(assignmentPatches.zeroProgressZh);
  done.draw(assignmentPatches.emptyHintZh);
  assert.equal(recognizeAssignmentPage(done.image), null);
  done.fill(852, 430, 40, 32, [132, 132, 132, 255]);
  assert.deepEqual(recognizeAssignmentPage(done.image), { kind: 'assignments', readyCount: 0, claimAt: null });
});

test('a single gold Claim Rewards button collects the shared batch for four active assignments', () => {
  const { image, fill, draw, claimButton } = panel();
  assert.equal(recognizeAssignmentPage(image), null);
  fill(748, 521, 252, 41, [255, 202, 79, 255]);
  assert.equal(recognizeAssignmentPage(image), null);
  claimButton();
  assert.deepEqual(recognizeAssignmentPage(image), { kind: 'assignments', readyCount: 1, claimAt: [955, 541] });
  draw(assignmentPatches.close);
  assert.equal(assignmentCloseAt(image), null);
  assert.equal(assignmentItems(image), null);
  fill(648, 470, 37, 30, [75, 60, 55, 255]);
  assert.equal(recognizeAssignmentPage(image), null);
  draw(assignmentPatches.activeSlots);
  draw(assignmentPatches.claimLabel);
  assert.equal(recognizeAssignmentPage(image), null);
});

test('the empty state needs its hourglass, zero progress, hint and active assignment labels', () => {
  const { image, fill, draw } = panel();
  draw(assignmentPatches.zeroProgress);
  draw(assignmentPatches.emptyHint);
  assert.equal(recognizeAssignmentPage(image), null);
  fill(852, 430, 40, 32, [132, 132, 132, 255]);
  assert.deepEqual(recognizeAssignmentPage(image), { kind: 'assignments', readyCount: 0, claimAt: null });
  assert.equal(assignmentCloseAt(image), null);
  draw(assignmentPatches.close);
  assert.deepEqual(assignmentCloseAt(image), [1169, 38]);
  assert.equal(assignmentItems(image), null);
  fill(25, 20, 139, 45, [14, 14, 14, 255]);
  assert.equal(recognizeAssignmentPage(image), null);
  assert.equal(recognizeAssignmentPage({ ...image, width: 800 }), null);
  assert.equal(recognizeAssignmentPage(null), null);
});

test('only four matching item images in any order confirm the shared reward', () => {
  const before = panel(), receipt = panel();
  before.claimButton();
  const white = [233, 233, 233, 255];
  function icon(frame, x, y, id) {
    frame.fill(x - 22, y - 22, 45, 45, [55, 55, 55, 255]);
    const left = id % 2 === 0 ? -18 : 2;
    const top = id < 2 ? -18 : 2;
    frame.fill(x + left, y + top, 17, 17, white);
  }
  function card(x, id) {
    receipt.fill(x - 30, 274, 60, 2, white);
    receipt.fill(x - 30, 354, 60, 2, white);
    icon(receipt, x, 307, id);
  }
  [766, 838, 911, 983].forEach((x, id) => icon(before, x, 460, id));
  const samples = assignmentItems(before.image);
  assert.equal(samples.length, 4);
  card(396, 2);
  card(505, 1);
  card(615, 3);
  assert.equal(matchesAssignmentReceipt(receipt.image, samples), false);
  card(724, 0);
  assert.equal(matchesAssignmentReceipt(receipt.image, samples), true);
  assert.equal(matchesAssignmentReceipt(receipt.image, [samples[0], ...samples.slice(0, 3)]), false);
  assert.equal(matchesAssignmentReceipt(receipt.image, null), false);
  card(724, 2);
  assert.equal(matchesAssignmentReceipt(receipt.image, samples), false);
  card(724, 0);
  card(287, 1);
  assert.equal(matchesAssignmentReceipt(receipt.image, samples), false);
});
