import { Buffer } from 'node:buffer';
import { planarResultTemplates } from './planar-result-templates.mjs';

// Geometry is relative to the 16:9 game image, excluding any black letterbox.
// The trusted reference is the English planar result with two buttons.
// RAF animations, loot slots, balance and resource counts are deliberately
// outside the patches. A match only binds Exit, never the adjacent paid repeat.
const patches = [
  { box: [372, 105, 749, 141], step: 2, correlation: 0.87, error: 17 }, // Challenge Completed
  { box: [631, 30, 726, 49], step: 1, correlation: 0.76, error: 22 }, // Relic Settings
  { box: [531, 180, 588, 197], step: 1, correlation: 0.75, error: 23 }, // Rewards
  { box: [402, 560, 433, 577], step: 1, correlation: 0.80, error: 24 }, // Exit text
  { box: [305, 550, 531, 587], step: 3, correlation: 0.88, error: 16 }, // enabled Exit body
];
// The double-drop and ordinary reward layouts move the title and the reward
// heading together. The controls stay at the bottom in both layouts.
const contentShifts = [0, 22];
const captureShifts = [[0, 0]];
for (const y of [0, -1, 1, 2, 3]) {
  for (const x of [0, -1, 1, 2]) {
    if (x || y) captureShifts.push([x, y]);
  }
}
// A changed digit count shifts only the right-aligned Relic Settings label.
const headerOffsets = [...captureShifts];
for (let delta = 2; delta <= 32; delta++) {
  for (const y of [0, -1, 1]) headerOffsets.push([delta, y], [-delta, y]);
}

function canvas(image) {
  if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
      image.width <= 0 || image.height <= 0 || image.data?.length !== image.width * image.height * 4) return;
  const scale = Math.min(image.width / 1120, image.height / 630);
  if (scale < 0.65) return;
  return { image, scale, left: (image.width - 1120 * scale) / 2, top: (image.height - 630 * scale) / 2 };
}

function gray(c, x, y) {
  const { width, data } = c.image;
  const px = c.left + (x + 0.5) * c.scale - 0.5;
  const py = c.top + (y + 0.5) * c.scale - 0.5;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const at = (iy * width + ix) * 4;
  const luminance = i => (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) / 256;
  const first = (1 - fx) * luminance(at) + fx * luminance(at + 4);
  const row = at + 4 * width;
  const second = (1 - fx) * luminance(row) + fx * luminance(row + 4);
  return (1 - fy) * first + fy * second;
}

function read(c, patch, dx, dy) {
  const [left, top, right, bottom] = patch.box;
  const values = [];
  for (let y = top; y < bottom; y += patch.step) {
    for (let x = left; x < right; x += patch.step) values.push(gray(c, x + dx, y + dy));
  }
  return values;
}

function matches(template, observed, patch) {
  let sumA = 0, sumB = 0, sqA = 0, sqB = 0, product = 0, error = 0;
  for (let i = 0; i < template.length; i++) {
    const a = template[i], b = observed[i];
    sumA += a;
    sumB += b;
    sqA += a * a;
    sqB += b * b;
    product += a * b;
    error += Math.abs(a - b);
  }
  const n = template.length;
  const denominator = Math.sqrt((sqA - sumA * sumA / n) * (sqB - sumB * sumB / n));
  return error / n <= patch.error && denominator > 0 &&
    (product - sumA * sumB / n) / denominator >= patch.correlation;
}

export function buildPlanarResultObserver(referenceRgba) {
  const reference = referenceRgba === undefined ? null : canvas(referenceRgba);
  if (referenceRgba !== undefined && !reference) throw new TypeError('需要完整的已核验结算参考图。');
  const templates = reference ? patches.map(patch => read(reference, patch, 0, 0))
    : planarResultTemplates.map(patch => Buffer.from(patch, 'base64'));
  return currentRgba => {
    const current = canvas(currentRgba);
    if (!current) return null;
    const found = (i, offsets, shift = 0) => offsets.some(([x, y]) =>
      matches(templates[i], read(current, patches[i], x, y + shift), patches[i]));
    if (!contentShifts.some(shift => found(0, captureShifts, shift) && found(2, captureShifts, shift)) ||
        !found(3, captureShifts) || !found(4, captureShifts) || !found(1, headerOffsets)) return null;
    return { screen: 'daily.staminaResult',
      exit: [Math.round(current.left + 418 * current.scale), Math.round(current.top + 569 * current.scale)] };
  };
}
