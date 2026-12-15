import { rewardNumbers, rewardPatches } from './reward-templates.mjs';

// Recognize the claim prompt and the actual receipts independently.
// All output positions refer to the caller's compressed full image.
function shape(rows) {
  const gray = Array.from(rows.join(''), value => parseInt(value, 16) * 17);
  const mean = gray.reduce((sum, value) => sum + value, 0) / gray.length;
  const values = gray.map(value => value - mean);
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  return { width: rows[0].length, height: rows.length, values, norm };
}

const patches = Object.fromEntries(Object.entries(rewardPatches)
  .map(([key, patch]) => [key, { ...patch, ...shape(patch.rows) }]));
const numbers = rewardNumbers.map(({ amount, rows }) => ({ amount, ...shape(rows) }));

function readArea(view, x, y, width, height) {
  const { image, scale, left, top } = view;
  const pixels = new Uint8Array(width * height);
  const data = image.data;
  for (let row = 0; row < height; row++) {
    const py = top + (y + row + 0.5) * scale - 0.5;
    const iy = Math.floor(py), fy = py - iy;
    for (let col = 0; col < width; col++) {
      const px = left + (x + col + 0.5) * scale - 0.5;
      const ix = Math.floor(px), fx = px - ix;
      const a = (iy * image.width + ix) * 4;
      const b = a + image.width * 4;
      const gray = i => (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) / 256;
      const first = gray(a) * (1 - fx) + gray(a + 4) * fx;
      const second = gray(b) * (1 - fx) + gray(b + 4) * fx;
      pixels[row * width + col] = first * (1 - fy) + second * fy;
    }
  }
  return { pixels, width };
}

function correlation(area, patch, dx, dy, minContrast, minPeak) {
  const { values, step = 1, width, height } = patch;
  let sum = 0, square = 0, dot = 0, n = 0, peak = 0;
  for (let j = 0; j < height; j++) {
    const start = (dy + j * step) * area.width + dx;
    for (let i = 0; i < width; i++) {
      const v = area.pixels[start + i * step];
      sum += v;
      square += v * v;
      dot += v * values[n++];
      peak = Math.max(peak, v);
    }
  }
  const variance = square - sum * sum / n;
  if (peak < minPeak || variance < n * minContrast * minContrast) return 0;
  return dot / (Math.sqrt(variance) * patch.norm);
}

function locate(view, patch, radiusX, radiusY, minContrast, minPeak, x = patch.x) {
  const area = readArea(view, x - radiusX, patch.y - radiusY,
    patch.width * patch.step + 2 * radiusX, patch.height * patch.step + 2 * radiusY);
  let best = { score: 0 };
  for (let dy = 0; dy <= radiusY * 2; dy++) {
    for (let dx = 0; dx <= radiusX * 2; dx++) {
      const score = correlation(area, patch, dx, dy, minContrast, minPeak);
      if (score > best.score) best = { score, x: x + dx - radiusX, y: patch.y + dy - radiusY };
    }
  }
  return best;
}

// The dark number strip under Stellar Jade can be just ten pixels tall.
// Require both a strong glyph match and separation from the runner up.
function scoreCount(view, x, y) {
  const area = readArea(view, x - 16, y - 7, 32, 14);
  const best = numbers.map(patch => {
    let score = 0;
    for (let dy = 0; dy <= 4; dy++) {
      for (let dx = 0; dx <= 4; dx++) {
        score = Math.max(score, correlation(area, patch, dx, dy, 25, 155));
      }
    }
    return { amount: patch.amount, score };
  }).sort((a, b) => b.score - a.score);
  const runnerUp = best.find(candidate => candidate.amount !== best[0].amount);
  return { ...best[0], margin: best[0].score - runnerUp.score };
}

