// Repeated tread edges in a perspective view. This measurement can add a
// route option to a verified navigation request. It never authorizes input.
const width = 1280;
const clamp = (n) => Math.min(64, Math.max(-64, n));

function runs(lines) {
  let best;
  for (let j = 0; j < lines.length; j++)
    for (let k = j + 1; k < lines.length; k++) {
      const gap = lines[k].y - lines[j].y;
      if (gap > 42) break;
      if (gap < 7) continue;
      let count = 2,
        last = lines[k].y,
        total = lines[k].score + lines[j].score,
        step = gap;
      for (let h = k + 1; h < lines.length; h++) {
        const d = lines[h].y - last;
        if (d > step * 1.37 + 2) break;
        if (d < Math.max(7, step * 0.84 - 1)) continue;
        count++;
        last = lines[h].y;
        step = 0.45 * step + 0.55 * d;
        total += lines[h].score;
      }
      if (
        count >= 4 &&
        last - lines[j].y >= 35 &&
        last >= 245 &&
        (!best || count > best.count || (count === best.count && total > best.total))
      )
        best = { count, total, top: lines[j].y, bottom: last };
    }
  return best;
}

// Look for repeated edges at one slope and gradually increasing spacing.
// Test both sides of the character; shadows, handrails, seams and the
// avatar itself frequently look like one or two strong horizontal edges.
export function stepEvidence(image) {
  if (image?.width !== width || image.height !== 720 || image.data?.length !== width * 720 * 4) return;
  const a = image.data;
  const grid = new Int16Array(320 * 632);
  for (let y = 96; y < 630; y++)
    for (let x = 64; x <= 256; x++) {
      const k = (y * width + 4 * x) * 4,
        up = k - width * 4,
        down = k + width * 4;
      grid[y * 320 + x] = clamp(
        (a[down] + 2 * a[down + 1] + a[down + 2] - a[up] - 2 * a[up + 1] - a[up + 2]) >> 2
      );
    }
  const spans = [];
  for (let x = 80; x <= 240; x += 8) {
    let best;
    for (let slope = -0.1; slope < 0.11; slope += 0.025) {
      const offsets = Array.from({ length: 29 }, (_, k) => k - 14 + Math.round((k - 14) * 4 * slope) * 320);
      const peaks = [[], []];
      for (let y = 112; y < 610; y++) {
        const p = y * 320 + x;
        let total = 0,
          pos = 0,
          neg = 0;
        for (let k = 0; k < 29; k++) {
          const n = grid[p + offsets[k]];
          total += n;
          if (n >= 9) pos++;
          else if (n <= -9) neg++;
        }
        if (Math.max(pos, neg) < 17 || Math.abs(total) < 29 * 9) continue;
        const group = peaks[total > 0 ? 0 : 1],
          prev = group.at(-1);
        const score = Math.abs(total) / 29;
        if (prev && y - prev.y < 5) {
          if (score > prev.score) Object.assign(prev, { score, y });
        } else group.push({ score, y });
      }
      for (const group of peaks) {
        const run = runs(group);
        if (run && (!best || run.count > best.count || (run.count === best.count && run.total > best.total)))
          best = { ...run, x: x * 4, slope: Math.round(slope * 1000) / 1000 };
      }
    }
    if (best) spans.push(best);
  }
  const seed = spans.sort((a, b) => b.count - a.count || b.total - a.total)[0];
  if (!seed) return;
  const group = spans.filter(
    (s) =>
      Math.abs(s.slope - seed.slope) < 0.076 &&
      Math.min(s.bottom, seed.bottom) - Math.max(s.top, seed.top) >
        0.4 * Math.min(s.bottom - s.top, seed.bottom - seed.top) &&
      Math.abs(s.x - seed.x) < 320
  );
  const left = Math.min(...group.map((s) => s.x)),
    right = Math.max(...group.map((s) => s.x));
  return {
    x: (left + right) / 2,
    count: seed.count,
    top: seed.top,
    bottom: seed.bottom,
    slope: seed.slope,
    contrast: Math.round(seed.total / seed.count),
    left,
    right,
    support: group.length,
  };
}

// Return a spatial observation, not a direction or a decision. Ignore
// isolated seams and distant flights unrelated to a nearby objective.
export function passageHint(image, view) {
  if (
    view.prompt ||
    view.ambiguous ||
    !view.verified ||
    !(view.x > 0.07 && view.x < 0.93 && view.y > 0.08 && view.y < 0.27) ||
    (Number.isInteger(view.meters) && view.meters < 10)
  )
    return;
  const run = stepEvidence(image);
  if (
    !run ||
    run.count < 6 ||
    run.support < 4 ||
    run.right - run.left < 96 ||
    run.top >= 330 ||
    run.bottom < 255 ||
    Math.abs(run.x / 1280 - view.x) > 0.46
  )
    return;
  return [Math.round(run.left / 12.8), Math.round(run.right / 12.8)];
}
