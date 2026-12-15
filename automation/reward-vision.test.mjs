import assert from 'node:assert/strict';
import test from 'node:test';
import codec from 'jpeg-js';
import { runDailyClaims } from './daily-claims.mjs';
import { recognizeRewardPage } from './reward-vision.mjs';
import { rewardNumbers, rewardPatches } from './reward-templates.mjs';

// Synthetic viewport with side bars. Paint only the relevant visual evidence.
function fixture() {
  const image = { width: 1280, height: 630, data: new Uint8Array(1280 * 630 * 4).fill(55) };
  function draw({ rows, x, y, step = 1 }, brightness = 1) {
    for (const [j, row] of rows.entries()) {
      for (let i = 0; i < row.length; i++) {
        const value = Math.round(parseInt(row[i], 16) * 17 * brightness);
        const pos = 4 * ((y + j * step) * image.width + 80 + x + i * step);
        for (let offset = 0; offset < step; offset++) {
          image.data.fill(value, pos + 4 * offset * image.width, pos + 4 * (offset * image.width + step));
        }
      }
    }
  }
  function number(amount, x, y) {
    const { rows } = rewardNumbers.find(candidate => candidate.amount === amount);
    draw({ rows, x: x - 14, y: y - 5 });
  }
  function notice() {
    draw({ rows: ['00fff'.repeat(22), '00fff'.repeat(22)], x: 504, y: 313 });
  }
  return { image, draw, number, notice };
}

test('Express Supply requires its full prompt and distinguishes the seal from the 90 Jade receipt', () => {
  const { image, draw, number, notice } = fixture();
  draw(rewardPatches.supplyTitle);
  draw(rewardPatches.supplyPrompt);
  assert.equal(recognizeRewardPage(image), null);
  draw(rewardPatches.supplyIcon);
  assert.equal(recognizeRewardPage(image)?.jadeAmount, null);
  number(90, 560, 350);
  assert.deepEqual(recognizeRewardPage(image), {
    kind: 'supply', phase: 'receipt', jadeAmount: 90, dismissAt: [640, 545],
  });
  notice();
  assert.equal(recognizeRewardPage(image), null);

  const claim = fixture();
  claim.draw(rewardPatches.supplyTitle);
  claim.draw(rewardPatches.supplySeal);
  assert.equal(recognizeRewardPage(claim.image), null);
  claim.draw(rewardPatches.supplyPrompt);
  assert.deepEqual(recognizeRewardPage(claim.image), {
    kind: 'supply', phase: 'claimable', jadeAmount: null, dismissAt: [640, 545],
  });
});

test('receipt requires its own close hint and reads count only under the matching icon', () => {
  const { image, draw, number, notice } = fixture();
  assert.equal(recognizeRewardPage(image), null);
  draw(rewardPatches.itemsTitle);
  number(60, 396, 345);
  assert.equal(recognizeRewardPage(image), null);
  draw(rewardPatches.closePrompt);
  assert.equal(recognizeRewardPage(image)?.jadeAmount, null);
  draw(rewardPatches.jadeIcon);
  assert.deepEqual(recognizeRewardPage(image), {
    kind: 'itemsObtained', phase: 'receipt', jadeAmount: 60, dismissAt: [640, 465],
  });
  number(40, 396, 345);
  assert.equal(recognizeRewardPage(image)?.jadeAmount, 40);
  notice();
  assert.equal(recognizeRewardPage(image), null);
});

test('Chinese supply and item receipts require matching text and the correct icon', () => {
  const claim = fixture();
  claim.draw(rewardPatches.supplyTitleZh);
  claim.draw(rewardPatches.supplySeal);
  assert.equal(recognizeRewardPage(claim.image), null);
  claim.draw(rewardPatches.supplyPromptZh);
  assert.equal(recognizeRewardPage(claim.image)?.phase, 'claimable');
  claim.draw(rewardPatches.supplyIcon);
  claim.number(90, 560, 350);
  assert.equal(recognizeRewardPage(claim.image)?.jadeAmount, 90);
  const receipt = fixture();
  receipt.draw(rewardPatches.itemsTitleZh);
  receipt.draw(rewardPatches.closePrompt);
  assert.equal(recognizeRewardPage(receipt.image), null);
  receipt.draw(rewardPatches.closePromptZh);
  assert.equal(recognizeRewardPage(receipt.image)?.jadeAmount, null);
  receipt.draw(rewardPatches.jadeIcon);
  receipt.number(40, 396, 345);
  assert.equal(recognizeRewardPage(receipt.image)?.jadeAmount, 40);
});

test('a partly faded title cannot authorize closing an otherwise readable receipt', () => {
  const { image, draw, number } = fixture();
  draw({ ...rewardPatches.itemsTitle, y: 102 }, 0.62);
  draw(rewardPatches.closePrompt);
  draw(rewardPatches.jadeIcon);
  number(30, 396, 345);
  assert.deepEqual(recognizeRewardPage(image), {
    kind: 'itemsObtained', phase: 'receipt', jadeAmount: 30, dismissAt: null,
  });
  assert.equal(recognizeRewardPage({ ...image, height: 500 }), null);
  assert.equal(recognizeRewardPage(null), null);
});

test('supply requires permission and a preceding click, and a repeated receipt is credited once', async t => {
  let time = 5000;
  t.mock.method(Date, 'now', () => ++time);
  const scope = { sessionId: 'demo', cycleId: 'today' };
  function supply(receipt) {
    const f = fixture();
    f.draw(rewardPatches.supplyTitle);
    f.draw(rewardPatches.supplyPrompt);
    f.draw(receipt ? rewardPatches.supplyIcon : rewardPatches.supplySeal);
    if (receipt) f.number(90, 560, 350);
    return codec.encode(f.image, 97).data;
  }
  const prompt = supply(false), receipt = supply(true);
  async function run(sequence, allowSupply) {
    const clicks = [], saved = [];
    const tab = { click: point => clicks.push(point), getAXState() {} };
    const observe = () => sequence.length ? { jpeg: sequence.shift(), observation: {
      ...scope, capturedAt: Date.now(), auth: 'ready', blocker: 'none',
      coordinateSpace: 'tab-click', width: 2560, height: 1260,
    } } : { observation: { auth: 'captcha' } };
    const result = await runDailyClaims(tab, { ...scope, observe, allowSupply,
      onReceipt: (event, jpeg) => { assert.deepEqual(jpeg, receipt); saved.push(event.jade); } });
    return { result, clicks, saved };
  }
  for (const [frames, allowed] of [[[prompt], false], [[receipt], true]]) {
    const { result, clicks, saved } = await run(frames, allowed);
    assert.equal(result.mode, 'agent');
    assert.deepEqual(clicks, []);
    assert.deepEqual(saved, []);
  }
  const { result, clicks, saved } = await run([prompt, prompt, receipt, receipt], true);
  assert.equal(result.mode, 'stop');
  assert.deepEqual(saved, [90]);
  assert.equal(result.stats.repeats, 2);
  assert.deepEqual(clicks, [[1280, 1090], [1280, 1090]]);
});
