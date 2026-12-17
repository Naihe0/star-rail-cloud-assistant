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
