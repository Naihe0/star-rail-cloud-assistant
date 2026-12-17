// Goal evidence is deliberately independent of the model. A panorama, a
// sidestep and a new best distance are three different observations.
import { angularError } from '../../automation/minimap-heading.mjs';
import { curvePossible, continuousMode, extended, fitDrive, timeLimit } from './continuous.mjs';
import { motionEvidence } from './map-motion.mjs';
const fraction = (n) => Number.isFinite(n) && n > 0 && n < 1;
export const hasTarget = (v) =>
  !v.ambiguous &&
  fraction(v.x) &&
  fraction(v.y) &&
  Number.isFinite(v.score) &&
  v.score <= 1 &&
  (v.score >= 0.55 ||
    (v.tone === 'purple' && v.bearingOnly === true && v.source === 'selected' && v.score >= .48) ||
    (v.tone === 'purple' && v.starCaption === true && Number.isInteger(v.meters) && v.score >= 0.45));
export const meters = (v) =>
  hasTarget(v) && Number.isInteger(v.meters) && v.meters >= 0 && v.meters <= 999 ? v.meters : undefined;
export const position = (v) => ({
  capturedAt: v.capturedAt,
  x: v.x,
  y: v.y,
  meters: meters(v),
  prompt: v.prompt,
});
export const direction = (a) => (a.kind === 'look' ? (a.dx < 0 ? 'left' : 'right') : a.key);
const offset = (v) => Math.abs(v.x - 0.5);
const opposite = { left: 'right', right: 'left', W: 'S', S: 'W', A: 'D', D: 'A' };

export function phaseFor(v, recovering) {
  if (!hasTarget(v)) return 'search';
  if (v.bearingOnly) return 'orient';
  if (recovering) return 'recover';
  if (v.passage) return 'passage';
  return offset(v) > 0.055 || (v.y >= 0.85 && meters(v) === undefined) ? 'orient' : 'follow';
}

export function sameTarget(a, b) {
  if (!!a.bearingOnly !== !!b.bearingOnly) return false;
  if (a.ambiguous || b.ambiguous || a.prompt !== b.prompt || a.bystander !== b.bystander) return false;
  if (a.probePoint || b.probePoint) return !!(a.searchable && b.searchable &&
    a.blueEvidence==='occluded' && b.blueEvidence==='occluded' &&
    Math.abs(a.probePoint?.[0]-b.probePoint?.[0])<.016 && Math.abs(a.probePoint?.[1]-b.probePoint?.[1])<.024);
  if (!hasTarget(a) || !hasTarget(b)) return !hasTarget(a) && !hasTarget(b) && a.searchable && b.searchable;
  return Math.abs(a.x - b.x) < 0.032 && Math.abs(a.y - b.y) < 0.06 && !(Math.abs(meters(a) - meters(b)) > 2);
}

