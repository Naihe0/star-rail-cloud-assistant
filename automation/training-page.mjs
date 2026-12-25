// Recognize the English Daily Training panel in the current full-frame RGBA image.
// Coordinates below describe a reference panel of width 850, not the browser
// viewport. The pale strip directly beneath the dark tabs sets translation and scale.
import { trainingTemplates } from './training-templates.mjs';
import { recognizeTrainingCards } from './training-cards.mjs';

const tierCenters = [372, 514, 655, 797, 939];
const imagePatch = rows => rows.map(row => Array.from(row, hex => parseInt(hex, 16) * 17));
const shapes = Object.fromEntries(['tab', 'neighbor', 'claimed', 'claimable', 'claimableDarkGift', 'locked']
  .map(key => [key, imagePatch(trainingTemplates[key])]));

function lightStrip(data, i) {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  return Math.min(r, g, b) >= 170 && Math.max(r, g, b) - Math.min(r, g, b) <= 30;
}

function sampleGray(layout, x, y) {
  const { image, left, top, scale } = layout;
  const px = left + (x - 138) * scale, py = top + (y - 147) * scale;
  const ix = Math.floor(px), iy = Math.floor(py);
  const i = (iy * image.width + ix) * 4, row = image.width * 4;
  const gray = j => (77 * image.data[j] + 150 * image.data[j + 1] + 29 * image.data[j + 2]) / 256;
  const fx = px - ix, fy = py - iy;
  return (gray(i) * (1 - fx) + gray(i + 4) * fx) * (1 - fy) +
    (gray(i + row) * (1 - fx) + gray(i + row + 4) * fx) * fy;
}

// A correlation gate checks the symbol's shape. Absolute brightness also
// matters: a modal dialog often leaves the genuine panel visible behind it.
function matchPatch(layout, patch, x, y, width, height, tolerance, minContrast, radius = 2) {
  let best = -1;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      let aSum = 0, bSum = 0, aa = 0, bb = 0, ab = 0, error = 0;
      const rows = patch.length, cols = patch[0].length, n = rows * cols;
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const a = patch[j][i];
          const b = sampleGray(layout, x + dx + (i + 0.5) * width / cols - 0.5,
                                      y + dy + (j + 0.5) * height / rows - 0.5);
          aSum += a; bSum += b; aa += a * a; bb += b * b; ab += a * b;
          error += Math.abs(a - b);
        }
      }
      const observedVariance = bb - bSum * bSum / n;
      if (error / n > tolerance || observedVariance < n * minContrast * minContrast) continue;
      const corr = (ab - aSum * bSum / n) /
        Math.sqrt((aa - aSum * aSum / n) * observedVariance);
      best = Math.max(best, corr);
    }
  }
  return best;
}

function findPanel(image, allowReview) {
  const { width, height, data } = image;
  const gameWidth = Math.min(width, height * 16 / 9);
  const minWidth = Math.max(380, Math.floor(0.56 * gameWidth));
  const maxWidth = Math.ceil(0.89 * gameWidth);
  let bestLayout = null, bestScore = 0, checkOnly = null, checkScore = 1.58;
  const delayed = allowReview ? new Map() : null;
  for (let y = Math.floor(height * 0.13); y < height * 0.44; y++) {
    if (bestLayout && y > bestLayout.top + 12 * bestLayout.scale) break;
    let start = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && lightStrip(data, (y * width + x) * 4)) continue;
      const length = x - start;
      if (length >= minWidth && length <= maxWidth) {
        const scale = length / 850;
        const at = (Math.round(y - 20 * scale) * width + Math.round(start + 10 * scale)) * 4;
        if (y >= 42 * scale && y + 75 * scale < height &&
            data[at] < 90 && data[at + 1] < 90) {
          const layout = { image, left: start, top: y, scale };
          if (delayed && delayed.size < 12 && !delayed.has(start + '/' + length)) {
            delayed.set(start + '/' + length, layout);
          }
          const tab = matchPatch(layout, shapes.tab, 199, 110, 27, 27, 35, 54, 0);
          if (tab > 0.78) {
            const neighbor = matchPatch(layout, shapes.neighbor, 265, 109, 31, 30, 37, 32, 0);
            if (neighbor > 0.77 && tab + neighbor > bestScore) {
              bestScore = tab + neighbor;
              bestLayout = layout;
            } else if (tab > 0.82 && neighbor > 0.75 && tab + neighbor > checkScore) {
              checkOnly = { ...layout, checkOnly: true };
              checkScore = tab + neighbor;
            }
          }
        }
      }
      start = x + 1;
    }
  }
  if (bestLayout || checkOnly || !delayed) return bestLayout ?? checkOnly;
  // A glowing gift can interrupt the first rows of the light strip. Try
  // the same two tab anchors just above its first full row for scans only.
  for (const candidate of delayed.values()) {
    for (let dy = 1; dy <= Math.ceil(10 * candidate.scale); dy++) {
      const layout = { ...candidate, top: candidate.top - dy };
      if (layout.top < 42 * layout.scale) break;
      const tab = matchPatch(layout, shapes.tab, 199, 110, 27, 27, 35, 54, 0);
      if (tab <= .82) continue;
      const neighbor = matchPatch(layout, shapes.neighbor, 265, 109, 31, 30, 37, 32, 0);
      if (neighbor > .75 && tab + neighbor > checkScore) {
        checkOnly = { ...layout, checkOnly: true, displaced: true };
        checkScore = tab + neighbor;
      }
    }
  }
  return checkOnly;
}

