// A short-lived, scene-local template. It never persists game artwork and
// never chooses among competing targets. Native viewport is 1280 by 720.
const W = 1280,
  H = 720,
  half = 11;
const valid = (img) => img?.width === W && img.height === H && img.data?.length === W * H * 4;
function cyan(image, index) {
  const k = 4 * index,
    a = image.data;
  return Math.min(50, Math.max(0, Math.min(a[k + 1], a[k + 2]) - a[k]));
}
function purple(image, index) {
  const k = 4 * index, a = image.data;
  return Math.min(50, Math.max(0, Math.min(a[k] - a[k+1], a[k+2] - a[k] - 7)));
}
function smooth(image, left, top, right, bottom, colour) {
  const out = new Uint8Array((bottom - top) * W);
  const line = new Uint8Array((bottom - top + 2) * W);
  for (let y = top - 1; y <= bottom; y++) {
    let a = colour(image, y * W + left - 1),
      b = colour(image, y * W + left);
    for (let x = left; x < right; x++) {
      const c = colour(image, y * W + x + 1);
      line[(y - top + 1) * W + x] = a + 2 * b + c;
      a = b;
      b = c;
    }
  }
  for (let y = 0; y < bottom - top; y++)
    for (let i = y * W + left; i < y * W + right; i++) {
      out[i] = (8 + line[i] + 2 * line[i + W] + line[i + 2 * W]) >> 4;
    }
  return out;
}

// Only seed this from one reviewed world marker. When moving, require a
// unique match in the whole playable centre, not just the last known point.
export function createLandmarkTracker(image, marker, { selected = false, tone = 'blue' } = {}) {
  if (
    !valid(image) ||
    !Number.isFinite(marker?.x) ||
    !Number.isFinite(marker?.y) ||
    marker.x < 0.18 ||
    marker.x > 0.82 ||
    marker.y < 0.14 ||
    marker.y > 0.73
  )
    return;
  const cx = Math.round(marker.x * W),
    cy = Math.round(marker.y * H);
  const colour = tone === 'purple' ? purple : cyan;
  const ref = smooth(image, cx - half, cy - half, cx + half + 1, cy + half + 1, colour);
  const patch = [];
  let sum = 0;
  for (let j = 0; j <= 2 * half; j++)
    for (let i = cx - half; i <= cx + half; i++) {
      const v = ref[j * W + i];
      patch.push(v);
      sum += v;
    }
  const mean = sum / patch.length;
  const norm = Math.sqrt(patch.reduce((s, v) => s + (v - mean) ** 2, 0));
  const minNorm = tone === 'purple' ? 170 : 230;
  const minCore = tone === 'purple' ? 7 : 23;
  if (norm < minNorm || ref[half * W + cx] < minCore) return;
  const kernel = Float64Array.from(patch, (n) => (n - mean) / norm);
  const budget = selected ? 75_000 : 30_000;
  return (frame) => {
    if (!valid(frame)) return;
    const val = smooth(frame, 218, 85, 1064, 540, colour);
    let best,
      comparisons = 0;
    const candidates = [];
    for (let j = 16; j <= 440; j++)
      for (let i = 231; i < 1050; i++) {
        const k = j * W + i;
        if (val[k] < minCore || val[k - 1] < (tone === 'purple' ? 7 : 15)) continue;
        // Stop on highly saturated screens without a distinct foreground target.
        if (++comparisons > budget) return;
        let c = 0,
          total = 0,
          squares = 0,
          dot = 0;
        for (let y = j - half; y <= j + half; y++)
          for (let p = i - half + y * W, r = p + 2 * half + 1; p < r; p++) {
            const z = val[p];
            total += z;
            squares += z * z;
            dot += z * kernel[c++];
          }
        const magnitude = Math.sqrt(Math.max(0, squares - (total * total) / kernel.length));
        if (magnitude < minNorm) continue;
        const correlation = dot / magnitude;
        if (correlation < 0.75) continue;
        const found = { x: i / W, y: (j + 85) / H, correlation };
        if (!best || correlation > best.correlation) best = found;
        candidates.push(found);
      }
    if (
      !best ||
      best.correlation < 0.84 ||
      candidates.some(
        (m) =>
          m.correlation > best.correlation - 0.08 && Math.hypot((m.x - best.x) * W, (m.y - best.y) * H) > 26
      )
    )
      return;
    return best;
  };
}
