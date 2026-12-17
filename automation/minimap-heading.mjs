// Screen coordinates, clockwise from the right. The cyan fan is the camera,
// while the triangular cursor follows the last key and can point elsewhere.
const rad = Math.PI / 180;
export const angularError = (to, from) => ((to - from + 540) % 360) - 180;
const zone = [];
for (let y = -55; y <= 55; y++)
  for (let x = -55; x <= 55; x++) {
    const r = Math.hypot(x, y);
    if (r > 55) continue;
    zone.push({ x, y, r, bin: Math.round(Math.atan2(y, x) / rad / 3 + 120) % 120 });
  }

export function readMinimap(image, pin) {
  const { width, height, data } = image ?? {};
  if (![width, height].every((n) => Number.isInteger(n) && n > 0) || data?.length !== 4 * width * height)
    return;
  const s = Math.min(width / 1280, height / 720);
  if (s < 0.7 || s > 3.5) return;
  const cx = (width - 1280 * s) / 2 + 92.5 * s,
    cy = (height - 720 * s) / 2 + 101 * s;
  const sum = new Float64Array(120),
    count = new Float64Array(120),
    neutral = new Float64Array(120);
  let cursor = 0,
    n = 0,
    mx = 0,
    my = 0,
    sq = 0;
  for (const p of zone) {
    const k = (Math.round(cy + p.y * s) * width + Math.round(cx + p.x * s)) * 4;
    const r = data[k],
      g = data[k + 1],
      b = data[k + 2];
    if (p.r < 8 && g - r > 33 && b - r > 44 && b - g > 8) cursor++;
    if (g - r > 35 && g - b > 15 && g > 120) {
      n++;
      mx += p.x;
      my += p.y;
      sq += p.r * p.r;
    }
    if (p.r < 10 || p.r > 50 || Math.max(g, b) > 189 || b - r > 59) continue;
    if (pin && (p.x - pin.x) ** 2 + (p.y - pin.y) ** 2 <= 12 ** 2) continue;
    sum[p.bin] += Math.min(27, Math.max(0, Math.min(g, b) - r - 4));
    // Blue sky behind the translucent map can overwhelm the fan. Its
    // green and blue channels diverge more than the camera overlay's.
    neutral[p.bin] += Math.min(27, Math.max(0, Math.min(g, b) - r - 0.9 * Math.abs(g - b) - 2));
    count[p.bin]++;
  }
  if (cursor < 48) return;
  function estimate(votesByDirection) {
    const quality = [];
    for (let j = 0; j < 120; j++) {
      let votes = 0,
        np = 0;
      for (let k = -10; k <= 10; k++) {
        const i = (j + k + 120) % 120;
        votes += votesByDirection[i];
        np += count[i];
      }
      quality.push(np < 640 ? 0 : votes / np);
    }
    const best = Math.max(...quality);
    const heading = quality.indexOf(best) * 3;
    const other = Math.max(...quality.filter((_, i) => Math.abs(angularError(i * 3, heading)) >= 62));
    return {
      heading: best >= 5 && best - other > 2.4 ? heading : undefined,
      best,
      guess: heading,
      contrast: +(best - other).toFixed(2),
    };
  }
  const main = estimate(sum);
  const secondary = main.heading === undefined ? estimate(neutral) : main;
  const result = { heading: secondary.heading, contrast: secondary.contrast };
  // A dim camera fan may be usable for a short orientation check only.
  // Demand agreement of two colour filters. This never authorizes walking.
  if (
    pin?.bearingOnly &&
    result.heading === undefined &&
    main.best > 4.5 &&
    secondary.best > 3.5 &&
    secondary.contrast > 2.4 &&
    Math.abs(angularError(main.guess, secondary.guess)) <= 6
  ) {
    result.heading = secondary.guess;
  }
  if (n >= 65 && n <= 480) {
    const x = mx / n,
      y = my / n,
      radius = Math.hypot(x, y),
      spread = sq / n - radius * radius;
    if (spread > 12 && spread < 96 && radius < 49)
      result.green = { x, y, radius, bearing: (Math.atan2(y, x) / rad + 360) % 360 };
  }
  return result;
}

// A cropped pin moves in fractional pixels as the camera settles.
// Refine only an independently located, unique colour match next to the
// previous observation. A small green-channel core survives cyan halos.
function pinCore(image, x, y) {
  const size = 23,
    radius = 11,
    out = new Float32Array(size * size);
  for (let j = -radius; j <= radius; j++)
    for (let i = -radius; i <= radius; i++) {
      let sum = 0;
      const k = ((y + j) * 1280 + x + i) * 4 + 1;
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          sum += image.data[k + 4 * a + 5120 * b] * (a ? 1 : 2) * (b ? 1 : 2);
        }
      out[(j + radius) * size + i + radius] = sum / 16;
    }
  return out;
}