function tierIcon(layout, cx, checkOnly = false) {
  const { image, left, top, scale } = layout;
  let gold = 0, redBadge = 0;
  for (let y = 159; y < 199; y += 2) {
    for (let x = cx - 19; x < cx + 23; x += 2) {
      const col = Math.round(left + (x - 138) * scale), row = Math.round(top + (y - 147) * scale);
      const i = (row * image.width + col) * 4;
      const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2];
      if (r > 145 && r - b > 45 && g - b > 18) gold++;
      if (x >= cx + 2 && y < 179 && r > 135 && r - g > 75 && g < 145) redBadge++;
    }
  }
  // Chroma bleed around gold ticks on a Retina stream can look like a
  // small red badge. This second pass can only confirm a checkmark.
  if (checkOnly) {
    const score = patch => matchPatch(layout, patch, cx - 15, 166, 31, 31, 30, 14);
    return gold >= 95 && redBadge <= 12 && score(shapes.claimed) >= 0.86 &&
      score(shapes.claimable) < 0.69 && score(shapes.claimableDarkGift) < 0.69;
  }
  let state;
  if (redBadge >= 9 && gold >= 110) state = 'claimable';
  else if (redBadge <= 2 && gold >= 60) state = 'claimed';
  else if (redBadge <= 2 && gold <= 10) state = 'locked';
  else return null;
  const fits = patch => matchPatch(layout, patch, cx - 15, 166, 31, 31,
    state === 'locked' ? 17 : 30, state === 'locked' ? 9 : 14) >= 0.69;
  if (fits(shapes[state])) return state;
  return state === 'claimable' && fits(shapes.claimableDarkGift) ? state : null;
}

const digitTemplates = Object.entries(trainingTemplates.glyphs).flatMap(([digit, variants]) =>
  variants.map(({ ratio, rows }) => ({ digit, ratio, ink: imagePatch(rows).flat().map(v => v / 255) })));

// Compare each connected digit separately so the shared "00" suffix cannot
// outweigh an incorrect hundreds digit. Resample the observed ink by area.
function readDigit(ink, left, right) {
  let top = ink.length, bottom = 0;
  for (let y = 0; y < ink.length; y++) {
    if (ink[y].slice(left, right).some(v => v > 0.43)) {
      top = Math.min(top, y); bottom = y + 1;
    }
  }
  const width = right - left, height = bottom - top;
  if (width < 2 || width > 12 || height < 9 || height > 18) return null;
  const values = [];
  for (let j = 0; j < 10; j++) {
    for (let i = 0; i < 7; i++) {
      const x0 = i * width / 7, x1 = (i + 1) * width / 7;
      const y0 = j * height / 10, y1 = (j + 1) * height / 10;
      let area = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          area += ink[top + yy][left + xx] *
            (Math.min(x1, xx + 1) - Math.max(x0, xx)) * (Math.min(y1, yy + 1) - Math.max(y0, yy));
        }
      }
      values.push(area * 70 / (width * height));
    }
  }
  const scores = new Map();
  for (const ref of digitTemplates) {
    const shapeError = values.reduce((sum, v, i) => sum + Math.abs(v - ref.ink[i]), 0) / values.length;
    const error = shapeError + 0.23 * Math.abs(width / height - ref.ratio);
    scores.set(ref.digit, Math.min(scores.get(ref.digit) ?? Infinity, error));
  }
  const ranked = [...scores].sort((a, b) => a[1] - b[1]);
  if (ranked[0][1] > 0.23 || ranked[1][1] - ranked[0][1] < 0.023) return null;
  return ranked[0][0];
}

