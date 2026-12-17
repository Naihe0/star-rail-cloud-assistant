// Reuse the current quest's own HUD star as the appearance reference. No
// account image, coordinates of a particular mission or route are stored.
import { companionStar } from '../../automation/ui-signals.mjs';
import { readChineseCaption, hasChineseDistanceLabel } from '../../automation/marker-distance-cn.mjs';

const width = 1280;
const half = 10;
const area = (2 * half + 1) ** 2;
function mask(image) {
  const { data } = image;
  const out = new Uint8Array(width * 720);
  for (let i = 0; i < out.length; i++) {
    const k = i * 4,
      r = data[k],
      g = data[k + 1],
      b = data[k + 2];
    if (r < 84 || b < 122 || b - r < 8 || r - g < 6 || b - g < 27) continue;
    out[i] = Math.min(50, r - g, b - r);
  }
  return out;
}

export function starCandidates(image) {
  if (!companionStar(image)) return [];
  const pixels = mask(image);
  const centre = 197 * width + 38;
  const kernel = [],
    offsets = [];
  for (let j = -half; j <= half; j++)
    for (let i = -half; i <= half; i++) {
      offsets.push(j * width + i);
      kernel.push(pixels[centre + j * width + i]);
    }
  const mean = kernel.reduce((a, b) => a + b, 0) / area;
  const norm = Math.sqrt(kernel.reduce((a, b) => a + (b - mean) ** 2, 0));
  if (norm < 125) return [];
  const weights = Float32Array.from(kernel, (v) => (v - mean) / norm);
  const points = [];
  let scans = 0;
  for (let y = 85; y < 630; y++)
    for (let x = 183; x < 1100; x++) {
      if (x < 264 && y < 275) continue;
      const c = y * width + x;
      if (
        pixels[c - 6 * width] + pixels[c - 6 * width + 1] + pixels[c - 5 * width - 1] < 20 ||
        pixels[c - 6 - 2 * width] + pixels[c - 7 - 2 * width] + pixels[c - 5 - 3 * width] < 14 ||
        pixels[c + 6 - 2 * width] + pixels[c + 7 - 2 * width] + pixels[c + 5 - 3 * width] < 14
      )
        continue;
      if (++scans > 30000) return [];
      let sum = 0,
        squares = 0,
        dot = 0;
      for (let n = 0; n < area; n++) {
        const v = pixels[c + offsets[n]];
        sum += v;
        squares += v * v;
        dot += v * weights[n];
      }
      const spread = Math.sqrt(Math.max(0, squares - (sum * sum) / area));
      if (spread < 125) continue;
      const score = dot / spread;
      if (score > 0.26) points.push({ x, y, score });
    }
  const candidates = [];
  for (const p of points.sort((a, b) => b.score - a.score)) {
    if (!candidates.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 20)) candidates.push(p);
    if (candidates.length > 6) break;
  }
  return candidates;
}

export function findCompanionMarker(image) {
  const hits = [];
  const candidates = starCandidates(image);
  for (const { x, y, score } of candidates) {
    if (score < 0.45) break;
    const text = readChineseCaption(image, x, y, 1280 / 880);
    if (text || (score >= 0.55 && hasChineseDistanceLabel(image, x, y, 1280 / 880)))
      hits.push({ x: x / 1280, y: y / 720, correlation: score, ...text });
  }
  if (hits.length > 1) return { ambiguous: true };
  if (hits.length === 1) return hits[0];
}

// Off-screen companion objectives show a small outward-pointing gold
// indicator instead of a numeric label. Only a reviewed, locally tracked
// star may use it, and only to rotate until a world target is reacquired.
export function companionBearing(image, lock) {
  if (!lock || ![lock.x, lock.y, lock.dx, lock.dy].every(Number.isFinite)) return;
  const hits = [];
  for (const p of starCandidates(image)) {
    if (p.score < .48) break;
    const x = p.x / width, y = p.y / 720;
    if (Math.abs(x - lock.x) >= lock.dx || Math.abs(y - lock.y) >= lock.dy ||
        Math.abs(x - .5) < .18) continue;
    const sign = Math.sign(x - .5);
    let gold = 0, bright = 0, line = 0;
    for (let j = -18; j <= 18; j++) for (let i = -9; i <= 22; i++) {
      const k = 4 * ((p.y+j) * width + p.x + sign*i);
      const r=image.data[k], g=image.data[k+1], b=image.data[k+2];
      if (i>=10 && i*i+j*j<=540 && r>180 && r-b>52 && g>b+18 && g>138) gold++;
      if (Math.abs(i)<8 && Math.abs(j)<5 && Math.min(r,g,b)>173) bright++;
      if (i>=5 && i<=8 && Math.abs(j)<=7 && r>110 && b-g>32 && r-g>12) line++;
    }
    if (gold>=4 && gold<=65 && bright>=3 && line>=7)
      hits.push({x,y,correlation:p.score});
  }
  if (hits.length === 1) return hits[0];
}
