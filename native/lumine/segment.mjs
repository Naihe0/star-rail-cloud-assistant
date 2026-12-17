// Model-owned navigation of ONE reviewed objective. There is intentionally
// no scripted movement fallback, interaction, arbitrary input or route queue.
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { movement, targetHint } from './client.mjs';
import { continuousMode, driveAction, driveRefusal, extended } from './continuous.mjs';
import { routeTone } from '../route-hud.mjs';
import { mapScroll } from './map-motion.mjs';
import { createSegmentMemory, direction, hasTarget, meters, position, sameTarget } from './segment-state.mjs';

const id = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
const int = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const bound = ['sceneId', 'kind', 'sessionId', 'cycleId', 'tone'];
const fields = new Set([
  ...bound,
  'controller',
  'inputMode',
  'signal',
  'allowMovement',
  'turnVerified',
  'freeRoam',
  'costFree',
  'reversible',
  'limit',
  'timeoutMs',
  'stallMs',
  'stopDistance',
  'selectedMarker',
  'allowDetour',
  'ignoreDistantPrompts',
  'settlePreview',
  'instance',
]);
export const segmentTimeout = 120000;
// Re-evaluated after logging as well. A stalled disk must not start a model
// request with only a few milliseconds left on the idle clock.
export const inferenceReserveMs = 320;

