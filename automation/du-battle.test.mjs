import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDuBattle } from './du-battle.mjs';
import { duBattleTemplates } from './du-battle-samples.mjs';
import { roomTemplates } from './universe-room-templates.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';

const pad = 40;
const width = 880 + 2 * pad;
const height = 495;
function frame(...names) {
  const image = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  for (const name of names) stamp(image, name);
  return image;
}

// Render only text feature grids, with viewport bars. Reconstruct the three
// neighbouring samples of the label scorer, clamped to an 8-bit image.
function stamp(image, name, inverse = false, shift = 0) {
  const { box: [x, y, w, h], grid: [cols, rows], pixels } = duBattleTemplates[name] ?? roomTemplates[name];
  const bytes = Buffer.from(pixels, 'base64');
  const left = pad + x + shift;
  const value = (u, v) => {
    const original = bytes[v * cols + u];
    return inverse ? 255 - 1.45 * original : original;
  };
  const put = (i, n) => image.data.set([n, n, n, 255], i);
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      put(4 * ((y + v) * width + left + u), value(Math.floor((u + .5) * cols / w), Math.floor((v + .5) * rows / h)));
    }
  }
  for (let v = rows - 1; v >= 0; v--) {
    for (let u = 0; u < cols; u++) {
      const i = 4 * ((y + Math.floor((v + .5) * h / rows)) * width + left + Math.floor((u + .5) * w / cols));
      put(i, 2 * value(u, v) - .5 * (image.data[i - 4] + image.data[i + width * 4]));
    }
  }
}

test('victory text is required even with a recognizable blessing header', () => {
  assert.equal(inspectDuBattle(null), null);
  assert.equal(inspectDuBattle(frame()), null);
  assert.equal(inspectDuBattle(frame('blessing')).victory, null);
  assert.equal(inspectDuBattle(frame('blessing', 'bossWin')).victory, null);
  assert.equal(inspectDuBattle(frame('normalWin', 'normal')), null);
  for (const name of ['normal', 'boss']) {
    const image = frame('blessing', name + 'Win', name);
    const choice = { kind: 'blessing', action: 'review' };
    assert.deepEqual(inspectDuBattle(image, makeUniverseCanvas(image), { battle: null, choice }),
      { kind: 'choice', phase: 'blessing', victory: name, choice });
  }
});

test('automatic combat can be observed but never confers victory or a click', () => {
  const image = frame('blessing', 'normalWin', 'normal');
  assert.deepEqual(inspectDuBattle(image, null, { battle: { kind: 'battle', autoBattle: true } }),
    { kind: 'battle', phase: 'auto', autoBattle: true });
  for (const battle of [{ kind: 'battleResult', victory: true }, { kind: 'battle', autoBattle: false }]) {
    assert.equal(inspectDuBattle(image, null, { battle }).kind, 'review');
  }
});

test('a gray auto icon or combat cut-in only extends observation with corroborating HUD signals', () => {
  const wait = phase => ({ kind: 'battle', phase, autoBattle: null });
  assert.deepEqual(inspectDuBattle(frame('wave', 'turn', 'maskHud', 'dimAuto')), wait('locked'));
  assert.deepEqual(inspectDuBattle(frame('wave', 'turn', 'maskHud')), wait('cutIn'));
  assert.deepEqual(inspectDuBattle(frame('start', 'startMark')), wait('cutIn'));
  assert.equal(inspectDuBattle(frame('wave', 'turn')), null);
  assert.equal(inspectDuBattle(frame('maskHud', 'dimAuto')), null);
  assert.equal(inspectDuBattle(frame('start')), null);
});

