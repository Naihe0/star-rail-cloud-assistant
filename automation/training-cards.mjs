import { cardTemplates } from './training-cards-templates.mjs';
import { zhCardTemplates } from './training-cards-zh.mjs';
import { readCardCompletion } from './card-progress.mjs';

// Geometry is in the same reference space as the verified Daily Training
// panel. The carousel can scroll independently, so find its card edges anew.
const cardWidth = 169;
const cardPitch = 195.3;
function pixel(layout, x, y) {
  const px = Math.round(layout.left + (x - 138) * layout.scale);
  const py = Math.round(layout.top + (y - 147) * layout.scale);
  return (py * layout.image.width + px) * 4;
}

function intensity(layout, x, y) {
  const at = pixel(layout, x, y), data = layout.image.data;
  return (77 * data[at] + 150 * data[at + 1] + 29 * data[at + 2]) / 256;
}

function fullCardEdges(layout) {
  const edges = [];
  let start = null;
  for (let x = 138; x <= 988; x++) {
    const onBar = (intensity(layout, x, 505) < 124) + (intensity(layout, x, 501) < 124) +
      (intensity(layout, x, 456) < 124);
    if (x < 988 && onBar >= 2) {
      if (start === null) start = x;
    } else if (start !== null) {
      const width = x - start;
      if (Math.abs(width - cardWidth) <= 6 && start >= 143 && x <= 971) {
        edges.push(Math.round((start + x - cardWidth) / 2));
      }
      start = null;
    }
  }
  return edges;
}

// Trim and average the text ink into a small grid. Store the true glyph block
// dimensions as well, so short labels cannot match a word occupying two lines.
function textSignature(layout, x, y, width, height, kind) {
  const ink = new Float32Array(width * height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const value = intensity(layout, x + col, y + row);
      const density = kind === 'lightText' ? (value - 110) / 80 : (185 - value) / 135;
      ink[row * width + col] = Math.max(0, Math.min(1, density));
      if (density < 0.40) continue;
      left = Math.min(left, col);
      right = Math.max(right, col);
      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
    }
  }
  if (right - left < 3 || bottom - top < 4) return null;
  const w = right - left + 1, h = bottom - top + 1;
  const cols = kind === 'title' ? 36 : 28, rows = kind === 'title' ? 20 : 12;
  const bins = new Float32Array(cols * rows);
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * w / cols, x1 = (bx + 1) * w / cols;
      const y0 = by * h / rows, y1 = (by + 1) * h / rows;
      let sum = 0;
      for (let iy = Math.floor(y0); iy < Math.ceil(y1); iy++) {
        for (let ix = Math.floor(x0); ix < Math.ceil(x1); ix++) {
          sum += ink[(top + iy) * width + left + ix] *
            (Math.min(x1, ix + 1) - Math.max(x0, ix)) * (Math.min(y1, iy + 1) - Math.max(y0, iy));
        }
      }
      bins[by * cols + bx] = sum * cols * rows / (w * h);
    }
  }
  return { w, h, bins };
}

function matchText(actual, templates, minScore) {
  if (!actual) return;
  let best, bestScore = -1, second = -1;
  for (const ref of templates) {
    if (Math.abs(actual.w - ref.w) > Math.max(4, ref.w * 0.11) ||
        Math.abs(actual.h - ref.h) > Math.max(3, ref.h * 0.12)) continue;
    let cross = 0, signalA = 0, signalB = 0, sumA = 0, sumB = 0;
    const n = actual.bins.length;
    for (let i = 0; i < n; i++) {
      const a = actual.bins[i], b = ref.bins[i];
      cross += a * b;
      signalA += a * a;
      signalB += b * b;
      sumA += a;
      sumB += b;
    }
    const score = (cross - sumA * sumB / n) /
      Math.sqrt((signalA - sumA * sumA / n) * (signalB - sumB * sumB / n));
    if (score > bestScore) { second = bestScore; bestScore = score; best = ref.id; }
    else second = Math.max(second, score);
  }
  return bestScore >= minScore && bestScore - second >= 0.055 ? best : undefined;
}

function titleSignature(layout, left) {
  return textSignature(layout, left + 9, 274, 150, 100, 'title');
}