// One memory per reviewed segment. Never transfer progress, a turn or a
// proposed escape to another quest. Feedback includes only acknowledged inputs.
export function createSegmentMemory(start, stallMs, {
  inputMode, stopDistance = 1, renewable = false, terrainAware = false,
} = {}) {
  let progressAt = start,
    best,
    lastDistance,
    lastDistanceStep = 0,
    pendingBest;
  let stationary = 0,
    regressions = 0,
    plateau = 0,
    refused = 0,
    blocked,
    recovery = 0;
  let turns = 0,
    searches = 0,
    steps = 0,
    previous,
    recent = [],
    bestOffset = Infinity;
  let gain = 0.00068,
    rimRotation = 0;
  let reason,
    improving = false,
    advancing = false;
  let translating = false, side, lateral = 0, failedSide, outside = 0;
  const beginRecovery = (why, key) => {
    if (!recovery) {
      blocked = key;
      reason = why;
      recovery = 3;
    }
  };
  const expired = (time) => time - progressAt >= stallMs;
  function plan(v, time) {
    if (!steps && meters(v) !== undefined && best === undefined) {
      best = lastDistance = meters(v);
      lastDistanceStep = 0;
    }
    if (hasTarget(v)) bestOffset = Math.min(bestOffset, offset(v));
    if (
      previous &&
      time - progressAt >= stallMs * (translating && meters(v)===undefined ? 0.8 : 0.55) &&
      !improving &&
      !v.passage &&
      hasTarget(v)
    )
      beginRecovery('no-progress', direction(previous.value));
    let phase = phaseFor(v, recovery > 0);
    if (continuousMode(inputMode) && ['orient','follow'].includes(phase) && curvePossible(v, meters(v)))
      phase = 'curve';
    const context = { phase, tone: v.tone, meters: meters(v) };
    if (continuousMode(inputMode)) context.inputMode = inputMode;
    if (phase === 'passage') context.passage = [...v.passage];
    if ((phase === 'recover' || phase === 'search') && blocked) context.blocked = blocked;
    if (terrainAware && phase==='recover') {
      if (failedSide) context.terrain=failedSide==='A'?'left-blocked':'right-blocked';
      else if (side && lateral>0 && lateral<3 && side!==blocked)
        context.terrain=side==='A'?'left-open':'right-open';
      else if (outside>=2)
        context.terrain=v.y<.22?'elevation':'obstacle';
    }
    const recent = previous && !extended(previous.value) && time - previous.at <= 1250;
    // Retry a rejected two-image comparison on the fresh image alone.
    // No previous rejection becomes an executable fallback.
    const usePrior = phase === 'recover' && previous && !extended(previous.value) && !outside ||
      inputMode === 'native' && recent && phase !== 'search';
    return { context, history: usePrior ? [{jpeg:previous.jpeg, value:previous.value}] : [], reason };
  }
  function reject(action, why) {
    if (terrainAware && ['outside-menu','uncertain-choice'].includes(why)) outside++;
    if (
      ++refused >= 3 &&
      ['opposite-step', 'opposite-turn', 'blocked-direction', 'backtrack-without-obstacle'].includes(why)
    )
      beginRecovery('repeated-veto', direction(action));
    else if (
      refused >= 3 &&
      previous &&
      !['target-changed', 'expired-advice', 'scene-transition'].includes(why)
    )
      beginRecovery('repeated-veto', direction(previous.value));
    if (action?.kind === 'look' && searches > 2) blocked = direction(action);
  }
  function feedback(before, value, after, px, time, scroll) {
    const key = direction(value);
    const n = meters(after);
    const walk = value.kind === 'walk' || value.kind === 'drive';
    const motion=terrainAware && walk && !value.dx ? motionEvidence(scroll,key,before.map?.heading) : undefined;
    translating=motion==='moving' && key==='W' && hasTarget(after) && offset(after)<.06;
    outside=0;
    const moved = Number.isFinite(px) && px >= 1.25 && px <= (walk ? 65 : 95);
    const aligned =
      (!walk || (value.kind === 'drive' && value.dx !== 0)) &&
      hasTarget(before) &&
      hasTarget(after) &&
      offset(before) - offset(after) > 0.012 &&
      (before.x - after.x) * value.dx > 0;
    // A rim-pinned objective may not move for the first part of a turn.
    // Only count independently observed rotation toward that same side,
    // and never credit spinning in circles or alternating directions.
    let rotation = 0;
    if (
      !walk &&
      !recovery &&
      hasTarget(before) &&
      hasTarget(after) &&
      offset(before) > 0.29 &&
      (before.x - 0.5) * value.dx > 0 &&
      (after.x - 0.5) * value.dx > 0 &&
      Number.isFinite(before.map?.heading) &&
      Number.isFinite(after.map?.heading)
    ) {
      const delta = angularError(after.map.heading, before.map.heading) * Math.sign(value.dx);
      if (delta > 1 && delta <= 26 && rimRotation + delta <= 160) {
        rotation = delta;
        rimRotation += delta;
      }
    }
    if (!walk && hasTarget(before) && hasTarget(after)) {
      const delta = (before.x - after.x) / value.dx;
      if (delta > 0.00023 && delta < 0.0016) gain = gain * 0.65 + delta * 0.35;
    }
    refused = 0;
    steps++;
    if (recovery && --recovery === 0) {
      blocked = reason = undefined;
      plateau = stationary = regressions = 0;
      recent = [];
    }
    searches = !hasTarget(before) && !hasTarget(after) ? searches + 1 : 0;
    turns = walk ? 0 : turns + 1;
    const still = motion==='still' || (motion!=='moving' && Number.isFinite(px) && px < 1.25 && !aligned);
    stationary = still ? stationary + 1 : 0;
    const oscillating =
      recent.length === 3 && key === recent[1] && recent[0] === recent[2] && opposite[key] === recent[2];
    recent = [...recent, key].slice(-3);
    if (terrainAware) {
      if (key==='A' || key==='D') {
        lateral=key===side?lateral+1:1;
        side=key;
        // Only report a usable side when the map actually translated
        // along the chosen axis. Do not prescribe a turn for the model.
        failedSide=stationary>=2 || oscillating ? key : undefined;
        if (motion!=='moving') side=undefined;
      } else {
        failedSide=side=undefined;
        lateral=0;
      }
    }
    // Ignore lone OCR jumps. A close read has to be corroborated by the next
    // measured distance, and returning to the old best never buys more time.
    let progress = false;
    if (n !== undefined) {
      if (
        lastDistance === undefined ||
        Math.abs(n - lastDistance) <= Math.min(10, 2 + 2 * (steps - lastDistanceStep))
      ) {
        if (best === undefined) best = n;
        if (walk && lastDistance !== undefined) {
          regressions = n > lastDistance ? regressions + 1 : 0;
          plateau = n >= best ? plateau + 1 : 0;
        }
        if (n < best && pendingBest !== undefined && steps - pendingBest.step <= 4) {
          best = Math.max(n, pendingBest.n);
          progress = true;
        }
        pendingBest = n < best ? { n, step: steps } : undefined;
        lastDistance = n;
        lastDistanceStep = steps;
      } else {
        pendingBest = undefined;
      }
    }
    improving = progress || rotation > 0 || (aligned && offset(after) + 0.015 < bestOffset);
    if (improving) {
      progressAt = time;
      bestOffset = progress ? Infinity : Math.min(bestOffset, offset(after));
      if (progress) {
        failedSide=side=undefined;
        lateral=0;
        rimRotation = 0;
        recovery = stationary = regressions = plateau = 0;
        blocked = reason = undefined;
        recent = [];
      }
    }
    if (stationary >= 2) beginRecovery('no-motion', key);
    else if (oscillating) beginRecovery('oscillation', key);
    else if (regressions >= 2 || plateau >= 5) beginRecovery('distance-plateau', key);
    if (searches === 5) blocked = key;
    advancing = Boolean(walk && value.key === 'W' && moved && !recovery && !regressions &&
      progress && n !== undefined && meters(before) >= n && meters(before) - n <= 4);
    previous = { jpeg: before.jpeg, value, at:time };
    return { moved, aligned, rotation, progress, best, reason, idleMs: time - progressAt,
      ...(motion && {mapMotion:motion}) };
  }
  const durationCap = v => timeLimit(v, meters(v), stopDistance, advancing && renewable && !recovery);
  return {
    durationCap,
    plan,
    reject,
    feedback,
    expired,
    get best() {
      return best;
    },
    get idleDeadline() {
      return progressAt + stallMs;
    },
    get excessiveTurns() {
      return turns >= 32 || searches >= 10;
    },
    // Convert the model's direction to one local pulse using the unrounded
    // marker and measured camera sensitivity. Never change its sign.
    calibrate(action, v, phase) {
      if (action.kind === 'drive') return fitDrive(action, v, durationCap(v), gain, inputMode === 'native');
      if (phase !== 'orient' || action.kind !== 'look') return action;
      const amount = Math.max(18, Math.min(115, Math.round((offset(v) * 0.86) / gain)));
      return { kind: 'look', dx: Math.sign(action.dx) * amount };
    },
  };
}
