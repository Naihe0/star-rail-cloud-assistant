import { Buffer } from 'node:buffer';
import { inspectFieldFrame } from './field-vision.mjs';
import { fieldTemplates } from './field-templates.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { storyTemplates } from './story-templates.mjs';

const { receipt, closeText } = fieldTemplates;
const patches = Object.fromEntries(Object.entries({ ...storyTemplates, receipt, closeText }).map(([name, patch]) =>
  [name, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

// The tracked objective is translucent. Compare local edges so that
// changing from a dark interior to a bright sky does not wash out the hint.
function edgeScore(canvas, patch, dx, dy, vertical = false) {
  const [left, top, w, h] = patch.box;
  const [cols, rows] = patch.grid;
  const gray = canvas.gray;
  let aa = 0, bb = 0, ab = 0;
  const stride = vertical ? cols : 1;
  for (let line = 0; line < (vertical ? cols : rows); line++) {
    let previous;
    for (let step = 0; step < (vertical ? rows : cols); step++) {
      const col = vertical ? line : step, row = vertical ? step : line;
      const y = top + dy + Math.floor((row + 0.5) * h / rows);
      const i = row * cols + col;
      const k = y * 880 + left + dx + Math.floor((col + 0.5) * w / cols);
      const value = (2 * gray[k] + gray[k - 1] + gray[k + 880]) / 4;
      if (step) {
        const a = patch.pixels[i] - patch.pixels[i - stride];
        const b = value - previous;
        aa += a * a;
        bb += b * b;
        ab += a * b;
      }
      previous = value;
    }
  }
  return bb > rows * cols * 45 ? ab / Math.sqrt(aa * bb) : 0;
}

function visible(canvas, name, threshold, offset = 0, score = scoreUniversePatch) {
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (score(canvas, patches[name], dx, offset + dy) >= threshold) return true;
    }
  }
  return false;
}

function trackedTarget(canvas) {
  // V also appears under main quests. Reject a gold marker even when the
  // background is blue, then require the HUD, keycap and exact target label.
  let blue = 0, gold = 0;
  for (let y = 130; y < 142; y++) {
    for (let x = 20; x < 33; x++) {
      const k = (880 * y + x) * 3;
      const r = canvas.rgb[k], g = canvas.rgb[k + 1], b = canvas.rgb[k + 2];
      if (g > 100 && g > r + 12 && b > r + 20) blue++;
      if (r > 165 && g > 112 && r > b + 60) gold++;
    }
  }
  if (blue < 30 || gold >= 8) return false;
  const match = (name, threshold, offset = 0) => visible(canvas, name, threshold, offset, edgeScore);
  const vertical = (name, threshold, offset = 0) =>
    visible(canvas, name, threshold, offset, (c, patch, x, y) => edgeScore(c, patch, x, y, true));
  if (!match('diamond', 0.45) && !match('diamondLight', 0.45) && !vertical('diamond', 0.45)) return false;
  if (!match('missionIcon', 0.58) && !match('missionIconSmall', 0.58)) return false;
  for (const dy of [0, -12]) {
    if (!match('keyV', 0.62, dy) && !match('keyVSmall', 0.62, dy + 12) &&
        !vertical('keyVSmall', 0.68, dy + 12)) continue;
    // Bright skies preserve the horizontal underline better than the fine letters.
    if (match('target', 0.55, dy) || match('targetSmall', 0.55, dy + 12) ||
        match('targetLight', 0.55, dy) ||
        (match('targetLight', 0.31, dy) && vertical('targetLight', 0.51, dy))) return true;
  }
  return false;
}

function journal(canvas) {
  const adventure = visible(canvas, 'adventureTab', 0.78) && visible(canvas, 'adventure', 0.71);
  const all = visible(canvas, 'allTab', 0.78) &&
    (visible(canvas, 'all', 0.71) || visible(canvas, 'allLight', 0.71));
  const navigate = visible(canvas, 'navigate', 0.71);
  const tracked = visible(canvas, 'go', 0.74) && visible(canvas, 'stopNav', 0.67);
  return {
    missionTab: adventure === all ? 'unknown' : adventure ? 'adventure' : 'all',
    navigation: navigate === tracked ? 'unknown' : navigate ? 'navigate' : 'tracked',
  };
}

// Observations only. Dialogue chrome is shared by main story, side quests
// and events. Neither a button nor a journal tab authorizes input.
export function inspectStoryFrame(rgba, sharedCanvas, pageHint) {
  const { width, height, data } = rgba ?? {};
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
      !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 || data.length !== width * height * 4) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas || canvas.width !== width || canvas.height !== height ||
      canvas.gray?.length !== 880 * 495 || canvas.rgb?.length !== 880 * 495 * 3) return null;
  const page = pageHint === undefined ? inspectFieldFrame(rgba, canvas) : pageHint;
  const story = { kind: 'story', requiresReview: true };
  if (page?.kind === 'missions') return { ...story, phase: 'missions', ...journal(canvas) };
  if (page && page.kind !== 'field') return null;
  if (!page && visible(canvas, 'log', 0.65) && visible(canvas, 'settings', 0.67) &&
      visible(canvas, 'hide', 0.71) && (visible(canvas, 'fast', 0.71) || visible(canvas, 'play', 0.71))) {
    const choices = visible(canvas, 'one', 0.72) && visible(canvas, 'two', 0.72) &&
      visible(canvas, 'arrow', 0.8) && visible(canvas, 'arrow', 0.8, 37);
    return {
      ...story, phase: 'dialogue', optionsVisible: choices || null,
      skipCandidate: visible(canvas, 'skip', 0.76) || null,
    };
  }
  if (!trackedTarget(canvas) || visible(canvas, 'receipt', 0.70) || visible(canvas, 'closeText', 0.70)) return null;
  return { ...story, phase: 'trackedMission', marker: 'blue', missionTargetVisible: true };
}
