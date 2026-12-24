import { Buffer } from 'node:buffer';
import { battleTemplates } from './battle-templates.mjs';

const templates = Object.fromEntries(Object.entries(battleTemplates).map(([name, patch]) => {
  const pixels = Buffer.from(patch.pixels, 'base64');
  const mean = pixels.reduce((sum, value) => sum + value, 0) / pixels.length;
  const centered = Float32Array.from(pixels, value => value - mean);
  const energy = centered.reduce((sum, value) => sum + value * value, 0);
  return [name, { ...patch, centered, mean, energy }];
}));

function luma(data, i) {
  return (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) / 256;
}

// Sample only the required HUD patches. A full 16:9 frame need not be
// allocated or rescaled between two consecutive battle observations.
function matches(view, patch, minimum, xRadius = 3, yOffsets = [0, -1, 1]) {
  const { data, scale, left, top, stride } = view;
  const { x, y, step, width, height, centered, energy, mean } = patch;
  const count = width * height;
  const pitch = step * scale;
  for (const dy of yOffsets) {
    for (let dx = -xRadius; dx <= xRadius; dx++) {
      const x0 = left + (x + dx + 0.5) * scale - 0.5;
      const y0 = top + (y + dy + 0.5) * scale - 0.5;
      let sum = 0, square = 0, product = 0;
      for (let row = 0, k = 0; row < height; row++) {
        const py = y0 + row * pitch;
        const iy = Math.floor(py);
        const fy = py - iy;
        for (let col = 0; col < width; col++, k++) {
          const px = x0 + col * pitch;
          const ix = Math.floor(px);
          const fx = px - ix;
          const i = stride * iy + 4 * ix;
          const upper = luma(data, i) * (1 - fx) + luma(data, i + 4) * fx;
          const lower = luma(data, i + stride) * (1 - fx) + luma(data, i + stride + 4) * fx;
          const value = upper * (1 - fy) + lower * fy;
          product += value * centered[k];
          sum += value;
          square += value * value;
        }
      }
      const variance = square - sum * sum / count;
      if (Math.abs(sum / count - mean) < (patch.maxMeanError ?? 58) && variance > energy * 0.23 &&
          product > minimum * Math.sqrt(energy * variance)) return true;
    }
  }
  return false;
}

// Cloud scaling can place lower Currency Wars controls two reference pixels lower.
const currencyOffsets = [0, -1, 1, 2];
const resultOffsets = [0, -1, 1, 2, 3];
const exitLabel = { ...templates.exit, maxMeanError: 30 };
// The same victory text sits on a darker background than in Currency Wars.
// A double-drop notice moves both the heading and conversion row upwards.
const relicLayouts = [0, -18].map(shift => ({
  title: { ...templates.completed, y: templates.completed.y + 9 + shift, mean: templates.completed.mean - 60 },
  conversion: { ...templates.conversion, y: templates.conversion.y + shift },
}));

function relicVictory(view) {
  if (matches(view, { ...templates.exitZh, maxMeanError: 30 }, .82, 3, resultOffsets) &&
      matches(view, templates.repeatZh, .80, 5, resultOffsets) &&
      matches(view, templates.lineupZh, .78, 4, resultOffsets) &&
      matches(view, templates.relicSettingsZh, .78, 12, resultOffsets)) {
    return [0, -18].some(shift =>
      matches(view, { ...templates.victoryZh, y: templates.victoryZh.y + shift }, .84, 3, resultOffsets) &&
      matches(view, { ...templates.conversionZh, y: templates.conversionZh.y + shift }, .78, 8, resultOffsets));
  }
  // Planar results also show Relic Settings but lack Change Lineup. Calyx
  // victories have Change Lineup but lack the relic header and conversion row.
  if (!matches(view, exitLabel, 0.76, 3, resultOffsets) ||
      !matches(view, templates.repeat, 0.77, 5, resultOffsets) ||
      !matches(view, templates.changeLineup, 0.74, 4, resultOffsets) ||
      !matches(view, templates.relicSettings, 0.77, 20, resultOffsets)) return false;
  return relicLayouts.some(layout => matches(view, layout.title, 0.83, 3, resultOffsets) &&
    matches(view, layout.conversion, 0.74, 8, resultOffsets));
}

