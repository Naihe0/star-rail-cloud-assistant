import { activityTemplates } from './activity-templates.mjs';

const shapes = Object.fromEntries(Object.entries(activityTemplates).map(([name, rows]) => {
  const pixels = Array.from(rows.join(''), hex => parseInt(hex, 16) * 17);
  const mean = pixels.reduce((sum, v) => sum + v, 0) / pixels.length;
  const ink = pixels.map(v => v - mean);
  const norm = Math.sqrt(ink.reduce((sum, v) => sum + v * v, 0));
  return [name, { width: rows[0].length, height: rows.length, ink, norm }];
}));
const digits = Object.keys(shapes).filter(key => key.startsWith('digit'));
const amounts = Object.keys(shapes).filter(key => key.startsWith('amount'));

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

function readShape(view, names, x, y, minimum, margin) {
  const ranked = names.map(name => ({ name, score: match(view, name, x, y, 1) }))
    .sort((a, b) => b.score - a.score);
  const other = ranked.find(candidate => candidate.name.replace('_alt', '') !== ranked[0].name.replace('_alt', ''));
  if (ranked[0].score < minimum || ranked[0].score - other.score < margin) return null;
  return ranked[0].name;
}

// Cross-check the displayed fraction against the independent amber fill.
// Unseen glyphs or a changed denominator must never imply zero progress.
function periodProgress(view) {
  if (match(view, 'denominator', 561, 139, 1) < 0.72) return null;
  let current = 0;
  for (const x of [494, 511, 528, 545]) {
    const glyph = readShape(view, digits, x, 132, 0.75, 0.045);
    if (!glyph) return null;
    current = 10 * current + Number(glyph.slice(5));
  }
  const total = 6380;
  const { data } = view;
  let amber = 0;
  for (let x = 308; x < 614; x++) {
    const at = pixel(view, x, 164);
    if (data[at] - data[at + 2] > 55) amber++;
  }
  return current <= total && Math.abs(amber / 306 - current / total) < 0.013 ? { current, total } : null;
}

function rowPositions(view) {
  const peaks = [];
  for (let y = 224; y <= 551; y++) {
    for (let x = 846; x <= 852; x++) {
      const value = Math.max(score(view, 'progress', x, y - 5), score(view, 'longProgress', x, y - 6));
      if (value < 0.68) continue;
      const last = peaks.at(-1);
      if (!last || y - last.y > 26) peaks.push({ y, value });
      else if (value > last.value) Object.assign(last, { y, value });
    }
  }
  return peaks.map(peak => peak.y);
}

// A partially completed value can end in "0/225" too. Reject an extra
// leading digit or any amber fill before trusting a zero-progress shape.
function unfilled(view, y) {
  const amber = (x, row) => {
    const at = pixel(view, x, row);
    return view.data[at] - view.data[at + 2] > 35;
  };
  for (let x = 915; x < 935; x++) {
    for (let row = y - 7; row < y + 10; row++) {
      if (amber(x, row)) return false;
    }
  }
  for (let x = 853; x < 971; x++) {
    if (amber(x, y + 15)) return false;
  }
  return true;
}

function readRow(view, y, ended) {
  const jade = match(view, 'badge', 792, y - 21, 3, 3);
  const checked = match(view, 'checked', 792, y - 22, 3, 3);
  if (Math.max(jade, checked) < 0.64) return null;
  const main = match(view, 'main', 354, y + 4, 2, 3) >= 0.7;
  const locked = match(view, 'countdown', 353, y + 6, 2, 3) >= 0.67;
  const completed = checked > 0.72 && checked > jade + 0.05;
  const names = [['points', 'Accumulated Point Rewards'], ['memory', 'Memory of Chaos'],
    ['trial', 'Aptitude Showcase'], ['now', 'Now, Lay Laughter to All Stars'],
    ['fluffy', 'The Fluffy Movie'], ['gala', 'Interastral Peace Gala'],
    ['shadow', 'Apocalyptic Shadow'], ['fiction', 'Pure Fiction']];
  const name = names.find(([key]) => match(view, key, 353, y - (completed || ended ? 10 : 18), 2, 3) > 0.71)?.[1] ?? null;
  const options = amounts.filter(key => key.startsWith('amount0_') !== completed);
  const field = completed || unfilled(view, y)
    ? readShape(view, options, completed ? 906 : 930, y - 8, 0.74, 0.035) : null;
  const [current, total] = field ? field.slice(6).split('_').map(Number) : [null, null];
  let status = 'unknown';
  if (main || name === 'Now, Lay Laughter to All Stars') status = 'mainStory';
  else if (ended) status = 'ended';
  else if (locked) status = 'comingSoon';
  else if (completed && field) status = 'completed';
  else if (name === 'Accumulated Point Rewards' && field && current < total &&
           match(view, 'arrow', 1018, y - 12, 2, 3) > 0.74 &&
           match(view, 'clock', 353, y + 3, 1, 3) > 0.67) status = 'candidate';
  return {
    name, status, current, total, remaining: field ? total - current : null,
    region: [Math.round(view.left + 218 * view.scale), Math.round(view.top + (y - 32) * view.scale),
      Math.round(850 * view.scale), Math.round(64 * view.scale)],
  };
}

// Read only complete visible rows. A candidate is an invitation to check
// the live event, never a claimable reward or an instruction to navigate.
export function inspectActivityFrame(image) {
  if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
      image.width < 768 || image.height < 432 || image.data?.length !== image.width * image.height * 4) {
    return null;
  }
  const scale = Math.min(image.width / 1120, image.height / 630);
  const view = { data: image.data, width: image.width, scale,
    left: (image.width - 1120 * scale) / 2, top: (image.height - 630 * scale) / 2 };
  const at = pixel(view, 92, 118);
  if (image.data[at] < 165 || match(view, 'jade', 307, 141) < 0.69 ||
      match(view, 'heading', 221, 84) < 0.69 || match(view, 'tab', 66, 88, 2, 9) < 0.7) return null;
  const jade = periodProgress(view);
  const positions = rowPositions(view);
  let ended = false;
  const rows = positions.map(y => {
    if (match(view, 'ended', 220, y - 58, 1, 3) >= 0.8) ended = true;
    return readRow(view, y, ended);
  }).filter(Boolean);
  const candidates = rows.filter(row => row.status === 'candidate');
  const hasUnknown = !jade || !rows.length || rows.length !== positions.length ||
    rows.some(row => row.status === 'unknown' || row.total === null);
  return { kind: 'activityGuide', tab: 'journeyHighlights', jade, rows, candidates, hasUnknown };
}
