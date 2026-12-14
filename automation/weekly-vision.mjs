import { weeklyTemplates } from './weekly-templates.mjs';

const shapes = Object.fromEntries(Object.entries(weeklyTemplates).map(([name, rows]) => {
  const pixels = Array.from(rows.join(''), hex => parseInt(hex, 16) * 17);
  const mean = pixels.reduce((sum, v) => sum + v, 0) / pixels.length;
  const ink = pixels.map(v => v - mean);
  const norm = Math.sqrt(ink.reduce((sum, v) => sum + v * v, 0));
  return [name, { width: rows[0].length, height: rows.length, ink, norm }];
}));

function pixel(view, x, y) {
  return 4 * (Math.floor(view.top + (y + 0.5) * view.scale) * view.width +
    Math.floor(view.left + (x + 0.5) * view.scale));
}

function score(view, name, x, y, step = 2) {
  const { data } = view;
  const { width, height, ink, norm } = shapes[name];
  let sum = 0, square = 0, dot = 0, n = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const off = pixel(view, x + col * step, y + row * step);
      const v = (77 * data[off] + 150 * data[off + 1] + 29 * data[off + 2]) / 256;
      sum += v;
      square += v * v;
      dot += v * ink[n++];
    }
  }
  const variance = square - sum * sum / n;
  return variance > n * 64 ? dot / (norm * Math.sqrt(variance)) : 0;
}

function match(view, name, x, y, step = 2, radius = 2) {
  let best = 0;
  for (let j = -radius; j <= radius; j++) {
    for (let i = -radius; i <= radius; i++) {
      best = Math.max(best, score(view, name, x + i, y + j, step));
    }
  }
  return best;
}

// Point Rewards uses ten stops and a separate illuminated progress line.
// A check is evidence of collection; filling the line alone never is.
function marker(view, x) {
  let green = 0;
  for (let y = 380; y <= 394; y++) {
    for (let dx = -5; dx <= 5; dx++) {
      green = Math.max(green, view.data[pixel(view, x + dx, y) + 1]);
    }
  }
  return green >= 169 ? true : green <= 135 ? false : null;
}

function pointCount(view, markers) {
  const lit = markers.filter(Boolean).length;
  const stable = markers.every((value, j) => value === (j < lit));
  const long = match(view, 'cap', 152, 423, 2, 4) > 0.77;
  const short = match(view, 'cap', 101, 424, 2, 4) > 0.77;
  if (long === short) return null;
  if (!stable) return null;
  if (short && lit === 0 && match(view, 'now0', 87, 424, 1, 3) > 0.8) return 0;
  if (long && lit === 8 && match(view, 'now15000', 89, 425, 2, 4) > 0.84) {
    // Other five-digit scores can light the same eight stops. Check that
    // the solid portion ends where the displayed 15000 should put it.
    let before = 0, after = 0;
    for (let y = 379; y < 395; y++) {
      for (let x = 827; x < 832; x++) {
        before = Math.max(before, view.data[pixel(view, x, y) + 1]);
        after = Math.max(after, view.data[pixel(view, x + 16, y) + 1]);
      }
    }
    if (before >= 125 && after <= 110) return 15000;
  }
  if (long && lit === 10 && match(view, 'now18000', 86, 423, 2, 5) > 0.86) return 18000;
  return null;
}

function jadeQuantity(view, x, j) {
  if (j !== 1 && j !== 6) return null;
  if (match(view, 'jade', x - 14, 283, 2, 3) < 0.83) return null;
  const read = n => Math.max(...['jade', 'lit', 'alt'].map(k =>
    match(view, k + n, x - 11, 311, 1, 4)));
  const expected = j === 1 ? 120 : 105;
  const quantity = read(expected);
  return quantity >= 0.69 && quantity - read(225 - expected) >= 0.06 ? expected : null;
}

function readTier(view, j, x, lit) {
  const { data } = view;
  const label = match(view, 'tier' + j, x - 20, 338, 2, 3);
  const points = label >= 0.57 ? (j + 1) * 1800 : null;
  const result = { points, status: 'unknown', stellarJade: null };
  if (points === null || lit === null) return result;
  let red = 0, edge = 0;
  for (let y = 274; y < 299; y++) {
    for (let dx = 9; dx < 27; dx++) {
      const off = pixel(view, x + dx, y);
      if (data[off] > 140 && data[off] - data[off + 1] > 72 && data[off] - data[off + 2] > 55) red++;
    }
  }
  for (let y = 273; y < 326; y++) edge += data[pixel(view, x - 33, y)];
  edge /= 53;
  if (edge < 115 && lit && red < 15 && match(view, 'tick', x - 15, 286, 2, 3) > 0.78) {
    result.status = 'claimed';
    return result;
  }
  if (edge < 168 || match(view, 'item' + j, x - 20, 283, 3, 3) < 0.5) return result;
  if (lit && red > 75 && match(view, 'badge', x + 10, 278, 1, 3) >= 0.71) result.status = 'unclaimed';
  if (!lit && red < 15) result.status = 'locked';
  if (result.status !== 'unknown') result.stellarJade = jadeQuantity(view, x, j);
  return result;
}

// Read only. No "Claim All" recommendation: some rewards can exceed an inventory cap.
export function inspectWeeklyFrame(image) {
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height) ||
      image.width < 768 || image.height < 432 ||
      image.data?.length !== image.width * image.height * 4) return null;
  const { width, height, data } = image;
  const scale = Math.min(width / 1120, height / 630);
  const view = { width, data, scale, left: (width - 1120 * scale) / 2, top: (height - 630 * scale) / 2 };
  if (match(view, 'title', 45, 191) < 0.73 || match(view, 'label', 84, 407, 2, 3) < 0.67) return null;
  const centers = Array.from({ length: 10 }, (_, j) => Math.round(91 + j * 101.55));
  const markers = centers.map(x => marker(view, x));
  const tiers = centers.map((x, j) => readTier(view, j, x, markers[j]));
  if (tiers.filter(t => t.points !== null).length < 7) return null;
  const currentPoints = pointCount(view, markers);
  const maxPoints = currentPoints === null ? null : 18000;
  const complete = currentPoints !== null && tiers.every((t, j) =>
    t.status !== 'unknown' && (!(j === 1 || j === 6) || t.status === 'claimed' || t.stellarJade !== null));
  const unclaimedJade = complete ? tiers.reduce((sum, t) =>
    sum + (t.status === 'unclaimed' ? t.stellarJade ?? 0 : 0), 0) : null;
  return { kind: 'weeklyRewards', currentPoints, maxPoints, tiers, unclaimedJade };
}
