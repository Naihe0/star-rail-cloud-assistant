// White distance captions are tiny. Fit a whole string ending with 米 and
// require independently visible strokes in every character. Unknown is OK.
const digits = [
  '01110/11011/10001/10001/10001/10001/11011/01110',
  '00110/01110/10110/00110/00110/00110/00110/00110',
  '01110/11011/00001/00011/00110/01100/11000/11111',
  '01110/11011/00001/00110/00011/00001/11011/01110',
  '00010/00110/00100/01101/01001/11001/11111/00001',
  '11111/10000/10000/11110/00011/00001/11011/01110',
  '00010/00110/01100/11110/11011/10001/11011/01110',
  '11111/10001/00010/00010/00100/00100/01000/01000',
  '01110/11011/11011/01110/11011/10001/11011/01110',
  '01110/11011/10001/11011/01111/00110/01100/01000',
];
const suffix = '010010010/010010010/001010100/000010000/111111111/000111000/001010100/010010010/100010001';
function kernel(shape) {
  const a = shape.split('/');
  const v = [];
  for (let j = -1; j <= a.length; j++)
    for (let i = -1; i <= a[0].length; i++) {
      let z = 0;
      for (let h = -1; h <= 1; h++)
        for (let w = -1; w <= 1; w++) if (a[j + h]?.[i + w] === '1') z += (h ? 1 : 4) * (w ? 1 : 4);
      v.push(z);
    }
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const norm = Math.hypot(...v.map((x) => x - mean));
  return Float64Array.from(v, (x) => (x - mean) / norm);
}
const chars = digits.map(kernel);
const unit = [kernel(suffix)];
function compare(p, x, y, w, h, table) {
  const width = table === unit ? 9 : 5,
    height = table === unit ? 9 : 8;
  const buf = new Float64Array((width + 2) * (height + 2));
  let sum = 0,
    sq = 0,
    k = 0,
    peak = 0;
  for (let j = -1; j <= height; j++)
    for (let i = -1; i <= width; i++) {
      const z = p(x + ((i + 0.5) / width - 0.5) * w, y + ((j + 0.5) / height - 0.5) * h);
      peak = Math.max(peak, z);
      sum += z;
      sq += z * z;
      buf[k++] = z;
    }
  const norm = Math.sqrt(Math.max(0, sq - (sum * sum) / k));
  if (norm < 13 * Math.sqrt(k) || peak < 125) return;
  let score = -1,
    next = -1,
    id;
  for (let i = 0; i < table.length; i++) {
    let dot = 0;
    for (let j = 0; j < k; j++) dot += buf[j] * table[i][j];
    const s = dot / norm;
    if (s > score) {
      next = score;
      score = s;
      id = i;
    } else if (s > next) next = s;
  }
  return { score, margin: score - next, id };
}

function chineseDistance(pixel) {
  const results = new Map();
  for (let n = 1; n <= 3; n++)
    for (let y = 19.5; y <= 24.5; y += 0.5)
      for (let x = n * 3.35 - 2.5; x <= n * 3.35 + 2.5; x += 0.5) {
        const u = compare(pixel, x, y, 10.6, 9.6, unit);
        if (!u || u.score < 0.4) continue;
        for (const pitch of [6.55, 6.95, 7.35]) {
          let value = '',
            score = u.score,
            margin = 2,
            floor = 1;
          for (let i = 0; i < n; i++) {
            const g = compare(pixel, x - 8.55 - (n - i - 1) * pitch, y + 0.22, 5.2, 8.35, chars);
            if (!g || (!g.id && n > 1 && !i)) break;
            score += g.score;
            floor = Math.min(floor, g.score);
            margin = Math.min(margin, g.margin);
            value += g.id;
          }
          if (value.length !== n) continue;
          // A two-digit suffix can overlap the search window for one digit.
          // Penalize truncating a visible leading digit and off-centre strings.
          score = (score - 0.5) / (n + 1) - Math.abs(x - (n * 3.4 - 0.65)) * 0.01;
          if (score > (results.get(value)?.score ?? 0))
            results.set(value, { meters: Number(value), score, margin, floor, unit: u.score, x, y, pitch });
        }
      }
  const [best, next] = [...results.values()].sort((a, b) => b.score - a.score);
  if (!best) return;
  best.lead = best.score - (next?.score ?? 0);
  return best;
}

