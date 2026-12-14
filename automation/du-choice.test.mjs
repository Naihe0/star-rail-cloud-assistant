import test from 'node:test';
import assert from 'node:assert/strict';
import { waypointTemplates } from './waypoint-templates.mjs';
import { levelSamples } from './du-choice-levels.mjs';
import { choiceTemplates } from './du-choice-templates.mjs';
import { bonusSamples } from './du-choice-bonus.mjs';
import { curioSamples } from './du-choice-curios.mjs';
import { ticketSamples } from './du-choice-ticket.mjs';
import { strategyTemplates } from './strategy-templates.mjs';
import { inspectDuChoice, scoreDuOptions, sameDuCards } from './du-choice.mjs';

function frame(...labels) {
  const width = 960, height = 495;
  const data = new Uint8Array(width * height * 4);
  for (const label of labels) {
    const [key, shift] = Array.isArray(label) ? label : [label, 0];
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = choiceTemplates[key] ?? waypointTemplates[key] ??
      levelSamples[key] ?? curioSamples[key] ?? ticketSamples[key] ?? bonusSamples[key] ?? strategyTemplates[key];
    const bytes = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = bytes[Math.floor((y + .5) * rows / h) * cols + Math.floor((x + .5) * cols / w)];
        data.set([value, value, value, 255], 4 * ((top + y) * width + left + x + 40 + shift));
      }
    }
  }
  return { width, height, data };
}
const forced = ['bossHeader', 'bossInfo', 'Boss', 'BossIcon', 'one', 'forcedDisabled'];
const fork = ['header', 'info', 'Combat', 'CombatIcon', 'Aberration', 'AberrationIcon',
  'Store', 'StoreIcon', ['one', -121], 'one', ['one', 121], 'routeDisabled'];

test('the same fully read fork honors a live goal and the tab letterbox', () => {
  const image = frame(...fork);
  const result = inspectDuChoice(image);
  assert.equal(result.action, 'select');
  assert.equal(result.selected, null);
  assert.equal(result.pick, 'left');
  assert.deepEqual(result.at, [(40 + 321) / 960, 268 / 495]);
  const preferred = inspectDuChoice(image, { preferredDomain: 'store' });
  assert.equal(preferred.pick, 'right');
  assert.equal(preferred.signature, result.signature);
  assert.deepEqual(preferred.at, [(40 + 562) / 960, 268 / 495]);
});

test('a forced pass requires blank sides and its own centered Confirm layout', () => {
  const image = frame(...forced);
  const result = inspectDuChoice(image);
  assert.equal(result.forced, true);
  assert.equal(result.action, 'select');
  assert.equal(result.pick, 'middle');
  assert.equal(result.candidates.length, 1);
  for (let y = 202; y < 369; y++) {
    image.data.fill(250, 4 * (y * image.width + 320), 4 * (y * image.width + 400));
  }
  assert.equal(inspectDuChoice(image).action, 'review');
  const wrongButton = frame(...forced.slice(0, -1), 'routeDisabled');
  assert.equal(inspectDuChoice(wrongButton).action, 'review');
});

test('unambiguous upgraded level labels survive the pass upgrade receipt layout', () => {
  const upgraded = frame(...fork.slice(0, 8), ['three', -121], 'one', ['four', 121], 'routeDisabled');
  const view = inspectDuChoice(upgraded);
  assert.deepEqual(view.candidates.map(c => c.level), [3, 1, 4]);
  assert.equal(view.action, 'select');
});

test('partial labels, absent confirmation or a different application never yield a target', () => {
  assert.equal(inspectDuChoice(frame()), null);
  assert.equal(inspectDuChoice(null), null);
  for (const omit of ['Combat', 'AberrationIcon', 'StoreIcon', 'routeDisabled']) {
    const view = inspectDuChoice(frame(...fork.filter(key => key !== omit)));
    assert.equal(view.action, 'review');
    assert.equal(view.at, null);
  }
});

