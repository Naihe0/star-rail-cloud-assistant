// Read the small "Progress a / b" field independently of the action button.
// Daily tasks cap the displayed numerator at their target. Matching the two
// sides also works when reaching 500 has disabled every action button.
const targets = new Map([
  ['login', '1'], ['assignment', '1'], ['spendPower', '120'], ['defeatEnemies', '20'],
  ['supportVictory', '1'], ['fuelItem', '1'], ['universeOrCurrency', '1'], ['omniSynthesizer', '1'],
]);

function glyphs(layout, cardLeft, language) {
  const { image, left, top, scale } = layout;
  // The shorter Chinese progress label shifts both numbers left.
  const offset = language === 'zh' ? 40 : 75;
  const x0 = Math.round(left + (cardLeft + offset - 138) * scale);
  const x1 = Math.round(left + (cardLeft + offset + 78 - 138) * scale);
  const y0 = Math.round(top + (244 - 147) * scale), y1 = Math.round(top + (262 - 147) * scale);
  if (x0 < 0 || y0 < 0 || x1 >= image.width || y1 >= image.height) return [];
  const result = [];
  let points = [];
  for (let x = x0; x <= x1; x++) {
    const column = [];
    if (x < x1) {
      for (let y = y0; y < y1; y++) {
        const i = (y * image.width + x) * 4;
        const gray = (77 * image.data[i] + 150 * image.data[i + 1] + 29 * image.data[i + 2]) / 256;
        if (gray < 150) column.push([x, y]);
      }
    }
    if (column.length >= Math.max(1, Math.round(1.7 * scale))) {
      points.push(...column);
      continue;
    }
    if (!points.length) continue;
    const first = points[0][0], width = points.at(-1)[0] - first + 1;
    const ys = points.map(p => p[1]);
    const upper = Math.min(...ys), height = Math.max(...ys) - upper + 1;
    if (upper <= y0 || upper + height >= y1 || width > 9 * scale ||
        height < 6.5 * scale || height > 13 * scale) return [];
    const signature = new Float64Array(8);
    let upperX = 0, lowerX = 0, upperN = 0, lowerN = 0;
    for (const [px, py] of points) {
      const rx = (px - first + 0.5) / width, ry = (py - upper + 0.5) / height;
      signature[Math.floor(ry * 4) * 2 + Math.floor(rx * 2)] += 8 / (width * height);
      if (ry < 0.5) { upperX += px; upperN++; } else { lowerX += px; lowerN++; }
    }
    result.push({ first, end: first + width, aspect: width / height,
      slope: (lowerX / lowerN - upperX / upperN) / height, signature });
    points = [];
  }
  const leadingGap = result.length ? (result[0].first - x0) / scale : 0;
  return leadingGap >= 4 && leadingGap <= 14 ? result : [];
}

export function readCardCompletion(layout, cardLeft, id, language = 'en') {
  const goal = targets.get(id);
  if (!goal) return;
  const chars = glyphs(layout, cardLeft, language);
  const slashIndex = chars.length - goal.length - 1;
  if (slashIndex < 1 || slashIndex > goal.length) return;
  const slash = chars[slashIndex];
  if (slash.slope > -0.095 || slash.aspect > 0.61 ||
      slash.first - chars[slashIndex - 1].end < 1 ||
      chars[slashIndex + 1].first - slash.end < 1) return;
  const denominator = chars.slice(slashIndex + 1);
  const numerator = chars.slice(0, slashIndex);
  for (const number of [numerator, denominator]) {
    if (number.some((g, i) => i > 0 && g.first - number[i - 1].end > 4.5 * layout.scale)) return;
  }
  // A one is narrow, while both digits of "20" have a broad body.
  if (denominator.some((glyph, i) => goal[i] === '1' ? glyph.aspect > 0.50 : glyph.aspect < 0.42)) return;
  if (slashIndex < goal.length) return false;
  if (goal === '1') {
    // These objectives have two possible values. At the smallest stream size
    // a one is only two pixels wide, so its exact ink pattern is unstable.
    if (Math.abs(chars[0].slope) > 0.10 || Math.abs(denominator[0].slope) > 0.10) return;
    if (chars[0].aspect <= 0.39) return true;
    if (chars[0].aspect >= 0.47) return false;
    return;
  }
  const errors = denominator.map((expected, i) => {
    const observed = chars[i];
    const shapeError = observed.signature.reduce((sum, v, j) => sum + Math.abs(v - expected.signature[j]), 0) / 8;
    return shapeError + Math.abs(observed.aspect - expected.aspect);
  });
  if (errors.every(value => value < 0.35)) return true;
  if (errors.some(value => value > 0.48)) return false;
}
