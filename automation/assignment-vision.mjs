import { assignmentPatches } from './assignment-templates.mjs';

const labels = Object.fromEntries(Object.entries(assignmentPatches).map(([key, patch]) => {
  const values = Array.from(patch.rows.join(''), hex => parseInt(hex, 16) * 17);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const centered = values.map(value => value - mean);
  const norm = Math.sqrt(centered.reduce((sum, value) => sum + value * value, 0));
  return [key, { ...patch, centered, norm }];
}));

function pixel(view, x, y) {
  const col = Math.floor(view.left + (x + 0.5) * view.scale);
  const row = Math.floor(view.top + (y + 0.5) * view.scale);
  return 4 * (row * view.width + col);
}

function lightness(view, x, y) {
  const at = pixel(view, x, y);
  return (77 * view.data[at] + 150 * view.data[at + 1] + 29 * view.data[at + 2]) / 256;
}

// Require the actual label and enough foreground contrast to rule out
// an underlying Assignments panel dimmed by a dialog.
function matches(view, label, threshold, peak, contrast) {
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      let sum = 0, square = 0, dot = 0, high = 0, n = 0;
      for (let j = 0; j < label.rows.length; j++) {
        const y = label.y + dy + j * label.step;
        for (let i = 0; i < label.rows[j].length; i++) {
          const value = lightness(view, label.x + dx + i * label.step, y);
          sum += value;
          square += value * value;
          dot += value * label.centered[n++];
          high = Math.max(high, value);
        }
      }
      const variance = square - sum * sum / n;
      if (high >= peak && variance >= n * contrast * contrast &&
          dot >= threshold * Math.sqrt(variance) * label.norm) return true;
    }
  }
  return false;
}

function goldCoverage(view) {
  let gold = 0, total = 0;
  for (let y = 528; y < 555; y += 3) {
    for (let x = 759; x < 986; x += 3) {
      const at = pixel(view, x, y);
      const { data } = view;
      if (data[at] > 220 && data[at + 1] > 150 && data[at + 2] < 155) gold++;
      total++;
    }
  }
  return gold / total;
}

// The hourglass rotates. Its pale strokes stay on a dark background,
// while a populated reward row contains bright, colored item cards.
function hourglassVisible(view) {
  let pale = 0, bright = 0;
  for (let y = 416; y < 496; y += 2) {
    for (let x = 830; x < 918; x += 2) {
      const value = lightness(view, x, y);
      if (value > 100) pale++;
      if (value > 160) bright++;
    }
  }
  if (bright > 15 || pale > 430) return false;
  // Resampling the native client can erase thin strokes. At the upright
  // angle require a direct shape match before accepting fewer pale pixels.
  return pale >= 220 || (pale >= 185 && matches(view, labels.emptyGlass, .83, 126, 22));
}

function viewport(image) {
  if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
      image.width < 768 || image.height < 432 || image.data?.length !== image.width * image.height * 4) {
    return null;
  }
  const scale = Math.min(image.width / 1120, image.height / 630);
  return { width: image.width, data: image.data, scale,
    left: (image.width - 1120 * scale) / 2, top: (image.height - 630 * scale) / 2 };
}

// readyCount counts collectible batches. The 4/4 label counts active slots,
// and the shared Claim Rewards button can be ready before all 30 hours pass.
export function recognizeAssignmentPage(image) {
  const view = viewport(image);
  if (!view) return null;
  const en = matches(view, labels.title, 0.72, 186, 24) &&
    matches(view, labels.activeSlots, 0.73, 191, 17) &&
    matches(view, labels.rewardHeading, 0.71, 195, 18);
  if (!en && !(matches(view, labels.titleZh, 0.78, 186, 24) &&
      matches(view, labels.activeSlotsZh, 0.76, 191, 17) &&
      matches(view, labels.rewardHeadingZh, 0.76, 195, 18))) return null;
  const gold = goldCoverage(view);
  if (gold >= 0.65 && matches(view, en ? labels.claimLabel : labels.claimLabelZh, 0.78, 193, 35)) {
    const claimAt = [Math.round(view.left + 875 * view.scale), Math.round(view.top + 541 * view.scale)];
    return { kind: 'assignments', claimAt, readyCount: 1 };
  }
  if (gold <= 0.03 && hourglassVisible(view) &&
      matches(view, en ? labels.zeroProgress : labels.zeroProgressZh, en ? 0.68 : 0.76, 180, 12) &&
      matches(view, en ? labels.emptyHint : labels.emptyHintZh, en ? 0.65 : 0.73, 98, 8)) {
    return { kind: 'assignments', claimAt: null, readyCount: 0 };
  }
  return null;
}

export function assignmentCloseAt(image) {
  if (recognizeAssignmentPage(image)?.readyCount !== 0) return null;
  const view = viewport(image);
  if (!matches(view, labels.close, 0.73, 190, 28)) return null;
  return [Math.round(view.left + 1089 * view.scale), Math.round(view.top + 38 * view.scale)];
}

// Exclude item counts and stars. The same artwork is about 8% larger
// on the receipt, and the server can reorder the slots when granting items.
function artwork(view, x, y, step) {
  const pixels = [];
  let sum = 0, square = 0;
  for (let j = -6; j <= 6; j++) {
    for (let i = -6; i <= 6; i++) {
      const value = lightness(view, x + step * i, y + step * j);
      pixels.push(value);
      sum += value;
      square += value * value;
    }
  }
  const mean = sum / pixels.length;
  const norm = Math.sqrt(square - sum * mean);
  if (norm < 13 * 14) return null;
  return pixels.map(value => (value - mean) / norm);
}

export function assignmentItems(image) {
  if (recognizeAssignmentPage(image)?.readyCount !== 1) return null;
  const view = viewport(image);
  const items = [766, 838, 911, 983].map(x => artwork(view, x, 460, 3));
  return items.every(Boolean) ? items : null;
}

// Six or eight cards would have the same four middle centers. Check both
// borders of the additional card positions before accepting a four-item row.
function receiptCard(view, x) {
  return [274, 354].every(y => {
    for (let dy = -4; dy <= 4; dy++) {
      let bright = 0;
      for (let dx = -24; dx <= 24; dx += 2) {
        if (lightness(view, x + dx, y + dy) > 148) bright++;
      }
      if (bright >= 19) return true;
    }
    return false;
  });
}

// Page title, close prompt and pending action are checked by the caller.
// An ambiguous or repeated match cannot verify the previous claim.
export function matchesAssignmentReceipt(image, items) {
  const view = viewport(image);
  if (!view || !Array.isArray(items) || items.length !== 4 ||
      !Array.from(items).every(item => Array.isArray(item) && item.length === 169 && item.every(Number.isFinite))) {
    return false;
  }
  if (receiptCard(view, 287) || receiptCard(view, 833)) return false;
  const matched = new Set();
  for (const x of [396, 505, 615, 724]) {
    if (!receiptCard(view, x)) return false;
    const candidates = new Set();
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const icon = artwork(view, x + dx, 307 + dy, 3.24);
        if (!icon) continue;
        for (const [id, sample] of items.entries()) {
          let score = 0;
          for (let i = 0; i < sample.length; i++) score += icon[i] * sample[i];
          if (score > 0.77) candidates.add(id);
        }
      }
    }
    if (candidates.size !== 1) return false;
    matched.add(candidates.values().next().value);
  }
  return matched.size === 4;
}
