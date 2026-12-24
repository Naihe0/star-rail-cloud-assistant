import test from 'node:test';
import assert from 'node:assert/strict';
import { battleTemplates } from './battle-templates.mjs';
import { inspectBattleFrame } from './battle-vision.mjs';

// Compose only the controls under test, leaving the rest of the viewport blank.
function frame(symbols, { pad = 0, gold = true, brightness = 1, lowerShift = 0, relicShift } = {}) {
  const width = 880 + 2 * pad;
  const height = 495;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const name of symbols) {
    const patch = battleTemplates[name];
    const relicTitle = name === 'completed' && relicShift !== undefined;
    let top = patch.y;
    if (['battle', 'bench', 'continueChallenge'].includes(name)) top += lowerShift;
    if (relicTitle) top += 9 + relicShift;
    if (name === 'conversion') top += relicShift ?? 0;
    const pixels = Buffer.from(patch.pixels, 'base64');
    assert.equal(pixels.length, patch.width * patch.height);
    for (let i = 0; i < pixels.length; i++) {
      const x = pad + patch.x + (i % patch.width) * patch.step;
      const y = top + Math.floor(i / patch.width) * patch.step;
      const offset = 4 * (y * width + x);
      const value = brightness * (pixels[i] - (relicTitle ? 60 : 0));
      data[offset] = data[offset + 1] = data[offset + 2] = value;
      if (gold && name.startsWith('auto')) {
        data[offset] = value * 1.15;
        data[offset + 2] = value * 0.55;
      }
      data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

test('an illuminated auto icon needs a second battle control', () => {
  for (const symbols of [['auto', 'pause'], ['autoLeft', 'speed']]) {
    assert.deepEqual(inspectBattleFrame(frame(symbols, { pad: 61 })), { kind: 'battle', autoBattle: true });
    assert.equal(inspectBattleFrame(frame(symbols, { gold: false })), null);
    assert.equal(inspectBattleFrame(frame(symbols, { brightness: 0.4 })), null);
  }
  assert.equal(inspectBattleFrame(frame(['auto'])), null);
  assert.equal(inspectBattleFrame(frame(['speed', 'pause'])), null);
});

test('ordinary and double-drop relic victories locate only Exit in the input viewport', () => {
  const labels = ['exit', 'repeat', 'changeLineup', 'relicSettings', 'conversion', 'completed'];
  for (const relicShift of [0, -18]) {
    const settings = { relicShift, pad: 61 };
    assert.deepEqual(inspectBattleFrame(frame(labels, settings)),
      { kind: 'battleResult', family: 'relic', victory: true, exit: [389, 447] });
    for (const missing of labels) {
      assert.equal(inspectBattleFrame(frame(labels.filter(name => name !== missing), settings)), null, missing);
    }
    assert.equal(inspectBattleFrame(frame(labels, { ...settings, brightness: 0.65 })), null);
  }
});

test('Currency Wars preparation and intermediate victory are read-only handoffs', () => {
  assert.deepEqual(inspectBattleFrame(frame(['battle', 'phase'])), { kind: 'preparation', family: 'currency' });
  assert.deepEqual(inspectBattleFrame(frame(['battle', 'bench'])), { kind: 'preparation', family: 'currency' });
  assert.equal(inspectBattleFrame(frame(['battle'])), null);
  assert.deepEqual(inspectBattleFrame(frame(['coins', 'completed', 'continueChallenge'])),
    { kind: 'battleResult', family: 'currency', victory: true });
  assert.equal(inspectBattleFrame(frame(['coins', 'completed'])), null);
  assert.equal(inspectBattleFrame(frame(['completed', 'continueChallenge'])), null);
});

test('cloud Currency Wars lower controls tolerate scaling but not a sliding result', () => {
  const options = { pad: 96, lowerShift: 2 };
  const labels = ['coins', 'completed', 'continueChallenge'];
  assert.equal(inspectBattleFrame(frame(['battle', 'bench'], options)).kind, 'preparation');
  assert.equal(inspectBattleFrame(frame(labels, options)).family, 'currency');
  assert.equal(inspectBattleFrame(frame(labels.slice(1), options)), null);
  assert.equal(inspectBattleFrame(frame(labels, { lowerShift: 5 })), null);
});

test('Chinese relic results confirm victory and reward type before exposing Exit', () => {
  const labels = ['exitZh', 'repeatZh', 'lineupZh', 'relicSettingsZh', 'conversionZh', 'victoryZh'];
  assert.deepEqual(inspectBattleFrame(frame(labels, { pad: 61 })),
    { kind: 'battleResult', family: 'relic', victory: true, exit: [389, 447] });
  for (const missing of labels) assert.equal(inspectBattleFrame(frame(labels.filter(n => n !== missing))), null, missing);
});

test('incomplete inputs, black frames and small crops have no evidence', () => {
  for (const image of [undefined, {}, { width: 880, height: 495, data: [] }, frame([]),
    { width: 300, height: 200, data: new Uint8Array(300 * 200 * 4) }]) {
    assert.equal(inspectBattleFrame(image), null);
  }
});

test('the Beast Garden overlay takes precedence over exposed preparation controls', () => {
  const im = frame(['battle', 'bench'], { pad: 60 });
  for (const x of [425, 528]) im.data.set([113, 210, 179, 255], (35 * im.width + 60 + x) * 4);
  assert.equal(inspectBattleFrame(im).kind, 'preparation');
  im.data.set([74, 129, 111, 255], (215 * im.width + 60 + 477) * 4);
  assert.deepEqual(inspectBattleFrame(im), { kind: 'choice', family: 'currency', choiceKind: 'chimera' });
});

test('boss preview needs both the red stripe and the dark enemy panel', () => {
  const im = frame([]);
  const put = (x, y, rgb) => im.data.set(rgb, (y * im.width + x) * 4);
  for (const [x, y] of [[410, 175], [410, 205], [410, 218], [70, 180], [95, 240]]) put(x, y, [144, 22, 41]);
  assert.equal(inspectBattleFrame(im), null);
  for (const [x, y] of [[410, 226], [700, 182], [680, 275], [620, 210]]) put(x, y, [24, 22, 32]);
  assert.deepEqual(inspectBattleFrame(im), { kind: 'bossPreview', family: 'currency' });
});

test('a plane badge needs the transition background and a dim neighboring plane', () => {
  const im = frame([]);
  const put = (x, y, rgb) => im.data.set(rgb, (y * im.width + x) * 4);
  for (const x of [200, 240, 414, 470, 645]) for (const y of [291, 407]) put(x, y, [42, 32, 76]);
  for (const [x, y] of [[414, 188], [440, 188], [470, 225]]) put(x, y, [240, 190, 71]);
  assert.equal(inspectBattleFrame(im), null);
  put(645, 225, [45, 31, 78]);
  assert.deepEqual(inspectBattleFrame(im), { kind: 'planeTransition', family: 'currency', plane: 2 });
});