test('a recognized notice needs the explicit close prompt and both receipt labels', () => {
  for (const [phase, names] of [
    ['maskLevelUp', ['wishpowerObtained', 'levelAdvanced', 'maskLeveledUp', 'maskPrompt', 'maskClose']],
    ['fragmentsObtained', ['items', 'fragment', 'closeLeft', 'closeRight']],
    ['curiosObtained', ['received', 'receivedLabel', 'closeLeft', 'closeRight']],
    ['blessingsLost', ['lost', 'lostLabel', 'closeLeft', 'closeRight']],
    ['equationInvalid', ['invalid', 'closeLeft', 'closeRight']],
    ['beaconDeployed', ['beaconDeployed', 'beaconTotal', 'closeLeft', 'closeRight']],
    ['waypointUpgrade', ['waypointUpgrade', 'waypointTotal', 'passCloseLeft', 'passCloseRight']],
    ['waypointUpgrade', ['waypointUpgrade', 'singleLevel', 'singleArrow', 'passCloseLeft', 'passCloseRight']],
    ['blessingObtained', ['blessingReceipt', 'blessingReceiptMark', 'closeLeft', 'closeRight']],
  ]) {
    const result = inspectDuBattle(frame(...names));
    assert.equal(result?.phase, phase);
    assert.equal(result?.kind, 'dismiss');
    assert.equal(result.at[0], .5);
    assert.ok(result.at[1] > .85 && result.at[1] < .92);
    for (const remove of names) {
      assert.equal(inspectDuBattle(frame(...names.filter(k => k !== remove)))?.at, undefined, remove);
    }
  }
  assert.equal(inspectDuBattle(frame('items', 'closeLeft', 'closeRight')).kind, 'review');
});

test('only the three recognized miracle descriptions and a matching button allow a selection', () => {
  const image = frame('wishpowerMaxed', 'selectMiracle', 'ordinary', 'rare', 'reward', 'store', 'random');
  const inspect = () => inspectDuBattle(image, null, { index: 7 }).choice;
  stamp(image, 'ordinary', false, 224);
  assert.equal(inspect().action, 'review');
  stamp(image, 'miracleConfirm');
  assert.equal(inspectDuBattle(image).choice.action, 'review');
  const chosen = inspect();
  assert.equal(chosen.action, 'select');
  assert.equal(chosen.pick, 'right');
  assert.ok(chosen.at[0] > .7 && chosen.at[0] < .75);
  stamp(image, 'miracleConfirm', true);
  assert.equal(inspect().action, 'review');
  for (const x of [574, 754]) {
    for (let y = 130; y < 370; y++) image.data.set([245, 245, 245, 255], 4 * (y * width + pad + x));
  }
  assert.equal(inspect().action, 'review');
  for (let y = 440; y <= 451; y++) {
    for (const left of [471, 560]) {
      const k = 4 * (y * width + pad + left);
      image.data.fill(249, k, k + 26 * 4);
    }
  }
  const enabled = inspect();
  assert.equal(enabled.action, 'confirm');
  assert.equal(enabled.selected, chosen.pick);
  assert.equal(enabled.signature, chosen.signature);
  assert.ok(enabled.at[0] > .56 && enabled.at[1] > .88);
});

test('an unknown equation count strip cannot inherit a previous ranking', () => {
  const image = frame('select', 'equation', 'eqConfirm', 'exorcist', 'exorcistPaths', 'rider', 'riderPaths',
    'apples', 'applesPaths', 'exorcistCounts', 'riderCounts');
  const partial = inspectDuBattle(image);
  assert.equal(partial.phase, 'equation');
  assert.equal(partial.choice.action, 'review');
  stamp(image, 'applesCounts');
  const full = inspectDuBattle(image).choice;
  assert.equal(full.action, 'select');
  assert.equal(full.pick, 'left');
  assert.deepEqual(full.candidates.map(c => c.score), [6, 5, 1]);
  for (let y = 260; y < 273; y++) {
    const k = 4 * (y * width + pad + 203);
    image.data.fill(25, k, k + 7 * 4);
  }
  assert.equal(inspectDuBattle(image).choice.action, 'review');
});

test('an overfilled path cannot offset the deficit on the other path', () => {
  for (const size of [1200, 1120, 960]) {
    const image = frame('select', 'equation', 'eqIdle', 'wellerman', 'wellermanPaths', 'wellermanCounts' + size,
      'baker', 'bakerPaths', 'bakerCounts' + size, 'wheel', 'wheelPaths', 'wheelCounts' + size);
    const result = inspectDuBattle(image).choice;
    assert.deepEqual(result.candidates.map(c => c.score), [8, 6, 5]);
    assert.deepEqual(result.candidates.map(c => c.missing), [2, 4, 5]);
    assert.deepEqual(result.candidates[0].progress, [{ count: 2, required: 4 }, { count: 6, required: 2 }]);
    assert.equal(result.action, 'select');
    assert.equal(result.pick, 'left');
  }
});

