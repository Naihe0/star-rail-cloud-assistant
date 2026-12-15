import { Buffer } from 'node:buffer';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { stageTemplates } from './stage-templates.mjs';

const templates = Object.fromEntries(Object.entries(stageTemplates).map(([id, patch]) =>
  [id, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

function matches(canvas, label, threshold = .77) {
  const patch = templates[label];
  for (const y of [0, -1, 1, -2, 2, -3, 3]) {
    for (const x of [0, -1, 1, -2, 2, -3, 3]) {
      if (scoreUniversePatch(canvas, patch, x, y) >= threshold) return true;
    }
  }
  return false;
}

// Review only: page identity cannot establish the selected team, cost or resource source.
export function inspectStageFrame(rgba, sharedCanvas) {
  if (!Number.isSafeInteger(rgba?.width) || !Number.isSafeInteger(rgba.height) ||
      rgba.width < 572 || rgba.height < 322 || rgba.data?.length !== rgba.width * rgba.height * 4) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas) return null;
  function crop(x, y, w, h) {
    return { left: Math.round(canvas.left + x * canvas.scale), top: Math.round(canvas.top + y * canvas.scale),
      width: Math.round(w * canvas.scale), height: Math.round(h * canvas.scale) };
  }
  if (matches(canvas, 'indexActive') && (matches(canvas, 'changeBuildTarget') ||
      (matches(canvas, 'indexTitleZh') && matches(canvas, 'changeBuildTargetZh')) ||
      (matches(canvas, 'indexTitle', .78) && matches(canvas, 'indexTrim', .86)))) {
    return { kind: 'survivalIndex', reviewRegions: [crop(122, 129, 189, 279), crop(317, 128, 447, 283)] };
  }
  if ((matches(canvas, 'usedTeams') && matches(canvas, 'quickLineup') && matches(canvas, 'startChallenge', .70)) ||
      (matches(canvas, 'usedTeamsZh') && matches(canvas, 'quickLineupZh') && matches(canvas, 'startChallengeZh'))) {
    return { kind: 'party', reviewRegions: [crop(229, 11, 444, 42), crop(44, 327, 755, 90)] };
  }
  if (matches(canvas, 'planarTitle') && matches(canvas, 'immersionReward') &&
      (matches(canvas, 'planarSave') || matches(canvas, 'planarCharacter'))) {
    return { kind: 'planarSetup', stageKind: 'ornament',
      reviewRegions: [crop(274, 52, 300, 47), crop(275, 331, 201, 97), crop(637, 339, 238, 142)] };
  }
  const cavernZh = matches(canvas, 'cavernModeZh') && matches(canvas, 'cavernRunsZh') &&
    matches(canvas, 'cavernChallengeZh');
  const cavern = cavernZh || (matches(canvas, 'cavernTitle') &&
    (matches(canvas, 'cavernChallenge') || matches(canvas, 'cavernMode')));
  const calyxZh = matches(canvas, 'calyxModeZh') && matches(canvas, 'calyxRunsZh') &&
    matches(canvas, 'calyxChallengeZh');
  const calyx = calyxZh || (matches(canvas, 'calyxTitle') &&
    (matches(canvas, 'calyxChallenge') || matches(canvas, 'calyxMode')));
  if (cavern === calyx) return null;
  const refill = cavernZh || calyxZh
    ? matches(canvas, 'quickRefillZh') || matches(canvas, 'quickRefillLightZh')
    : matches(canvas, 'quickRefill', .70) || matches(canvas, 'quickRefillLight', .70);
  if (!refill) return null;
  return { kind: 'stageSetup', stageKind: cavern ? 'relic' : 'calyx',
    reviewRegions: [crop(547, 49, 321, 64), crop(550, 336, 321, 139)] };
}