function pinSimilarity(pattern, frame) {
  let best = 0;
  for (let j = -1; j <= 1; j += 0.5)
    for (let i = -1; i <= 1; i += 0.5) {
      const q = i - Math.floor(i),
        z = j - Math.floor(j);
      const shift = Math.floor(i) + Math.floor(j) * 23;
      let n = 0,
        a = 0,
        b = 0,
        aa = 0,
        bb = 0,
        ab = 0;
      for (let y = -8; y <= 8; y++)
        for (let x = -8; x <= 8; x++) {
          if (Math.abs(x) + Math.abs(y) > 9) continue;
          const k = (y + 11) * 23 + x + 11,
            l = k + shift;
          const u = pattern[k];
          const v =
            (1 - z) * (frame[l] * (1 - q) + frame[l + 1] * q) +
            z * (frame[l + 23] * (1 - q) + frame[l + 24] * q);
          n++;
          a += u;
          b += v;
          aa += u * u;
          bb += v * v;
          ab += u * v;
        }
      const va = aa - (a * a) / n,
        vb = bb - (b * b) / n;
      if (Math.min(va, vb) > n * 15 * 15) best = Math.max(best, (ab - (a * b) / n) / Math.sqrt(va * vb));
    }
  return best;
}

// The tracked icon can be projected onto the minimap rim. Only use an
// independently confirmed *interior* landmark as a metric reference.
export function trackMapPin(reference, centre, { bearingOnly = false, purple = false } = {}) {
  const maxRadius = bearingOnly === true ? 57 : 49;
  const valid = (a) => a?.width === 1280 && a.height === 720 && a.data?.length === 1280 * 720 * 4;
  if (
    !valid(reference) ||
    !Array.isArray(centre) ||
    centre.length !== 2 ||
    !Array.from(centre).every(Number.isInteger) ||
    Math.hypot(centre[0] - 92.5, centre[1] - 101) > maxRadius
  )
    return;
  const positions = [];
  for (let y = -10; y <= 10; y++) for (let x = -10; x <= 10; x++) positions.push(y * 154 + x);
  function map(a) {
    const pixels = new Float32Array(154 * 131);
    for (let y = 37; y <= 165; y++)
      for (let x = 28; x <= 156; x++) {
        const k = (y * 1280 + x) * 4,
          r = a.data[k],
          g = a.data[k + 1],
          b = a.data[k + 2];
        const saturation = purple ? Math.min((r-g)*1.2, (b-r)*1.7) : (g-r)*0.6 + (b-r)*0.4;
        pixels[(y - 36) * 154 + x - 26] = Math.min(95, Math.max(0, saturation - 5));
      }
    return pixels;
  }
  const coord = (x, y) => (y - 36) * 154 + x - 26;
  const initial = map(reference);
  const core = pinCore(reference, ...centre);
  const pattern = positions.map((i) => initial[coord(...centre) + i]);
  const mean = pattern.reduce((a, b) => a + b, 0) / pattern.length;
  const norm = Math.hypot(...pattern.map((z) => z - mean));
  const minNorm = purple ? 225 : 285;
  if (norm < minNorm || pattern.filter((x) => x > 40).length < (purple ? 45 : 70)) return;
  const mask = pattern.map((x) => (x - mean) / norm);
  return (image, prior) => {
    if (!valid(image) || (prior && ![prior.x, prior.y].every(Number.isFinite))) return;
    const values = map(image);
    let best;
    const matches = [];
    for (let dy = -maxRadius; dy <= maxRadius; dy++)
      for (let dx = -maxRadius; dx <= maxRadius; dx++) {
        // A fresh, explicitly selected icon cannot move across half the map
        // during one step. Identical icons outside its reachable area are not it.
        if (prior && (dx - prior.x) ** 2 + (dy - prior.y) ** 2 > 7 ** 2) continue;
        const k = coord(dx + 93, dy + 101);
        const r = Math.hypot(dx, dy);
        if (r < 11 || r > maxRadius || values[k] < 20) continue;
        let dot = 0,
          sum = 0,
          squares = 0;
        for (let i = 0; i < positions.length; i++) {
          const v = values[k + positions[i]];
          dot += mask[i] * v;
          sum += v;
          squares += v * v;
        }
        const mag = Math.sqrt(squares - (sum * sum) / positions.length);
        if (!(mag > (purple ? 210 : 260))) continue;
        const score = dot / mag;
        if (score < (prior ? 0.57 : 0.65)) continue;
        const pin = { x: dx, y: dy, score: Math.min(1, score), bearingOnly };
        matches.push(pin);
        if (!best || score > best.score) best = pin;
      }
    if (
      !best ||
      matches.some((m) => Math.hypot(m.x - best.x, m.y - best.y) > 12 && m.score > best.score - 0.11)
    )
      return;
    if (!purple && prior && best.score < 0.84 && Math.hypot(prior.x - best.x, prior.y - best.y) <= 4) {
      const refined = pinSimilarity(core, pinCore(image, best.x + 93, best.y + 101));
      if (refined >= 0.86) return { ...best, colourScore: best.score, score: Math.min(1, refined) };
    }
    return best.score >= 0.76 ? best : undefined;
  };
}