// Inference is read-only. If it outlives this request the caller closes
// the worker and its ticket is never spent, even if a late result arrives.
async function withinBudget(infer, ms, signal) {
  let timer, cancel;
  try {
    const interrupted = new Promise((_, reject) => {
      cancel = () => reject(Error('cancelled'));
      signal?.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(() => reject(Error('inference-timeout')), Math.max(1, ms));
    });
    if (signal?.aborted) throw Error('cancelled');
    return await Promise.race([infer(), interrupted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export function validSegment(q) {
  return (
    q?.controller === 'lumine' &&
    (q.inputMode === undefined || q.inputMode === 'pulse' || continuousMode(q.inputMode)) &&
    Object.keys(q).every((k) => fields.has(k)) &&
    [q.sessionId, q.cycleId, q.sceneId].every(id) &&
    ['adventure', 'activity', 'companion'].includes(q.kind) &&
    routeTone(q.kind, q.tone) &&
    ['allowMovement', 'turnVerified', 'freeRoam', 'costFree', 'reversible'].every((k) => q[k] === true) &&
    ['ignoreDistantPrompts', 'allowDetour', 'settlePreview', 'instance'].every(
      (k) => q[k] === undefined || typeof q[k] === 'boolean'
    ) &&
    (q.selectedMarker === undefined ||
      (Array.isArray(q.selectedMarker) &&
        q.selectedMarker.length === 2 &&
        Array.from(q.selectedMarker).every((x) => Number.isFinite(x) && x > 0.06 && x < 0.94))) &&
    int(q.limit ?? 120, 1, 180) &&
    int(q.timeoutMs ?? segmentTimeout, 1000, 180000) &&
    int(q.stallMs ?? 15000, 3000, 45000) &&
    int(q.stopDistance ?? 1, 1, 5)
  );
}

function field(v, intent) {
  return (
    v &&
    bound.every((k) => v[k] === intent[k]) &&
    v.verified === true &&
    v.covered === false &&
    v.costFree === true &&
    v.freeRoam === true &&
    v.reversible === true &&
    !v.via &&
    typeof v.prompt === 'boolean' &&
    int(v.width, 768, 4096) &&
    int(v.height, 400, 2400) &&
    v.jpeg instanceof Uint8Array &&
    v.jpeg.length > 3 &&
    v.jpeg[0] === 255 &&
    v.jpeg[1] === 216 &&
    v.jpeg.at(-2) === 255 &&
    v.jpeg.at(-1) === 217 &&
    v.jpeg.length <= 8_000_000
  );
}

function refusal(v, action, context, intent, memory) {
  if (!action || !['walk', 'look', 'drive'].includes(action.kind)) return action?.kind ?? 'invalid-proposal';
  const { phase, blocked } = context;
  if (blocked === direction(action)) return 'blocked-direction';
  if (phase === 'search') return v.searchable && action.kind === 'look' ? undefined : 'no-blind-walk';
  if (!hasTarget(v)) return 'lost-marker';
  if (v.bearingOnly && action.kind !== 'look') return 'bearing-only';
  if (action.kind === 'drive') return driveRefusal(action, v, context, meters(v), memory.durationCap(v));
  if (phase === 'passage') {
    if (!v.passage || v.passage.some((x, i) => Math.abs(x - context.passage[i]) > 7))
      return 'passage-changed';
    if (action.kind === 'look') {
      const aim = v.passage[0] + v.passage[1] - 100;
      return Math.abs(aim) > 12 && aim * action.dx < 0 ? 'opposite-turn' : undefined;
    }
    if (action.key !== 'W' || v.passage[0] > 55 || v.passage[1] < 45) return 'passage-not-aligned';
  }
  if (action.kind === 'look') {
    if (phase !== 'recover' && (v.x - 0.5) * action.dx < 0) return 'opposite-turn';
    return;
  }
  if (phase === 'orient' || phase === 'curve' || (v.y >= 0.85 && meters(v) === undefined)) return 'turn-only';
  if (meters(v) <= 4 && action.ms > 132) return 'near-step';
  if (action.key !== 'W' && intent.allowDetour === false) return 'detour-disabled';
  if (action.key === 'S' && phase !== 'recover') return 'backtrack-without-obstacle';
  if (
    phase !== 'recover' &&
    action.key !== 'W' &&
    Math.abs(v.x - 0.5) > 0.025 &&
    (v.x < 0.5 ? action.key === 'D' : action.key === 'A')
  )
    return 'opposite-step';
}

// Instant proposes the direction and duration. The local guard can only
// shorten a step near a contact or veto an unsafe action. It does not give
// the model the detector coordinates, a suggested path or a menu of moves.
export function boundJourneyMotion(action, v, stopDistance=1) {
  if (!['drive','walk'].includes(action?.kind)) return action;
  return meters(v) <= stopDistance+4 && action.ms>132 ? {...action,ms:132} : action;
}

export function journeyRefusal(v, action, context, intent) {
  if (!['walk','look','drive'].includes(action?.kind)) return action?.kind ?? 'invalid-proposal';
  if (v.ambiguous) return 'ambiguous-target';
  if (!hasTarget(v)) return v.searchable && action.kind==='look' ? undefined : 'no-blind-walk';
  if (action.kind==='look') return;
  if (v.bearingOnly || (v.y>=.85 && meters(v)===undefined)) return 'bearing-only';
  if (v.prompt && !(intent.ignoreDistantPrompts && v.distantCheck && meters(v)>=10)) return 'contact';
  if (action.key!=='W' && intent.allowDetour===false) return 'detour-disabled';
  if (action.key==='S' && context.phase!=='recover') return 'backtrack-without-obstacle';
  if (meters(v)<=(intent.stopDistance??1)+4 && action.ms>132) return 'near-step';
}

// A second reading may only shorten the approved motion or reduce its turn.
// Kept pure so a recorded proposal can be checked against the same rules.
export function confirmSegmentMotion(memory, proposal, action, confirm, phase) {
  if (action.kind !== 'drive') return action;
  const fresh = memory.calibrate(proposal, confirm, phase);
  return { ...action, ms:Math.min(action.ms, fresh.ms),
    dx: Math.abs(fresh.dx) < Math.abs(action.dx) ? fresh.dx : action.dx };
}

export function capSegmentHold(action, remaining) {
  return extended(action) && action.ms >= remaining - 50 ? {...action, ms:198} : action;
}

// Shared by live movement and offline event replay. No game or model access.
export function createEndpointGuard(intent) {
  const { stopDistance = 1 } = intent;
  let prompt, near, distant;
  function reset() { prompt = near = distant = undefined; }
  // Freshly confirm the arrival condition twice, without sending an F key.
  // A distant prompt may only be passed when the reviewed policy allows it.
  function observe(v) {
    const n = meters(v);
    if (v.prompt) {
      const far = intent.ignoreDistantPrompts === true && v.distantCheck && n >= 10;
      const stable = prompt && v.capturedAt > prompt.capturedAt && v.capturedAt - prompt.capturedAt <= 1700;
      const previous = prompt;
      prompt = v;
      // Losing the digits above a still-distant marker is not evidence
      // that the person beside us is the objective. Only wait here. A
      // pass still requires two consecutive, fresh distance readings.
      if (far) distant = v;
      else if (distant && v.distantCheck && n === undefined && sameTarget(distant, v))
        return { retry: 'confirm-distant-prompt' };
      else distant = undefined;
      if (far && stable && meters(previous) >= 10 && previous.distantCheck && sameTarget(previous, v)) {
        return;
      }
      if (!far && stable && !(intent.ignoreDistantPrompts && previous.distantCheck && meters(previous) >= 10))
        return { stop: 'interaction-visible' };
      return { retry: 'confirm-prompt' };
    }
    prompt = distant = undefined;
    if (n <= stopDistance) {
      if (near && sameTarget(v, near) && v.capturedAt > near.capturedAt && v.capturedAt - near.capturedAt <= 1500)
        return { stop: 'near-marker' };
      near = v;
      return { retry: 'confirm-distance' };
    }
    // The distance caption can disappear behind the character as we stop.
    // Keep observing, without authorizing another step on missing evidence.
    if (near && n === undefined) return { retry: 'confirm-distance' };
    near = undefined;
    if (v.ambiguous || (!hasTarget(v) && v.searchable !== true))
      return { retry: v.ambiguous ? 'ambiguous-target' : 'lost-marker' };
  }
  return { observe, reset };
}

// Production never accepts a video policy or native slots. Replay uses the
// same motion and handoff checks, but is bound to synthetic session IDs.
export function driveLumineSegment(options = {}) {
  return runSegment(options, false);
}

export function driveReplaySegment(options = {}) {
  return runSegment(options, true);
}

async function runSegment({
  intent = {},
  read,
  move,
  brake,
  compare,
  decide,
  journey,
  record,
  modelFrame,
  now = Date.now,
  wait = sleep,
}, replay) {
  const { signal, limit = 120, timeoutMs = segmentTimeout, stallMs = 15000, stopDistance = 1 } = intent;
  const start = now();
  const smooth = continuousMode(intent.inputMode);
  const instant = journey !== undefined;
  const policy = instant ? 'instant' : intent.inputMode === 'native' ? 'native' : 'structured';
  const veto = instant ? journeyRefusal : refusal;
  const terrainAware = intent.inputMode==='continuous' && intent.allowDetour!==false;
  const memory = createSegmentMemory(start, stallMs, {
    inputMode:intent.inputMode, stopDistance, renewable:typeof brake === 'function', terrainAware,
  });
  const stats = {
    controller: 'lumine',
    policy,
    ...(instant && {cachedDecisions:0, maxCachedFrames:0,
      coldDecisions:0, exactReceipts:0, limitedInputs:0, observedWaits:0, projected:0, corrected:0}),
    inputMode: intent.inputMode ?? 'pulse',
    movingTurns: 0,
    extendedHolds: 0,
    renewals: 0,
    overlappedChecks: 0,
    releases: 0,
    holdLimits: {},
    observations: 0,
    rechecks: 0,
    inputs: 0,
    walks: 0,
    turns: 0,
    suggestions: 0,
    idleResets: 0,
    modelDispatched: 0,
    modelReturns: 0,
    modelCandidates: 0,
    modelAccepted: 0,
    modelInputs: 0,
    modelMs: 0,
    movementFeedback: 0,
    improvements: 0,
    recoveries: 0,
    searchInputs: 0,
    blueEvidence: {},
    terrainAware, terrainRequests:0, mapMoving:0, mapStill:0,
    rejects: {},
    elapsedMs: 0,
  };
  let lastAt = -1,
    ended = -1,
    base,
    pending,
    lastStall = 'no-progress',
    recovery = false;
  const guard = createEndpointGuard(intent);
  let recoveryProof = false, consecutiveWaits = 0;
  let held = false;
  async function release() {
    if (!held) return;
    held = false;
    try {
      const receipt = await brake();
      stats.releases++;
      await report({event:'key-release', heldMs:receipt?.heldMs});
    } catch {
      throw Error('release-uncertain');
    }
  }
  const finish = (reason, mode = 'agent') => {
    stats.elapsedMs = now() - start;
    if (memory.best !== undefined) stats.bestMeters = memory.best;
    if (reason === 'stalled') stats.stallReason = lastStall;
    return { mode, reason, stats };
  };
  const report = (e) => record?.({ ...e, at: now() });
  const fresh = (v) => int(v.capturedAt, now() - 500, now()) && v.capturedAt > ended;
  function halted() {
    if (signal?.aborted) return finish('cancelled', 'stop');
    if (now() - start >= timeoutMs) return finish('route-timeout');
    if (memory.expired(now()) || stats.observations >= limit * 5 + 120) return finish('stalled');
  }
  async function observe(phase) {
    let gap, repeats = 0, weakHeaders=0;
    for (;;) {
      const stop = halted();
      if (stop) {
        if (gap && stop.reason === 'stalled') return { stop: finish(gap) };
        return { stop };
      }
      if (Math.max(lastAt, ended) >= now()) await wait(3);
      const v = await read(phase, { segment: true });
      stats.observations++;
      if (held && (!v || v.mode || !field(v, intent) || v.prompt || v.bystander ||
          !hasTarget(v) || !fresh(v) || v.capturedAt <= lastAt || !(meters(v) >= stopDistance + 8) ||
          Math.abs(v.x - .5) > .065 || v.passage || v.score < .78)) await release();
      if (v?.mode === 'stop' || v?.mode === 'user') return { stop: finish(v.reason, v.mode) };
      if (signal?.aborted) return { stop: finish('cancelled', 'stop') };
      if (intent.inputMode==='continuous' && v?.mode==='agent' &&
          v.reason==='unverified-segment-header' && ++weakHeaders<=4) {
        guard.reset();
        gap = v.reason;
        stats.rechecks++;
        if (phase==='model-confirm') return {retry:v.reason};
        await wait(95);
        continue;
      }
      if (v?.mode === 'waiting' && v.reason === 'dimmed') {
        guard.reset();
        if (phase === 'model-confirm') return { retry: 'scene-transition' };
        lastStall = 'dimmed';
        gap = undefined;
        stats.rechecks++;
        await wait(320);
        continue;
      }
      if (v?.mode || !field(v, intent)) return { stop: finish(v?.reason ?? 'scene-unverified') };
      base ??= [v.width, v.height];
      if (base[0] !== v.width || base[1] !== v.height) return { stop: finish('viewport-changed') };
      const stale = !fresh(v) || v.capturedAt <= lastAt;
      if (!stale) lastAt = v.capturedAt;
      if (stale || (pending && Buffer.compare(pending.v.jpeg, v.jpeg) === 0)) {
        // No additional input or new inference while the stream catches
        // up. Repeated pixels and stale times never extend either clock.
        await release();
        gap = stale ? 'stale-frame' : 'frozen-feedback';
        lastStall = gap;
        guard.reset();
        stats.rechecks++;
        const remaining = Math.min(start + timeoutMs, memory.idleDeadline) - now();
        if (remaining > 0) await wait(Math.min(remaining, ++repeats > 3 ? 250 : stale ? 90 : 115));
        continue;
      }
      // A late read after a gap must not restart an expired idle timer.
      const expired = halted();
      if (expired) return { stop: expired };
      return { v };
    }
  }

  function endpoint(v) {
    const result = guard.observe(v);
    return result?.stop ? { stop:finish(result.stop, 'done') } : result;
  }

  async function feedback(v, outcome) {
    const { v: before, requestId, action } = pending;
    pending = undefined;
    const event = { event: 'model-feedback', requestId, before: position(before), outcome };
    if (v && !outcome) {
      const px = await compare(before.jpeg, v.jpeg, action.kind === 'look' ? Math.sign(action.dx) : 0);
      const scroll = terrainAware && action.kind!=='look' && !action.dx && !v.prompt
        ? mapScroll(before.mapTexture,v.mapTexture) : undefined;
      const effect = memory.feedback(before, action, v, px, now(),scroll);
      if (scroll) event.scroll=scroll;
      if (effect.mapMotion==='moving') stats.mapMoving++;
      if (effect.mapMotion==='still') stats.mapStill++;
      if (effect.moved) stats.movementFeedback++;
      if (effect.progress) stats.improvements++;
      lastStall = effect.reason ?? (effect.moved ? 'no-distance-progress' : 'no-motion');
      Object.assign(event, { after: position(v), px: Number.isFinite(px) ? px : null, ...effect });
      if (
        hasTarget(before) &&
        hasTarget(v) &&
        (Math.abs(before.x - v.x) > 0.24 || Math.abs(before.y - v.y) > 0.24)
      ) {
        await report({ ...event, outcome: 'marker-jump' });
        return finish('marker-jump');
      }
    }
    await report(event);
  }

  const timeLeft = () => Math.min(start + timeoutMs, memory.idleDeadline) - now();
  async function finishBudget(requestId) {
    await release();
    const remaining = timeLeft();
    if (!halted() && remaining > 0) await wait(remaining);
    const stop = halted() ?? finish(start + timeoutMs <= memory.idleDeadline ? 'route-timeout' : 'stalled');
    if (requestId) await report({ event:'model-decision', requestId, accepted:false, reason:stop.reason });
    return { stop };
  }

  async function step(v) {
    // Insufficient time for a fresh inference plus confirmation is a normal
    // handoff. Do not start a doomed call and tear down a healthy worker.
    if (timeLeft() < inferenceReserveMs) return finishBudget();
    const { context, history, reason } = memory.plan(v, now());
    if (context.terrain) stats.terrainRequests++;
    if (held && !['follow','curve'].includes(context.phase)) await release();
    if (!recovery && context.phase === 'recover') stats.recoveries++;
    recovery = context.phase === 'recover';
    const requestId = randomUUID(),
      askedAt = now();
    const target = hasTarget(v) ? targetHint(v, v.width, v.height) : undefined;
    if (hasTarget(v) && !target) return { stop: finish('invalid-viewport') };
    const proof =
      stats.suggestions === 0 || (recovery && !recoveryProof)
        ? modelFrame?.(requestId, 'before', v.jpeg)
        : undefined;
    if (recovery && proof) recoveryProof = true;
    stats.suggestions++;
    await report({
      event: 'model-request',
      requestId,
      goal: 'segment',
      context,
      trigger: reason,
      before: position(v),
      history: instant ? undefined : history.length,
      policy,
      ...(!instant && {target}),
      proof,
    });
    let dispatched = false, concurrent, received;
    const onDispatch = () => {
      if (dispatched) throw Error('duplicate-dispatch');
      dispatched = true;
      stats.modelDispatched++;
      // Capture independently of inference. Never queue a key while
      // waiting. A late result needs another ticket, and any stop wins.
      if ((instant && !signal?.aborted && !v.prompt && !v.bystander) ||
          (held && intent.inputMode === 'continuous' && !signal?.aborted &&
          context.phase === 'follow' && meters(v) >= stopDistance + 11 &&
          !v.prompt && !v.passage && !v.bystander && v.score >= .82)) {
        stats.overlappedChecks++;
        concurrent = observe('model-confirm').then(value => ({value}), error => ({error}));
      }
      return report({ event: 'model-dispatched', requestId });
    };
    let reply;
    try {
      const budget = timeLeft();
      if (halted() || budget < inferenceReserveMs) return finishBudget(requestId);
      reply = await withinBudget(() => instant ? journey.decide(v.jpeg,onDispatch) :
        decide(v.jpeg, context, target, history, onDispatch), budget, signal);
    } catch (error) {
      const readback = await concurrent;
      if (readback?.error) throw readback.error;
      const stop = readback?.value?.stop?.mode === 'stop' ? readback.value.stop :
        error.message === 'inference-timeout' ? finish('inference-timeout', 'stop') :
          (halted() ?? finish('model-unavailable', 'stop'));
      await report({ event: 'model-decision', requestId, accepted: false, reason: stop.reason });
      return { stop };
    }
    if (concurrent) {
      const r = await concurrent;
      if (r.error) throw r.error;
      received = r.value;
    }
    const proposal = movement(reply?.proposal) ?? (smooth ? driveAction(reply?.proposal) : undefined);
    let action = instant ? boundJourneyMotion(proposal,v,stopDistance) :
      proposal && memory.calibrate(proposal, v, context.phase);
    if (instant) {
      if (reply?.cachedFrames>0) stats.cachedDecisions++;
      if (reply?.cold) stats.coldDecisions++;
      if (reply?.projected) stats.projected++;
      if (reply?.corrected) stats.corrected++;
      stats.maxCachedFrames = Math.max(stats.maxCachedFrames,reply?.cachedFrames??0);
    }
    const legal = ['look', 'walk', 'drive'].includes(action?.kind);
    if (held && !extended(action)) await release();
    stats.modelReturns++;
    if (legal) stats.modelCandidates++;
    if (Number.isFinite(reply?.totalMs)) stats.modelMs += reply.totalMs;
    await report({
      event: 'model-return',
      requestId,
      proposal,
      engineMs: reply?.engineMs,
      totalMs: reply?.totalMs,
      wallMs: now() - askedAt,
      choiceScore: reply?.choiceScore,
      policy:reply?.policy ?? policy,
      ...(instant && {cachedFrames:reply?.cachedFrames, cold:reply?.cold,
        projected:reply?.projected, corrected:reply?.corrected, detail:reply?.detail}),
      rejection: reply?.rejection,
    });
    let stop = received?.stop ?? halted(),
      confirm;
    let why =
      !dispatched || reply?.readOnly !== true || ((instant || reply.policy !== undefined) && reply.policy !== policy)
        ? 'unverified-inference'
        : (reply.rejection ?? veto(v, action, context, intent, memory));
    if (!stop && !why) {
      const readback = received && (!received.v || now() - received.v.capturedAt <= 280)
        ? received : await observe('model-confirm');
      stop = readback.stop;
      confirm = readback.v;
      const check = confirm && endpoint(confirm);
      stop ??= check?.stop ?? halted();
      why = readback.retry ?? check?.retry;
      if (!why && !stop) {
        if (!sameTarget(v, confirm)) why = 'target-changed';
        else {
          action = instant ? boundJourneyMotion(action,confirm,stopDistance) :
            confirmSegmentMotion(memory, proposal, action, confirm, context.phase);
          why = veto(confirm, action, context, intent, memory);
        }
      }
    }
    if (!why && !stop && (!fresh(confirm) || now() - v.capturedAt > 1250)) why = 'expired-advice';
    action = capSegmentHold(action, timeLeft());
    if (smooth && action?.kind === 'drive' &&
        action.start + action.ms > Math.min(start + timeoutMs, memory.idleDeadline) - now())
      why = 'motion-budget';
    const accepted = !why && !stop;
    const observeWait = instant && !stop && why === 'wait' && proposal?.kind==='wait' &&
      !reply.rejection && !received?.retry;
    if (held && (!accepted || !extended(action))) await release();
    await report({
      event: 'model-decision',
      requestId,
      accepted,
      ...(observeWait && {observedWait:true}),
      action: accepted ? action : undefined,
      reason: stop?.reason ?? why,
      confirm: confirm && position(confirm),
      evidenceAgeMs: now() - v.capturedAt,
    });
    if (stop) return { stop };
    if (observeWait) {
      // A first-frame no-op is common. An actual observation interval with
      // no input belongs in history. It never advances the progress clock.
      const remaining = 198 - (now()-askedAt);
      if (remaining>0) await wait(remaining);
      const halt = halted();
      if (halt) return {stop:halt};
      journey.acknowledge(proposal);
      stats.observedWaits++;
      // A run of identical no-ops can keep the video policy stuck on its
      // own recent history. Re-observe the same objective cold. This cannot
      // synthesize input, clear a target lock or buy extra navigation time.
      if (++consecutiveWaits >= 6 && stats.idleResets < 2 && meters(v) >= 8 &&
          !v.ambiguous && !v.prompt && hasTarget(v) && typeof journey.reset === 'function') {
        journey.reset();
        consecutiveWaits = 0;
        stats.idleResets++;
        await report({event:'model-idle-reset', requestId, meters:meters(v)});
      }
      lastStall = 'wait';
      return {};
    }
    consecutiveWaits = 0;
    if (!accepted) {
      stats.rejects[why] = (stats.rejects[why] ?? 0) + 1;
      if (why === 'unverified-inference') return { stop: finish(why) };
      memory.reject(action, why);
      return { retry: why };
    }
    stats.modelAccepted++;
    // No awaited call between the final cancellation/freshness check and
    // spending this exact frame ticket. A missing acknowledgement ends the run.
    stop = halted();
    if (stop || !fresh(confirm) || now() - v.capturedAt > 1250) {
      await report({ event: 'model-input-withheld', requestId, reason: stop?.reason ?? 'expired-evidence' });
      return { stop, retry: 'expired-evidence' };
    }
    const sent = now();
    let receipt;
    try {
      held = extended(action);
      receipt = await move(action, confirm);
      if (action.kind === 'drive' && (receipt?.active !== held || typeof receipt?.renewed !== 'boolean'))
        throw Error('invalid-drive-receipt');
    } catch (err) {
      const code = /^(?:drive-(?:late|interrupted|viewport-changed)|invalid-drive-(?:receipt|ticket)|unsupported-local-drive|native-(?:channel-closed|request-timeout)|(?:look|release|input)-refused)$/.test(err?.message) ? err.message : 'unconfirmed';
      await report({ event: 'model-input-uncertain', requestId, sent, reason: 'input-uncertain', code });
      return { stop: finish('input-uncertain', 'stop') };
    }
    ended = now();
    stats.inputs++;
    stats.modelInputs++;
    if (instant) {
      if (journey.acknowledge(action)) stats.exactReceipts++;
      else stats.limitedInputs++;
    }
    if (confirm.blueEvidence) {
      const key=confirm.blueEvidence;
      stats.blueEvidence[key]=(stats.blueEvidence[key]??0)+1;
    }
    if (action.kind === 'look') stats.turns++;
    else stats.walks++;
    if (action.kind === 'drive') {
      if (action.dx) { stats.turns++; stats.movingTurns++; }
      if (extended(action)) stats.extendedHolds++;
      if (receipt.renewed) stats.renewals++;
      stats.holdLimits[action.ms] = (stats.holdLimits[action.ms] ?? 0) + 1;
    }
    if (context.phase === 'search') stats.searchInputs++;
    pending = { v: confirm, action, requestId };
    await report({
      event: 'input',
      source: 'model',
      requestId,
      stage: context.phase,
      action,
      sent,
      ended,
      ...(action.kind === 'drive' && {renewed:receipt.renewed, active:receipt.active,
        transport:receipt.transport === 'walk' ? 'walk' : 'drive'}),
      from: confirm.capturedAt,
      x: confirm.x,
      y: confirm.y,
      meters: meters(confirm),
    });
    if (!held) await wait(action.kind === 'look' ? 130 : smooth ? 40 : 75);
    return {};
  }

  if (!validSegment(intent) || ![read, move, compare].every((f) => typeof f === 'function'))
    return finish('invalid-route');
  if (replay ? intent.sessionId !== 'offline' || intent.cycleId !== 'offline' : policy !== 'structured')
    return finish('invalid-route');
  if (instant ? (intent.inputMode!=='continuous' || journey?.policy!=='instant' ||
      typeof journey.decide!=='function' || typeof journey.acknowledge!=='function') :
      typeof decide !== 'function') return finish('model-unavailable');
  try {
    for (;;) {
      const { stop, v } = await observe(pending ? 'feedback' : stats.observations ? 'segment' : 'initial');
      if (stop) {
        if (pending) await feedback(undefined, stop.reason);
        return stop;
      }
      if (pending) {
        const changed = await feedback(v);
        if (changed) return changed;
      }
      const end = endpoint(v);
      if (end?.stop) return end.stop;
      if (end?.retry) {
        lastStall = end.retry;
        stats.rechecks++;
        await wait(120);
        continue;
      }
      if (stats.inputs >= limit) return finish('route-limit');
      if (memory.excessiveTurns) {
        await release();
        lastStall = 'turn-limit';
        stats.rechecks++;
        await wait(250);
        continue;
      }
      if (!fresh(v)) {
        await release();
        stats.rechecks++;
        lastStall = 'expired-evidence';
        continue;
      }
      const result = await step(v);
      if (result.stop) return result.stop;
      if (result.retry) {
        await release();
        lastStall = result.retry;
        stats.rechecks++;
        await wait(200);
      }
    }
  } catch (error) {
    if (error.message === 'release-uncertain') return finish('release-uncertain', 'stop');
    return signal?.aborted ? finish('cancelled', 'stop') : finish('observation-error', 'stop');
  } finally {
    if (held) {
      try { await release(); }
      catch { return finish('release-uncertain','stop'); }
      stats.elapsedMs = now() - start;
    }
  }
}
