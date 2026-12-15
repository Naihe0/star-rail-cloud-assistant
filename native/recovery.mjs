// Conservative budgets for one obstruction. A new camera angle is useful
// only when the same verified landmark is measurably closer or better aligned.
export function latencyBudget({ feedbackMs = [], windowMs, remainingMs, steps = 1, ageMs = 0,
  marginMs = 100, continuous = false, frameGapsMs = [], periodMs } = {}) {
  if (![feedbackMs, frameGapsMs].every(a => Array.isArray(a) && a.length <= 500 &&
      Array.from(a).every(t => Number.isFinite(t) && t > 0 && t < 60_000)) ||
      !Number.isSafeInteger(steps) || steps < 1 || steps > 100 ||
      !Number.isFinite(ageMs) || ageMs < 0 || !Number.isFinite(marginMs) || marginMs < 0 ||
      typeof continuous !== 'boolean') return {ok:false,reason:'invalid-timing'};
  if (windowMs === undefined && remainingMs === undefined && !continuous) return {ok:true, timed:false};
  if (!Number.isFinite(windowMs) || windowMs <= 0 ||
      (remainingMs !== undefined && (!Number.isFinite(remainingMs) || remainingMs <= 0))) {
    return {ok:false, reason:'unknown-deadline'};
  }
  if (feedbackMs.length < 20) return {ok:false, reason:'insufficient-feedback'};
  const sorted = [...feedbackMs].sort((a,b) => a-b);
  const p95 = sorted[Math.ceil(.95*sorted.length)-1];
  const margin = Math.max(50, marginMs, p95 - sorted[Math.ceil(.5*sorted.length)-1]);
  const budget = p95 + margin;
  const details = {p95, margin, timed:true, budget};
  if (continuous && (frameGapsMs.length < 20 || !Number.isFinite(periodMs) ||
      Math.max(...frameGapsMs)+margin >= periodMs || budget >= periodMs)) {
    return {...details, ok:false, reason:'cadence'};
  }
  // P95 already contains the observation time. Charge only an overrun once.
  const cost = Math.max(p95, ageMs) + margin;
  if (cost >= windowMs || (remainingMs !== undefined &&
      cost-ageMs + (steps-1)*budget >= remainingMs)) return {...details, ok:false, reason:'deadline'};
  return {...details, ok:true};
}

export function recoveryBudget() {
  const ledger = new Map();
  let paused = false;
  const spent = s => s.attempts + s.declined >= 3 || s.unchanged >= 2;
  function state(key) {
    if (typeof key !== 'string' || !key.trim()) throw TypeError('missing-scene');
    if (!ledger.has(key)) ledger.set(key, {attempts:0, declined:0, unchanged:0});
    return ledger.get(key);
  }
  return {
    pause() { paused = true; },
    resume() { paused = false; },
    status(key) {
      const current = state(key);
      return { ...current, paused, exhausted: spent(current) };
    },
    charge(key, issued = true) {
      const current = state(key);
      if (paused || spent(current)) throw Error('recovery-paused');
      if (issued) current.attempts++;
      else current.declined++;
      current.unchanged++;
    },
    progress(key) { state(key).unchanged = 0; },
  };
}

export function better(before, after, move) {
  if (!before || !after || before.id !== after.id || before.kind !== after.kind) return false;
  if (after.prompt && !before.prompt) return true;
  if (!after.target || !before.target) return false;
  if (move.kind === 'look') {
    return Math.abs(before.target.x-.5) - Math.abs(after.target.x-.5) >= .016;
  }
  if (move.kind !== 'walk') return false;
  if ([before.distance, after.distance].every(t => Number.isFinite(t) && t >= 0)) {
    return before.distance-after.distance >= 1;
  }
  return before.kind === 'universe' && after.target.size > 1.06*before.target.size;
}