test('an enlarged random beacon remains the same choice only with its own selected marker', () => {
  const draw = () => {
    const image = frame('maxWish', 'miracleTitle', 'randomize', 'boost');
    for (const dx of [-224, 224]) stamp(image, 'common', false, dx);
    return image;
  };
  const first = draw();
  for (const key of ['common', 'beacon', 'newConfirm']) stamp(first, key);
  const ready = inspectDuBattle(first, null, { index: 7 }).choice;
  assert.equal(ready.action, 'select');
  assert.equal(ready.pick, 'middle');
  assert.deepEqual(ready.candidates.map(c => c.score), [0, 4, 1]);
  const next = draw();
  for (const key of ['beaconSelected', 'ordinarySelected', 'confirmLit']) stamp(next, key);
  for (const x of [345, 535]) {
    for (let y = 130; y < 370; y++) next.data.set([249, 249, 249, 255], 4 * (y * width + pad + x));
  }
  for (let y = 440; y <= 451; y++) {
    for (const left of [471, 560]) {
      const k = 4 * (y * width + pad + left);
      next.data.fill(223, k, k + 26 * 4);
    }
  }
  assert.equal(inspectDuBattle(next, null, { index: 7 }).choice.action, 'review');
  stamp(next, 'diamond');
  const enabled = inspectDuBattle(next, null, { index: 7 }).choice;
  assert.equal(enabled.action, 'confirm');
  assert.equal(enabled.selected, 'middle');
  assert.equal(enabled.signature, ready.signature);
});

test('a fork can use at most one beacon per remaining non-boss, non-respite room', () => {
  const image = frame('maxWish', 'miracleTitle', 'store', 'rareBeacon', 'rareBeaconLabel', 'randomAlt', 'newConfirm');
  for (const dx of [-224, 224]) stamp(image, 'common', false, dx);
  const inspect = index => inspectDuBattle(image, null, { index }).choice;
  assert.equal(inspect().action, 'review');
  assert.deepEqual(inspect(9).candidates.map(c => c.score), [1, 4, 2]);
  assert.equal(inspect(9).pick, 'middle');
  assert.deepEqual(inspect(10).candidates.map(c => c.score), [1, 2, 1]);
  assert.equal(inspect(11).action, 'review');
});

test('a verified immediate fragment gain wins after the last eligible domain', () => {
  const image = frame('maxWish', 'miracleTitle', 'designatedBeacon', 'raiseAll', 'extraordinary', 'fragments100', 'newConfirm');
  for (const dx of [-224, 224]) stamp(image, 'common', false, dx);
  const inspect = index => inspectDuBattle(image, null, { index }).choice;
  assert.equal(inspect(11).action, 'select');
  assert.equal(inspect(11).pick, 'right');
  assert.equal(inspect(11).candidates[2].fragments, 100);
  assert.deepEqual(inspect(11).candidates.map(c => c.score), [0, 0, 1]);
  assert.equal(inspect(10).pick, 'middle');
  for (const index of [undefined, null, '11', 0, 14]) assert.equal(inspect(index).action, 'review');
  for (let y = 266; y < 280; y++) {
    const k = 4 * (y * width + pad + 615);
    image.data.fill(22, k, k + 20 * 4);
  }
  assert.equal(inspect(11).action, 'review');
});

test('equation expansion notices have separate signatures and independently verified counts', () => {
  const labels = ['expansionTitle', 'expanded', 'expansionLeft', 'expansionRight'];
  const cards = [
    ['Bald Creator', 'expandedCreator', 'creatorLabel'],
    ['The Wellerman', 'expandedWellerman', 'wellermanLabel'],
    ['Exorcist', 'expandedExorcist', 'exorcistLabel'],
  ];
  for (const [name, title, paths] of cards) {
    const clear = inspectDuBattle(frame(...labels, title, paths));
    assert.equal(clear.kind, 'dismiss');
    assert.equal(clear.signature, 'expanded:' + name);
    assert.equal(clear.confirmedPaths, undefined);
    const partial = inspectDuBattle(frame('expansionTitle', 'expanded', 'expansionLeft', title, paths));
    assert.equal(partial.kind, 'review');
  }
  const known = frame(...labels, 'expandedWellerman', 'wellermanLabel', 'expandedCounts');
  assert.deepEqual(inspectDuBattle(known).confirmedPaths, { elation: 4, hunt: 7 });
  for (let y = 261; y < 274; y++) {
    const k = 4 * (y * width + pad + 420);
    known.data.fill(12, k, k + 7 * 4);
  }
  assert.equal(inspectDuBattle(known).confirmedPaths, undefined);
});