test('an enlarged pass must have a green border, complete labels and the right Confirm button', () => {
  function marked(focus, enabled = true, rails = 2) {
    const raw = frame('destination', ...fork.slice(1));
    const { width, height } = raw;
    const data = raw.data.slice();
    const offset = (x, y) => 4 * (y * width + x + 40);
    for (const x of [321, 441, 562]) {
      const z = x === focus ? 1.2 : 1;
      const shift = Math.sign(x - focus) * 11;
      for (let dy = -Math.round(z * 92); dy <= Math.round(z * 92); dy++) {
        for (let dx = -Math.round(z * 56); dx <= Math.round(z * 56); dx++) {
          const src = offset(x + Math.round(dx / z), 291 + Math.round(dy / z));
          data.set(raw.data.subarray(src, src + 4), offset(x + dx + shift, 291 + dy));
        }
      }
    }
    for (const side of [-1, 1].slice(0, rails)) {
      for (let y = 194; y < 390; y++) {
        for (let d = 67; d <= 72; d++) {
          data.set([80, 246, 182, 255], offset(focus + d * side, y));
        }
      }
    }
    if (enabled) {
      for (let y = 436; y < 452; y++) {
        for (let x = 475; x < 583; x++) {
          const i = offset(x, y);
          const value = 243 - (data[i] - 86) * 2;
          data.fill(Math.max(0, Math.min(255, value)), i, i + 4);
        }
      }
    }
    return inspectDuChoice({ width, height, data });
  }
  const before = inspectDuChoice(frame(...fork));
  const selected = marked(321);
  assert.equal(selected.action, 'confirm');
  assert.equal(selected.selected, 'left');
  assert.equal(selected.signature, before.signature);
  assert.deepEqual(selected.at, [(529 + 40) / 960, 444 / 495]);
  for (const wrong of [marked(441), marked(562), marked(321, false), marked(321, true, 1)]) {
    assert.ok(!wrong?.at);
  }
});

test('an immediate equation expansion beats an optional path preference', () => {
  const candidates = [
    {id: 'left', name: "Long Day's Journey into Day", path: 'elation'},
    {id: 'middle', name: 'Arrows Leap Like Meteors', path: 'hunt'},
    {id: 'right', name: 'Serene Storm', path: 'harmony'},
  ];
  const state = { preferredPaths: ['elation'], equation: 'Comet Handler', paths: { hunt: 3, elation: 2 } };
  const scored = scoreDuOptions('blessing', candidates, state);
  assert.ok(scored[1].score > scored[0].score);
  assert.match(scored[1].reasons.join(''), /立即展开/);
  const preferred = scoreDuOptions('blessing', candidates, { preferredPaths: ['elation'] });
  assert.ok(preferred[0].score > preferred[1].score);
  assert.deepEqual(scoreDuOptions('blessing', candidates.slice(0, 2), state), []);
  assert.deepEqual(scoreDuOptions('investment', candidates, state), []);
  assert.deepEqual(scoreDuOptions('blessing', candidates.map(c => ({...c, name: 'unknown'}))), []);
});

test('a path-only free reward can close the current Wellerman deficit without guessing its title', () => {
  const cards = [
    {id: 'left', name: 'elation 3★', stars: 3, path: 'elation', pathOnly: true},
    {id: 'middle', name: 'Dark Matter ELO-536', stars: 3, path: 'erudition'},
    {id: 'right', name: 'White Feathers Fly, A Sky of Stars Vanish', stars: 3, path: 'hunt'},
  ];
  const state = { equation: 'The Wellerman', paths: { elation: 3, hunt: 6 }, preferredPaths: ['hunt'] };
  const scored = scoreDuOptions('blessing', cards, state);
  assert.ok(scored[0].score > scored[2].score);
  assert.match(scored[0].reasons.join(''), /立即展开/);
  assert.deepEqual(scoreDuOptions('blessing', [{...cards[0], stars: null}, ...cards.slice(1)], state), []);
});

test('all three card descriptions must remain in the same slots after selecting', () => {
  const pattern = n => Buffer.from(Array.from({length: 216}, (_, i) => i % n ? 75 : 10)).toString('base64');
  const cards = [pattern(2), pattern(3), pattern(5)];
  assert.equal(sameDuCards(cards, [...cards]), true);
  assert.equal(sameDuCards(cards, [cards[1], cards[0], cards[2]]), false);
  assert.equal(sameDuCards(cards, [cards[0], cards[1], pattern(7)]), false);
  assert.equal(sameDuCards(cards, []), false);
  assert.equal(sameDuCards(Array(3), Array(3)), false);
  assert.equal(sameDuCards(cards, Array(3).fill(Buffer.alloc(216).toString('base64'))), false);
});

test('the Ability Tree reward requires one extra pick, a verified source and all three cards', () => {
  const banner = ['treeSelect', 'treeOne', 'treeExtra', 'treeBonus', 'treeSource'];
  function reward(labels, leftTier = 1) {
    const image = frame('blessingHeader', 'blessingSub', 'Arrows Leap Like Meteors', 'hunt',
      'Serene Storm', 'harmony', ...labels);
    const offset = (x, y) => 4 * (y * image.width + x + 40);
    // The white path strip extends a pixel past the text crop.
    image.data.fill(255, offset(179, 378), offset(263, 378));
    for (const x of [221, 440, 659]) {
      for (let y = 160; y < 220; y++) {
        for (const dx of [-76, 76]) {
          const blue = x === 440 || (x === 221 && leftTier === 2);
          image.data.set(blue ? [40, 90, 180, 255] : [100, 100, 100, 255], offset(x + dx, y));
        }
      }
      image.data.fill(255, offset(x - 7, 253), offset(x + 7, 253));
      for (let y = 272; y < 284; y++) image.data.fill(180, offset(x - 70, y), offset(x - 4, y));
    }
    return inspectDuChoice(image);
  }
  const cards = ['destruction', 'doubleSegment', 'smallBlessingButton'];
  const result = reward([...cards, ...banner]);
  assert.equal(result.action, 'select');
  assert.equal(result.candidates[0].name, 'Double-Segment Structure');
  assert.equal(result.pick, 'middle');
  const victory = reward([...cards, 'normalVictory']);
  assert.equal(victory.action, 'select');
  assert.notEqual(result.signature, victory.signature);
  for (const omit of [...banner, ...cards]) {
    const incomplete = reward([...cards, ...banner].filter(key => key !== omit));
    assert.equal(incomplete.at, null, omit);
  }
  assert.equal(reward([...cards, ...banner], 2).at, null);
});

