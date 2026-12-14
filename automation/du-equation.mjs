import { cardPrint, sameDuCards } from './du-choice.mjs';

// On the English boss reward panel, an expanded path has a turquoise
// badge and numerator. The other paths have grey badges and red numerators.
// Recheck the denominator, description and path strip independently.
function area(c, x, y, w, h) {
  let teal = 0, red = 0, light = 0, dark = 0, edges = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    const k = j * 880 + i;
    const r = c.rgb[3*k], g = c.rgb[3*k+1], b = c.rgb[3*k+2];
    if (g > 70 && g - r > 20 && b - r > 8) teal++;
    if (r > 68 && r - g > 23 && r - b > 16) red++;
    if (c.gray[k] > 145) light++;
    if (c.gray[k] < 65) dark++;
    if (Math.abs(c.gray[k] - c.gray[k + 880]) > 21) edges++;
  }
  return { teal, red, light, dark, edges };
}

function badge(c, x) {
  const icon = area(c, x-7, 258, 15, 15);
  const count = area(c, x+9, 260, 8, 12);
  const required = area(c, x+17, 260, 11, 12);
  if (icon.edges < 45 || icon.dark < 60 || required.edges < 22 || required.light < 9) return null;
  const brightBar = count.light >= 85 && count.teal >= 22 && count.teal > 2.5 * count.red && required.light >= 90;
  if (icon.teal > 48 && count.teal >= 7 && (count.red < 4 || brightBar)) return 1;
  // A blue equation has a one-pixel cyan rail across the badge. Check
  // the interior independently before classifying a grey, unmet path.
  if (icon.teal <= 20 && area(c, x-6, 260, 13, 11).teal < 8 &&
      count.red >= 7 && count.teal < 4 && count.light < 18) return 0;
  return null;
}

export function equationReadiness(c, x) {
  const paths = [badge(c, x-31), badge(c, x+14)];
  if (paths.includes(null)) return null;
  const footer = area(c, x-75, 367, 150, 14);
  const title = area(c, x-75, 227, 150, 16);
  const progress = paths[0] + paths[1];
  if (footer.edges < 300 || footer.dark < 135 || title.edges < 100 || title.light < 80 ||
      (progress === 2 ? footer.teal < 900 : footer.teal > 100)) return null;
  return { progress, paths };
}

// Only the known, free boss panel is eligible. Preserve exact counts if
// available. A coarse score compares fulfilled requirements, never invents
// a deficit or an equation name, and still requires a unique winner.
export function compareEquationReadiness(c, index, centers, ids, namedPaths) {
  if (![4, 9].includes(index) || centers.length !== 3) return null;
  const cardPrints = centers.map(x => cardPrint(c, x, 284));
  if (!sameDuCards(cardPrints, cardPrints)) return null;
  const candidates = [];
  for (const [i, x] of centers.entries()) {
    const read = equationReadiness(c, x);
    if (!read) return null;
    const id = ids[i];
    const name = ['左侧方程', '中间方程', '右侧方程'][i];
    candidates.push({ id, name, requirementsMet: read.paths, affinity: 0, score: 10 * read.progress });
  }
  // Path affinity only breaks a tie for first. A noisy reading on a
  // losing card must not invalidate an otherwise identical selection.
  const max = Math.max(...candidates.map(candidate => candidate.score));
  if (candidates.filter(candidate => candidate.score === max).length > 1) {
    for (const [i, candidate] of candidates.entries()) {
      if (candidate.score !== max) continue;
      candidate.affinity = namedPaths(centers[i]);
      candidate.score += candidate.affinity;
    }
  }
  return { candidates, cardPrints };
}

// Compare path preferences only after all leaders have both requirements
// fulfilled, or the exact same verified deficit. Keep the bonus below one.
export function rankExpandedEquations(candidates, preferredPaths, identify) {
  if (!Array.isArray(preferredPaths) || !preferredPaths.length) return candidates;
  const high = Math.max(...candidates.map(c => c.score));
  const tied = candidates.filter(c => c.score === high);
  if (tied.length < 2) return candidates;
  const expanded = tied.every(c => c.requirementsMet?.length === 2 && c.requirementsMet.every(v => v === 1));
  const exact = tied.every(c => c.progress?.length === 2 &&
    c.progress.every(p => Number.isInteger(p.count) && p.count >= 0 && Number.isInteger(p.required) && p.required > 0) &&
    c.missing === tied[0].missing &&
    c.missing === c.progress.reduce((sum, p) => sum + Math.max(0, p.required - p.count), 0));
  if (!expanded && !exact) return candidates;
  const known = tied.map(c => identify(c.id));
  if (known.some(c => !c?.name || c.paths?.length !== 2) ||
      new Set(known.map(c => c.name)).size !== known.length) return candidates;
  const paths = [...new Set(preferredPaths)];
  const scores = known.map(c => c.paths.reduce((n, path) => {
    const i = paths.indexOf(path);
    return n + (i < 0 ? 0 : paths.length - i);
  }, 0));
  if (new Set(scores).size < 2) return candidates;
  return candidates.map(c => {
    const i = tied.indexOf(c);
    if (i < 0) return c;
    return { ...c, name: known[i].name, paths: known[i].paths, pathRank: scores[i],
      score: high + scores[i] / (2 * paths.length + 1) };
  });
}