const blur = Array.from({ length: 7 }, (_, i) => Math.exp(-((i - 3) ** 2) / (2 * 1.4 ** 2)));
const total = blur.reduce((a, b) => a + b, 0);
const size = 56;
const sample = (a) => (x, y) => {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = x - i,
    v = y - j,
    k = (j - 2) * size + i + 28;
  return (1 - v) * ((1 - u) * a[k] + u * a[k + 1]) + v * ((1 - u) * a[k + size] + u * a[k + size + 1]);
};

// Sample a fixed patch in 1280x720 coordinates. Contrast against both the
// local mean and the background after a morphological opening. A disagreement
// is missing evidence, never a reason to walk or press an interaction key.
function captionEvidence(image, cx, cy, scale) {
  const s = (scale * 880) / 1280;
  if (![cx, cy, s].every(Number.isFinite) || s < 0.65 || s > 3.5) return;
  const { width, height, data } = image;
  cx = Math.round(cx);
  cy = Math.round(cy);
  if (cx - 29 * s < 0 || cx + 30 * s >= width || cy < 0 || cy + 41 * s >= height) return;
  const a = new Float32Array(size * 38);
  const mean = new Float32Array(a.length),
    eroded = new Float32Array(a.length);
  const light = (k) => Math.min(data[k], data[k + 1], data[k + 2]);
  for (let j = 0; j < 38; j++)
    for (let i = 0; i < size; i++) {
      const x = cx + (i - 28) * s,
        y = cy + (j + 2) * s,
        u = x - Math.floor(x),
        v = y - Math.floor(y);
      const k = (Math.floor(y) * width + Math.floor(x)) * 4,
        b = k + 4 * width;
      a[j * size + i] =
        (1 - v) * ((1 - u) * light(k) + u * light(k + 4)) + v * ((1 - u) * light(b) + u * light(b + 4));
    }
  for (let j = 2; j < 37; j++)
    for (let i = 2; i < size - 1; i++) {
      let low = 255,
        z = 0;
      const k = j * size + i;
      for (let y = -2; y <= 1; y++) for (let x = -2; x <= 1; x++) low = Math.min(low, a[k + y * size + x]);
      eroded[k] = low;
      if (i >= 3 && i < size - 3) for (let r = -3; r <= 3; r++) z += blur[r + 3] * a[k + r];
      mean[k] = z / total;
    }
  const hp = new Uint8Array(a.length),
    top = new Uint8Array(a.length);
  for (let j = 5; j < 34; j++)
    for (let i = 4; i < size - 3; i++) {
      const k = j * size + i;
      let z = 0,
        high = 0;
      for (let r = -3; r <= 3; r++) z += blur[r + 3] * mean[k + r * size];
      for (let y = -2; y <= 1; y++)
        for (let x = -2; x <= 1; x++) high = Math.max(high, eroded[k + y * size + x]);
      hp[k] = Math.min(255, Math.max(0, 90 + 1.2 * (a[k] - z / total)));
      top[k] = Math.min(255, Math.max(0, 90 + 1.2 * (a[k] - high)));
    }
  const first = chineseDistance(sample(hp));
  if (!first) return;
  const second = chineseDistance(sample(top));
  if (second) return { first, second };
}

// For corroborating a star silhouette only. Two independent contrast
// passes must both see digits followed by 米. This cannot supply a distance.
export function hasChineseDistanceLabel(image, cx, cy, scale) {
  const pair = captionEvidence(image, cx, cy, scale);
  if (!pair) return false;
  const { first, second } = pair;
  return first.unit >= .57 && second.unit >= .57 && first.floor >= .42 && second.floor >= .42 &&
    String(first.meters).length === String(second.meters).length;
}

export function readChineseCaption(image, cx, cy, scale) {
  const pair = captionEvidence(image, cx, cy, scale);
  if (!pair) return;
  const { first, second } = pair;
  if (first.floor < 0.46 || first.unit < 0.5 || first.margin < 0.025 || first.lead < 0.004) return;
  if (second?.meters !== first.meters || second.unit < 0.5 || second.floor < 0.52 || second.margin < 0.01)
    return;
  // A partially covered 3 can leave a single vertical stroke. Do not
  // declare arrival on weak evidence from either the digit or the unit.
  if (first.meters <= 1 && Math.min(first.floor,second.floor,first.unit,second.unit)<.57) return;
  return {
    meters: first.meters,
    score: Math.round(1000 * Math.min(first.unit, first.floor, second.unit, second.floor)) / 1000,
  };
}
