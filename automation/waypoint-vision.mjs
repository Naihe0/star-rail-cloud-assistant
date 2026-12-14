import { Buffer } from 'node:buffer';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { waypointTemplates } from './waypoint-templates.mjs';
import { levelSamples } from './du-choice-levels.mjs';
import { passBonus } from './du-pass-bonus.mjs';

const samples = Object.fromEntries(Object.entries({ ...waypointTemplates, ...levelSamples, ...passBonus }).map(([id, patch]) =>
  [id, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));
const names = ['Combat', 'Aberration', 'Store', 'Elite', 'Wealth', 'Adventure',
  'Occurrence', 'Reward', 'Blank', 'Forge', 'Boss', 'Respite', 'Escapade: Curio Synthesis'];

function matches(canvas, key, expectedX, threshold = .78) {
  const patch = samples[key];
  const offset = expectedX - patch.box[0];
  for (const dy of [0, -1, 1, -2, 2]) {
    for (const dx of [0, 1, -1, 2, -2, 3, -3]) {
      if (scoreUniversePatch(canvas, patch, offset + dx, dy) >= threshold) return true;
    }
  }
  return false;
}

function recommended(canvas, x) {
  if (matches(canvas, 'highlight', x + 33, .73)) return true;
  // The thumb tilts during the pass animation. Its gold fill and dark outline
  // both stay inside a corner that would otherwise be plain white or cyan.
  let gold = 0, outline = 0;
  for (let y = 192; y < 221; y++) {
    for (let px = x + 30; px < x + 61; px++) {
      const offset = (y * 880 + px) * 3;
      const r = canvas.rgb[offset], g = canvas.rgb[offset + 1], b = canvas.rgb[offset + 2];
      if (r > 160 && g > 138 && b < 120 && Math.min(r, g) > b + 50) gold++;
      if (Math.max(r, g, b) < 75) outline++;
    }
  }
  return gold > 75 && outline > 110;
}

// Read the printed base and the blue increment separately. After selection
// the same pass grows by 20%, so both layouts supply their own sampler.
export function readPassLevel(seen) {
  const normal = ['one', 'two', 'three', 'four', 'five'].flatMap((key, i) =>
    seen(key, [35, 32, 33, 33, 33][i], i < 2 ? .78 : .83) ? [i + 1] : []);
  const base = ['shiftOne', 'shiftTwo', 'shiftThree'].flatMap((k, i) =>
    seen(k, 14, .85) || k === 'shiftThree' && seen('shiftThreeAlt', 14, .85) ? [i + 1] : []);
  const bonus = ['plusOne', 'plusTwo'].flatMap((k, i) =>
    seen(k, 31, .81) || k === 'plusTwo' && (seen('plusWide', 31, .87) || seen('plusWideAlt', 31, .87))
      ? [i + 1] : []);
  if (normal.length === 1 && !bonus.length) return { level: normal[0] };
  if (!normal.length && base.length === 1 && bonus.length === 1) return { level: base[0], bonus: bonus[0] };
  return null;
}

// A red beacon on any of the three slots can impose a cost on entering.
// Ignore the red artwork in the body of combat and elite passes.
export function hasAdverseBeacon(canvas, center, zoom = 1) {
  if (canvas.rgb?.length !== 880 * 495 * 3) return false;
  for (const dx of [-38, -18, 2]) {
    let red = 0;
    for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) {
      const x = Math.round(center + (dx + i) * zoom), y = Math.round(291 + (j - 78) * zoom);
      const k = (y * 880 + x) * 3;
      const r = canvas.rgb[k], g = canvas.rgb[k+1], b = canvas.rgb[k+2];
      // The first EMPTY slot is pale pink. JPEG chroma bleed can make
      // most of that mark look red on an otherwise clean boss pass.
      if (r > 144 && g < 147 && b < 168 && r > g + 66 && r > b + 39) red++;
    }
    if (red >= 64) return true;
  }
  return false;
}

function readPass(canvas, id, x) {
  const region = { left: Math.round(canvas.left + (x - 61) * canvas.scale),
    top: Math.round(canvas.top + 192 * canvas.scale),
    width: Math.round(123 * canvas.scale), height: Math.round(196 * canvas.scale) };
  const card = { id, region };
  const found = names.filter(name => matches(canvas, name, x - 30) &&
    (matches(canvas, name + 'Icon', x - 20, .73) || name === 'Respite' &&
      ['restGlow', 'restGlowAlt'].some(k => matches(canvas, k, x - 20, .84))));
  if (found.length !== 1) return card;
  const level = readPassLevel((key, dx, min) => matches(canvas, key, x + dx, min));
  if (!level) return card;
  card.name = found[0];
  card.domain = found[0].toLowerCase();
  Object.assign(card, level);
  card.highlighted = recommended(canvas, x);
  if (hasAdverseBeacon(canvas, x)) card.adverse = true;
  return card;
}

// A transition can reveal the icons before the labels. Only compare fully read passes.
export function inspectWaypointFrame(rgba, sharedCanvas) {
  if (!Number.isSafeInteger(rgba?.width) || !Number.isSafeInteger(rgba.height) ||
      rgba.width < 572 || rgba.height < 322 || rgba.data?.length !== rgba.width * rgba.height * 4) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas || !(matches(canvas, 'header', 337) || matches(canvas, 'bossHeader', 337)) ||
      !(matches(canvas, 'info', 553) || matches(canvas, 'destination', 45) || matches(canvas, 'bossInfo', 553))) return null;
  const candidates = [readPass(canvas, 'left', 321), readPass(canvas, 'middle', 441), readPass(canvas, 'right', 562)];
  const reviewRegions = candidates.filter(option => !option.domain).map(option => option.region);
  const middle = candidates[1];
  if (reviewRegions.length === 2 && ['respite', 'boss'].includes(middle.domain)) {
    // Do not infer a forced destination from an empty or obscured neighboring slot.
    reviewRegions.splice(0, 2, { ...middle.region, left: candidates[0].region.left,
      width: candidates[2].region.left + candidates[2].region.width - candidates[0].region.left });
  }
  return { kind: 'strategy', choiceKind: 'route', candidates, complete: reviewRegions.length === 0, reviewRegions };
}