// The Beast Garden panel leaves Battle and the bench visible. Match the
// mint header and green footer in the centered 880 x 495 game area.
function chimeraPanel({ data, scale, left, top, stride }) {
  function green(x, y, min) {
    const i = stride * Math.round(top + y * scale) + 4 * Math.round(left + x * scale);
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    return g > min && g - r > 32 && g > b && b - r > 20;
  }
  return [425, 528, 601].filter(x => green(x, 35, 155)).length >= 2 &&
    [420, 477, 550].some(x => green(x, 215, 85));
}

// Read-only handoff for the red enemy banner over a blurred board.
function bossPreview({ data, scale, left, top, stride }) {
  function patch(x, y, red) {
    const i = stride * Math.round(top + y * scale) + 4 * Math.round(left + x * scale);
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    return red ? r > 70 && r > 2 * g && r > 1.8 * b : Math.max(r, g, b) < 55 && b > g;
  }
  return patch(410, 175, true) && patch(410, 205, true) && patch(410, 218, true) &&
    patch(70, 180, true) && patch(95, 240, true) && patch(410, 226) && patch(700, 182) &&
    patch(680, 275) && patch(620, 210);
}

// Only identify the transition for visual review. Neither the plane badge
// nor the route below it authorizes a click or proves a victory.
function currencyPlane({ data, scale, left, top, stride }) {
  function color(x, y, gold) {
    const i = stride * Math.round(top + y * scale) + 4 * Math.round(left + x * scale);
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    return gold ? r > 190 && g > 140 && b < 150 && r - b > 75 : b > r + 18 && b > g + 16 && r < 100;
  }
  if (![200, 240, 414, 470, 645].every(x => color(x, 291, false) && color(x, 407, false))) return;
  if (color(414, 188, true) && color(440, 188, true) && color(470, 225, true) && color(645, 225, false)) return 2;
  if (color(663, 188, true) && color(693, 188, true) && color(645, 225, true) && color(414, 225, false)) return 3;
}

function goldAutoIndicator({ data, scale, left, top, stride }) {
  let gold = 0;
  for (let y = 16; y < 28; y++) {
    const row = stride * Math.floor(top + (y + 0.5) * scale);
    for (let x = 799; x < 819; x++) {
      const i = row + 4 * Math.floor(left + (x + 0.5) * scale);
      if (data[i] > 155 && data[i + 1] > 128 && data[i] - data[i + 2] > 25) gold++;
    }
  }
  return gold >= 32;
}

// Read-only evidence. Missing controls during an animation, dim overlays,
// and a colorless auto icon are all inconclusive. Callers separately verify
// login and blockers before waiting, and recheck after every short interval.
export function inspectBattleFrame(image) {
  const { data, width, height } = image ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      data?.length !== width * height * 4) return null;
  const scale = Math.min(width / 880, height / 495);
  if (scale < 0.75) return null;
  const view = { data, scale, stride: width * 4, left: (width - 880 * scale) / 2, top: (height - 495 * scale) / 2 };
  // The highlighted side of the gold bow tie alternates during its animation.
  if (goldAutoIndicator(view) &&
      (matches(view, templates.auto, 0.77, 4) || matches(view, templates.autoLeft, 0.77, 4)) &&
      (matches(view, templates.pause, 0.78, 4) || matches(view, templates.speed, 0.78, 4))) {
    return { kind: 'battle', autoBattle: true };
  }
  if (matches(view, templates.battle, 0.75, 3, currencyOffsets) &&
      (matches(view, templates.bench, 0.73, 3, currencyOffsets) || matches(view, templates.phase, 0.80))) {
    if (chimeraPanel(view)) return { kind: 'choice', family: 'currency', choiceKind: 'chimera' };
    return { kind: 'preparation', family: 'currency' };
  }
  if (matches(view, templates.coins, 0.76) && matches(view, templates.completed, 0.78) &&
      matches(view, templates.continueChallenge, 0.75, 3, currencyOffsets)) {
    return { kind: 'battleResult', family: 'currency', victory: true };
  }
  const plane = currencyPlane(view);
  if (plane) return { kind: 'planeTransition', family: 'currency', plane };
  if (bossPreview(view)) return { kind: 'bossPreview', family: 'currency' };
  if (relicVictory(view)) {
    return { kind: 'battleResult', family: 'relic', victory: true,
      exit: [Math.round(view.left + 328 * scale), Math.round(view.top + 447 * scale)] };
  }
  return null;
}