const obtain = ['selectCurio', 'windowEffect', 'obtainCurios', 'once', 'numeralOne',
  'automaton', 'automatonDetail', 'paste', 'pasteDetail', 'wax', 'waxDetail', 'curioDisabled'];

test('Window of Fortune only accepts one free acquisition with three verified effects', () => {
  const result = inspectDuChoice(frame(...obtain));
  assert.equal(result.action, 'select');
  assert.equal(result.kind, 'curio');
  assert.equal(result.pick, 'right');
  assert.equal(result.candidates[1].blocked, true);
  assert.deepEqual(result.at, [(659 + 40) / 960, 192 / 495]);
  const swapped = obtain.map(key => key.startsWith('wax') ? [key, -438] : key.startsWith('automaton') ? [key, 438] : key);
  assert.equal(inspectDuChoice(frame(...swapped)).pick, 'left');
  for (const omit of ['selectCurio', 'obtainCurios', 'once', 'pasteDetail', 'wax', 'curioDisabled']) {
    assert.ok(!inspectDuChoice(frame(...obtain.filter(key => key !== omit)))?.at);
  }
  const discard = frame('curioHeader', 'curioSub', 'discardBanner', ...obtain.slice(5));
  assert.equal(inspectDuChoice(discard), null);
});

test('the curio button and selected slot must agree before confirmation', () => {
  const image = frame(...obtain);
  const original = inspectDuChoice(image);
  const offset = (x, y) => 4 * (y * image.width + x + 40);
  for (let y = 437; y <= 452; y++) {
    for (let x = 732; x <= 840; x++) {
      const i = offset(x, y);
      const value = Math.max(0, Math.min(255, 243 - (image.data[i] - 36) * 1.35));
      image.data.fill(value, i, i + 4);
    }
  }
  assert.equal(inspectDuChoice(image).at, null);
  for (const center of [659, 440]) {
    for (const y of [111, 112, 385, 386]) image.data.fill(255, offset(center - 50, y), offset(center + 50, y));
    const seen = inspectDuChoice(image);
    if (center === 659) {
      assert.equal(seen.action, 'confirm');
      assert.equal(seen.selected, 'right');
      assert.equal(seen.signature, original.signature);
      assert.ok(sameDuCards(seen.cardPrints, original.cardPrints));
    } else assert.equal(seen.at, null);
  }
});

test('the Society Ticket draw checks one acquisition, each effect and the whole verified set', () => {
  const labels = ['selectCurio', 'windowEffect', 'obtainCurios', 'once', 'ticketOne',
    'ticket', 'ticketDetail', 'satellite', 'satelliteDetail', 'robe', 'robeDetail', 'curioDisabled'];
  const view = inspectDuChoice(frame(...labels));
  assert.equal(view.action, 'select');
  assert.equal(view.pick, 'left');
  assert.deepEqual(view.candidates.map(c => c.name),
    ['Society Ticket', 'Vile Mechanical Satellite #900', "The Doctor's Robe"]);
  const swapped = labels.map(key => key === 'ticket' || key === 'ticketDetail' ? [key, 438] :
    key.startsWith('robe') ? [key, -438] : key);
  assert.equal(inspectDuChoice(frame(...swapped)).pick, 'right');
  for (const omit of labels) {
    const incomplete = frame(...labels.filter(key => key !== omit));
    if (omit === 'ticketOne') {
      // The wider 'once' signature also spans the numeral.
      for (let y = 58; y < 76; y++) {
        const start = 4 * (y * incomplete.width + 608 + 40);
        incomplete.data.fill(0, start, start + 4 * 12);
      }
    }
    assert.ok(!inspectDuChoice(incomplete)?.at, omit);
  }
  // Mixed options require a fresh decision, even if each effect is recognized.
  const mixed = labels.map(key => key.replace('robe', 'wax'));
  assert.equal(inspectDuChoice(frame(...mixed)).at, null);
});
