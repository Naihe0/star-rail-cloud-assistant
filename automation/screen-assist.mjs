import { resizeViewport } from './tab-observer.mjs';

// The classifier only chooses a second look. Re-check this same viewport
// with existing rules. Never manufacture a button, a quote or a reward.
const checks = new Map([
  ['training', { scope: 'daily', widths: [1000, 1080] }],
  ['field', { scope: 'field', widths: [960, 1080] }],
  ['missions', { scope: 'field', widths: [960, 1080] }],
  ['map', { scope: 'field', widths: [960, 1080] }],
]);

export function screenHint(rgba, predict, stats) {
  if (typeof predict !== 'function' || !(rgba?.width >= 768 && rgba.height >= 432) ||
      rgba.width / rgba.height > 3 || rgba.width / rgba.height < 1.25) return null;
  const counts = stats && (stats.assist ??= { calls: 0, suggestions: 0, confirmed: 0, errors: 0 });
  if (counts) counts.calls++;
  try {
    const p = predict(rgba);
    if (!p?.suggestion || p.suggestion !== p.top || !Number.isFinite(p.score) ||
        !Number.isFinite(p.margin) || p.score < .45 || p.margin < .25) return null;
    if (counts) counts.suggestions++;
    return { kind: p.suggestion, score: p.score, margin: p.margin };
  } catch {
    if (counts) counts.errors++;
    return null;
  }
}

// A prediction can buy at most one extra observation per battle call. It
// doesn't reset the miss counter or constitute evidence of auto or victory.
export function allowBattlePoll(frame, predict, stats) {
  if (!stats.autoBattle || stats.assist?.extraPolls || screenHint(frame, predict, stats)?.kind !== 'battle') {
    return false;
  }
  stats.assist.extraPolls = 1;
  return true;
}

export async function assistUnknown(rgba, options, stats, readRules) {
  const { scope = 'all', expect, predictScreen, signal } = options;
  if (!predictScreen || !['all', 'field', 'daily'].includes(scope)) return null;
  const wanted = expect === undefined ? [] : Array.isArray(expect) ? expect : [expect];
  const allowed = kind => (!wanted.length || wanted.includes(kind)) &&
    (scope === 'all' || checks.get(kind)?.scope === scope);
  if (wanted.length && !wanted.some(kind => checks.has(kind) && allowed(kind))) return null;
  const hint = screenHint(rgba, predictScreen, stats);
  const check = checks.get(hint?.kind);
  if (!check || !allowed(hint.kind)) return null;
  for (const width of check.widths) {
    signal?.throwIfAborted();
    if (width >= rgba.width) continue;
    // Recheck the full requested scope, retaining its overlay/interaction
    // precedence. Transformed pixels are never submitted to an input driver.
    const proof = await readRules(resizeViewport(rgba, width), { scope });
    if (proof.kind === 'unknown') continue;
    if (proof.kind !== hint.kind || proof.family || proof.story || proof.reviewRegions) return null;
    const view = { kind: hint.kind, assist: { ...hint, width, readOnly: true } };
    if (proof.kind === 'training') {
      view.activity = proof.activity;
      view.tiers = proof.tiers;
      view.cards = proof.cards.map(({ id, status, taskComplete }) => ({ id, status,
        ...(typeof taskComplete === 'boolean' ? { taskComplete } : {}) }));
      view.cardsComplete = proof.cardsComplete;
    }
    if (stats) stats.assist.confirmed++;
    return view;
  }
  return null;
}