function readCount(view, x, y) {
  const first = scoreCount(view, x, y);
  if (first.score < 0.89) return null;
  if (first.margin >= 0.04) return first.amount;
  // Subpixel alignment can blur the left edge of a 4 into a 6. Only
  // rescue a close call when all four shifts agree on the same number.
  const votes = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) =>
    scoreCount(view, x + dx / 3, y + dy / 3));
  if (votes.some(v => v.amount !== first.amount)) return null;
  const clear = votes.filter(v => v.score >= 0.89 && v.margin >= 0.04);
  return clear.length >= 3 && clear.some(v => v.score >= 0.95) ? first.amount : null;
}

function receiptCount(view) {
  // In the single-row receipt the first item is centered alone, and
  // shifts left by half a slot with each additional item.
  for (const x of [539, 484, 430, 375, 320, 266, 211, 157]) {
    const icon = locate(view, patches.jadeIcon, 3, 4, 27, 210, x);
    if (icon.score >= 0.86) return readCount(view, icon.x + 21, icon.y + 59);
  }
  return null;
}

// Network and inventory warnings can cover only the middle of the page.
// Their narrow bright-on-dark text strokes also cross the gap between cards.
function hasNotice(view) {
  const { pixels, width } = readArea(view, 497, 290, 126, 51);
  let denseRows = 0;
  for (let start = 0; start < pixels.length; start += width) {
    let strokes = 0, bright = false;
    for (let i = start; i < start + width; i++) {
      if (pixels[i] < 90) bright = false;
      if (pixels[i] > 160 && !bright) {
        strokes++;
        bright = true;
      }
    }
    if (strokes >= 11) denseRows++;
    if (denseRows >= 2) return true;
  }
  return false;
}

export function recognizeRewardPage(image) {
  if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
      image.width < 768 || image.height < 432 || image.data?.length !== image.width * image.height * 4) {
    return null;
  }
  const scale = Math.min(image.width / 1120, image.height / 630);
  const view = { image, scale, left: (image.width - 1120 * scale) / 2, top: (image.height - 630 * scale) / 2 };
  const point = y => [Math.round(image.width / 2), Math.round(view.top + y * scale)];
  const english = locate(view, patches.itemsTitle, 3, 10, 17, 122).score >= 0.72;
  if (english || locate(view, patches.itemsTitleZh, 3, 10, 17, 122).score >= 0.82) {
    const header = english ? patches.itemsTitle : patches.itemsTitleZh;
    const close = english ? patches.closePrompt : patches.closePromptZh;
    const minPrompt = english ? 0.69 : 0.80;
    const prompt = locate(view, close, 3, 4, 12, 135);
    if (prompt.score < minPrompt || hasNotice(view)) return null;
    // Both strings fade in during the animation. A visible item can be
    // reported early, but only bind the dismiss point after the fade.
    const ready = locate(view, header, 3, 5, 22, 160).score >= (english ? 0.72 : 0.82) &&
      locate(view, close, 3, 4, 21, 178).score >= minPrompt;
    return { kind: 'itemsObtained', phase: 'receipt', dismissAt: ready ? point(465) : null,
      jadeAmount: receiptCount(view) };
  }
  const en = locate(view, patches.supplyTitle, 3, 4, 24, 197).score >= 0.73 &&
    (locate(view, patches.supplyPrompt, 3, 4, 19, 174).score >= 0.68 ||
      locate(view, patches.supplyPromptWide, 3, 3, 19, 174).score >= 0.82);
  if (!en && !(locate(view, patches.supplyTitleZh, 3, 4, 24, 197).score >= 0.82 &&
      locate(view, patches.supplyPromptZh, 3, 4, 19, 174).score >= 0.80)) return null;
  if (hasNotice(view)) return null;
  const dismissAt = point(545);
  const icon = locate(view, patches.supplyIcon, 3, 5, 24, 211);
  if (icon.score >= 0.81) {
    const amount = readCount(view, icon.x + 23, icon.y + 64);
    return { kind: 'supply', phase: 'receipt', dismissAt, jadeAmount: amount === 90 ? 90 : null };
  }
  if (locate(view, patches.supplySeal, 5, 36, 31, 179).score < 0.62) return null;
  return { kind: 'supply', phase: 'claimable', dismissAt, jadeAmount: null };
}