function activityNumber(layout) {
  const gray = Array.from({ length: 20 }, (_, y) =>
    Array.from({ length: 39 }, (_, x) => sampleGray(layout, 180 + x, 199 + y)));
  const sorted = gray.flat().sort((a, b) => a - b);
  const background = sorted[Math.floor(sorted.length * 0.9)], contrast = background - sorted[0];
  if (background < 178 || contrast < 105) return null;
  const ink = gray.map(row => row.map(v => Math.max(0, Math.min(1, (background - v) / contrast))));
  let start = -1, text = '';
  for (let x = 0; x <= gray[0].length; x++) {
    if (ink.some(row => row[x] > 0.43)) {
      if (start === -1) start = x;
    } else if (start !== -1) {
      const digit = readDigit(ink, start, x);
      if (digit === null) return null;
      text += digit; start = -1;
    }
  }
  if (!/^(0|[1-5]00)$/.test(text)) return null;
  return Number(text);
}

// Tiny glyphs can straddle a pixel boundary after the stream is downsampled.
// Only repair a missing read when multiple nearby alignments agree. Tier icons
// still have to independently match the resulting number.
function readActivity(layout) {
  const value = activityNumber(layout);
  if (value !== null) return value;
  const candidates = [];
  for (const [dx, dy] of [[-0.6, 0], [0.6, 0], [0, -0.6], [0, 0.6]]) {
    const alternative = activityNumber({ ...layout, left: layout.left + dx, top: layout.top + dy });
    if (alternative !== null) candidates.push(alternative);
  }
  return candidates.length >= 2 && new Set(candidates).size === 1 ? candidates[0] : null;
}

export function recognizeTrainingPage(image, { readCards = false, allowReview = false } = {}) {
  if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
      image.width < 380 || image.height < 220 || image.data?.length !== image.width * image.height * 4) return null;
  const layout = findPanel(image, allowReview);
  if (!layout) return null;
  const activity = readActivity(layout);
  if (activity === null) return null;
  const tiers = tierCenters.map(cx => tierIcon(layout, cx)), targets = [];
  if (layout.checkOnly || tiers.includes(null)) {
    const checks = tierCenters.map(cx => tierIcon(layout, cx, true));
    const complete = activity === 500 && checks.every(Boolean) && !layout.displaced;
    if (!complete && (!allowReview || !checks.some(Boolean))) return null;
    // Only the read-only scanner may combine strong checkmarks with gifts
    // or locked tiers. Never create a click target or infer a task card.
    const states = tiers.map((state, i) => checks[i] ? 'claimed' : state);
    if (states.some((state, i) => !state || (state === 'claimed' && !checks[i]) ||
        (state === 'locked') !== ((i + 1) * 100 > activity))) return null;
    const result = { training: { activity, tiers: states }, targets: [] };
    if (!complete) result.readOnly = true;
    if (readCards) result.cardRead = { cards: [], targets: [], complete: false };
    return result;
  }
  for (const [i, state] of tiers.entries()) {
    const threshold = (i + 1) * 100;
    if (!state || (threshold > activity) !== (state === 'locked')) return null;
    if (state === 'claimable') targets.push({ threshold, at: [
      Math.round(layout.left + (tierCenters[i] - 138) * layout.scale),
      Math.round(layout.top + (182 - 147) * layout.scale),
    ] });
  }
  const result = { training: { activity, tiers }, targets };
  if (readCards) result.cardRead = recognizeTrainingCards(layout);
  return result;
}