function buttonStyle(layout, left) {
  const data = layout.image.data;
  let gold = 0, white = 0, dark = 0;
  // Probe the pill fill above and below its printed word and arrow.
  for (const y of [471, 490]) {
    for (let dx = 58; dx <= 114; dx += 4) {
      const at = pixel(layout, left + dx, y);
      const r = data[at], g = data[at + 1], b = data[at + 2];
      if (r > 190 && g > 125 && r - b > 95) gold++;
      if (Math.min(r, g, b) > 173 && Math.max(r, g, b) - Math.min(r, g, b) < 33) white++;
      if (Math.max(r, g, b) < 126) dark++;
    }
  }
  if (gold >= 23) return 'gold';
  if (white >= 23) return 'white';
  if (dark >= 8 && gold <= 4 && white <= 4) return 'bare';
}

function buttonSignature(layout, left, style) {
  return style === 'bare'
    ? textSignature(layout, left + 23, 459, 124, 43, 'lightText')
    : textSignature(layout, left + 60, 472, 66, 18, 'darkText');
}

function arrowSignature(layout, left) {
  return textSignature(layout, left + 38, 471, 23, 20, 'darkText');
}

const templates = Object.fromEntries(Object.entries({ ...cardTemplates, ...zhCardTemplates }).map(([group, entries]) => [group,
  Object.entries(entries).map(([id, { w, h, compact }]) => {
    const packed = Buffer.from(compact, 'base64');
    const bins = new Float32Array(packed.length * 2);
    for (let i = 0; i < packed.length; i++) {
      bins[i * 2] = (packed[i] >> 4) / 15;
      bins[i * 2 + 1] = (packed[i] & 15) / 15;
    }
    return { id, w, h, bins };
  }),
]));

const states = { claim: 'claimable', go: 'incomplete', inProgress: 'incomplete',
  capped: 'capped', received: 'claimed' };

export function recognizeTrainingCards(layout) {
  const cards = [], targets = [];
  let assignmentAt;
  const visibleIds = new Set();
  const edges = fullCardEdges(layout);
  // Check the carousel cadence for missing or concealed full-width cards.
  // Ignore only the clipped cards at the left and right ends.
  const first = edges[0];
  let complete = edges.length >= 3 && first - cardPitch < 143 &&
    edges.at(-1) + cardPitch + cardWidth > 971 &&
    edges.every((x, i) => Math.abs(x - first - i * cardPitch) < 4);

  for (const left of edges) {
    const title = titleSignature(layout, left);
    const en = matchText(title, templates.titles, 0.74);
    const zh = matchText(title, templates.titlesZh, 0.74);
    const id = en && zh ? undefined : en ?? zh;
    if (!id) { complete = false; continue; }
    if (visibleIds.has(id)) return { cards: [], targets: [], complete: false };
    visibleIds.add(id);
    const style = buttonStyle(layout, left);
    const taskComplete = readCardCompletion(layout, left, id, zh ? 'zh' : 'en');
    const word = style && buttonSignature(layout, left, style);
    let label = style && matchText(word, templates[zh ? style + 'Zh' : style], 0.73);
    let arrow;
    if (style === 'gold' || style === 'white') {
      arrow = matchText(arrowSignature(layout, left), templates.arrows, 0.72);
      // A narrow two-character label can lose a column during resampling.
      // Only accept the second descriptor with independent arrow evidence.
      if (zh && !label && arrow === (style === 'gold' ? 'receiveArrow' : 'goArrow')) {
        const variants = templates[style + 'ZhSmall'];
        const same = variants.some(ref => matchText(word, [ref], .79));
        if (same) label = style === 'gold' ? 'claim' : 'go';
      }
      if (style === 'gold' && arrow !== 'receiveArrow') label = undefined;
      // The pointer may cover the short Go word. The incomplete progress
      // and the distinct white navigation arrow independently agree here.
      if (en && style === 'white' && !label && arrow === 'goArrow' && taskComplete === false &&
          word && word.w >= 12 && word.w <= 22 && word.h >= 8 && word.h <= 14) label = 'go';
    }
    const status = states[label];
    if (!status) { complete = false; continue; }
    if ((['claimable', 'claimed'].includes(status) && taskComplete === false) ||
        (status === 'incomplete' && taskComplete === true)) { complete = false; continue; }
    const card = { id, status };
    if (typeof taskComplete === 'boolean') card.taskComplete = taskComplete;
    cards.push(card);
    const at = [
      Math.round(layout.left + (left + cardWidth / 2 - 138) * layout.scale),
      Math.round(layout.top + (481 - 147) * layout.scale),
    ];
    if (status === 'claimable') targets.push({ id, at });
    if (id === 'assignment' && label === 'go' && arrow === 'goArrow' && taskComplete === false) {
      assignmentAt = at;
    }
  }
  const result = { cards, targets, complete };
  if (assignmentAt && complete) result.assignmentAt = assignmentAt;
  return result;
}
