import test from 'node:test';
import assert from 'node:assert/strict';
import { makeUniverseCanvas } from './universe-room-vision.mjs';
import { stageTemplates } from './stage-templates.mjs';
import { inspectStageFrame } from './stage-vision.mjs';

function syntheticPage(...labels) {
  const width = 960, height = 495;
  const data = new Uint8Array(width * height * 4);
  for (const name of labels) {
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = stageTemplates[name];
    const gray = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = gray[Math.floor((y + .5) * rows / h) * cols + Math.floor((x + .5) * cols / w)];
        data.set([value, value, value, 255], ((top + y) * width + 40 + left + x) * 4);
      }
    }
  }
  return { data, width, height };
}

test('survival index, party and planar pages use distinct anchors with letterboxing', () => {
  const pages = [
    ['survivalIndex', 'indexActive', 'changeBuildTarget'],
    ['party', 'usedTeams', 'quickLineup', 'startChallenge'],
    ['planarSetup', 'planarTitle', 'planarSave', 'immersionReward'],
  ];
  for (const [kind, ...anchors] of pages) {
    const image = syntheticPage(...anchors);
    const result = inspectStageFrame(image);
    assert.equal(result?.kind, kind);
    assert.deepEqual(inspectStageFrame(image, makeUniverseCanvas(image)), result);
    assert.ok(result.reviewRegions.every(r => r.left >= 40 && r.left + r.width <= 920));
    assert.equal('action' in result, false);
  }
});

test('identifies stage category without implying readiness, price or a selected team', () => {
  for (const [prefix, category] of [['calyx', 'calyx'], ['cavern', 'relic']]) {
    const view = inspectStageFrame(syntheticPage(prefix + 'Title', prefix + 'Mode', 'quickRefill'));
    assert.equal(view?.kind, 'stageSetup');
    assert.equal(view.stageKind, category);
    assert.equal('quotedCost' in view || 'action' in view || 'teamVerified' in view, false);
  }
});

test('no classification from malformed data, a single anchor, or conflicting categories', () => {
  assert.equal(inspectStageFrame(null), null);
  assert.equal(inspectStageFrame(syntheticPage()), null);
  for (const label of ['startChallenge', 'planarTitle', 'indexActive', 'calyxMode', 'quickRefill']) {
    assert.equal(inspectStageFrame(syntheticPage(label)), null);
  }
  assert.equal(inspectStageFrame(syntheticPage('calyxTitle', 'calyxMode', 'cavernTitle',
    'cavernChallenge', 'quickRefill', 'calyxChallenge')), null);
});

test('Chinese guide, party and stamina pages need a coherent set of labels', () => {
  for (const [kind, category, ...labels] of [
    ['party', undefined, 'usedTeamsZh', 'quickLineupZh', 'startChallengeZh'],
    ['survivalIndex', undefined, 'indexActive', 'indexTitleZh', 'changeBuildTargetZh'],
    ['stageSetup', 'relic', 'cavernModeZh', 'cavernRunsZh', 'cavernChallengeZh', 'quickRefillZh'],
    ['stageSetup', 'calyx', 'calyxModeZh', 'calyxRunsZh', 'calyxChallengeZh', 'quickRefillLightZh'],
  ]) {
    const view = inspectStageFrame(syntheticPage(...labels));
    assert.equal(view?.kind, kind);
    assert.equal(view.stageKind, category);
    assert.equal('action' in view || 'teamVerified' in view || 'quotedCost' in view, false);
    for (const missing of labels) {
      assert.equal(inspectStageFrame(syntheticPage(...labels.filter(name => name !== missing))), null, missing);
    }
  }
});
