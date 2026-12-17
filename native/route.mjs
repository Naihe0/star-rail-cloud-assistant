// Bounded travel between verified landmarks. No keys for interactions, clicks,
// purchases or menu navigation. A fresh observation is required after every input.
import { Buffer } from 'node:buffer';
import { setTimeout as sleep } from 'node:timers/promises';
import { angularError } from '../automation/minimap-heading.mjs';
import { routeTone } from './route-hud.mjs';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const sign = (x) => Math.sign(x - 0.5);
const offset = (x) => Math.abs(x - 0.5);
const walk = (key, ms = 198) => ({ kind: 'walk', key, ms });
const fix = (x, gain) => ({
  kind: 'look',
  dx: sign(x) * clamp(Math.round((offset(x) * 0.86) / gain), 18, 115),
});
const finite = (x) => Number.isFinite(x) && x > 0 && x < 1;
const distance = (x) => Number.isInteger(x) && x >= 0 && x <= 999;
const validId = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 120;
const closeTarget = (a, b) =>
  a.via && b.via === a.via
    ? Math.abs(a.radius - b.radius) < 3 && Math.abs(angularError(a.bearingError, b.bearingError)) < 24
    : Math.abs(a.x - b.x) < 0.032 && Math.abs(a.y - b.y) < 0.06;
const identical = (a, b) => a.byteLength === b.byteLength && Buffer.compare(a, b) === 0;
const sameScene = (v, i) => ['sceneId', 'sessionId', 'cycleId', 'kind'].every((k) => v[k] === i[k]);

/** A view always refers to a single JPEG and its capture timestamp. */
export async function driveRoute({
  intent = {},
  read,
  move,
  compare,
  record,
  now = Date.now,
  wait = sleep,
} = {}) {
  const { signal, limit = 60, timeoutMs = 60000, tone = 'blue' } = intent;
  const stats = {
    observations: 0,
    inputs: 0,
    walks: 0,
    turns: 0,
    rechecks: 0,
    stalls: 0,
    escapes: 0,
    missingMotion: 0,
    meterReads: 0,
    meterRepairs: 0,
    strides: 0,
    waypoints: 0,
    orientations: 0,
    waitReads: 0,
    waitMs: 0,
    duplicates: 0,
    elapsedMs: 0,
  };
  const start = now();
  let waitingSince;
  function endWait() {
    if (waitingSince === undefined) return;
    stats.waitMs += now() - waitingSince;
    waitingSince = undefined;
  }
  const finish = (reason, mode = 'agent') => {
    endWait();
    stats.elapsedMs = now() - start;
    return { mode, reason, stats };
  };
  if (
    intent.controller !== undefined ||
    intent.allowMovement !== true ||
    intent.turnVerified !== true ||
    !['adventure', 'activity', 'companion'].includes(intent.kind) ||
    !routeTone(intent.kind, tone) ||
    ![intent.sessionId, intent.cycleId, intent.sceneId].every(validId) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 180 ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1000 ||
    timeoutMs > 180000 ||
    ![read, move, compare].every((v) => typeof v === 'function')
  )
    return finish('invalid-route');
  let lastRead = -1,
    ended = -1,
    base,
    previous,
    pending,
    missing = 0,
    prompt = 0,
    stationary = 0;
  const stopDistance = intent.stopDistance ?? 1;
  if (!Number.isInteger(stopDistance) || stopDistance < 1 || stopDistance > 15)
    return finish('invalid-stop-distance');
  const points = intent.waypoints;
  const clearance = intent.clearance;
  const corridor = intent.corridorSteps;
  const sweep = intent.sweep;
  if (
    sweep !== undefined &&
    (!Number.isInteger(sweep) ||
      sweep === 0 ||
      Math.abs(sweep) > 10 ||
      Math.abs(sweep) > limit ||
      corridor !== undefined ||
      clearance ||
      points ||
      intent.facePin ||
      intent.via ||
      intent.selectedMarker ||
      intent.leaveInitialPrompt ||
      intent.ignoreDistantPrompts)
  ) {
    return finish('invalid-sweep');
  }
  if (
    corridor !== undefined &&
    (!Number.isInteger(corridor) ||
      corridor < 1 ||
      corridor > 20 ||
      corridor > limit ||
      clearance ||
      points ||
      intent.facePin ||
      intent.via ||
      intent.selectedMarker ||
      intent.leaveInitialPrompt ||
      intent.ignoreDistantPrompts)
  ) {
    return finish('invalid-corridor');
  }
  if (
    clearance !== undefined &&
    (!clearance ||
      intent.allowDetour !== true ||
      points !== undefined ||
      intent.via !== undefined ||
      !['A', 'D', 'S'].includes(clearance.key) ||
      clearance.assist !== undefined ||
      !Number.isInteger(clearance.steps) ||
      clearance.steps < 1 ||
      clearance.steps > 6)
  )
    return finish('invalid-clearance');
  // Two neighbouring prompts can overlap. The operator has identified the
  // first one as unrelated and reviewed a short side/back step past it.
  // Never suppress a changed prompt, move forward, or press the shown key.
  const passNear = intent.passNearPrompt === true;
  if (
    passNear &&
    (!clearance ||
      clearance.steps > 5 ||
      (!intent.selectedMarker && !clearance.pinCentre) ||
      intent.leaveInitialPrompt !== true ||
      intent.ignoreDistantPrompts !== true)
  ) {
    return finish('invalid-clearance');
  }
  if (
    points !== undefined &&
    (!Array.isArray(points) ||
      !points.length ||
      points.length > 5 ||
      !Array.from(points).every(
        (p) =>
          Array.isArray(p) && p.length === 2 && Array.from(p).every(Number.isInteger) && Math.hypot(...p) < 50
      ) ||
      intent.via !== undefined)
  )
    return finish('invalid-waypoints');
  if (intent.via !== undefined && intent.via !== 'green') return finish('invalid-waypoints');
  if (intent.facePin === true && (points || intent.via || clearance || intent.selectedMarker))
    return finish('invalid-waypoints');
  const pinExit = clearance?.pinCentre;
  if (
    pinExit !== undefined &&
    (!Array.isArray(pinExit) ||
      pinExit.length !== 2 ||
      !Array.from(pinExit).every(Number.isInteger) ||
      intent.selectedMarker)
  )
    return finish('invalid-clearance');
  let point = 0,
    via = points ? 'pin' : intent.facePin === true ? 'bearing' : pinExit ? 'clearance' : intent.via;
  // An off-map pin gives direction only. Reacquire the world marker before walking.
  const reached = (v) =>
    via === 'clearance'
      ? stats.inputs >= clearance.steps
      : via === 'bearing'
        ? Math.abs(v.bearingError) < 11
        : v.radius < (via === 'pin' ? 6 : 11);
  let gain = 0.00068,
    turns = 0,
    escape = 0,
    side,
    plan = [],
    blind = 0,
    noEvidence = 0,
    advancing = 0;
  let lowProgress = 0,
    consecutiveWalks = 0,
    best,
    distanceAnchor,
    mismatches = 0,
    unreadSteps = 0;
  let priorDistance;
  // One detour may return to the same railing. Moving scenery can still
  // produce large optical flow. Count direct steps, not wall-clock time,
  // the turn frames or repeated reads of the same post-input image.
  const postDetour = [];
  const onPlateau = () => {
    if (postDetour.length < 7) return false;
    const valid = postDetour.filter(distance);
    return valid.length >= 5 && valid[0] >= 7 && valid.every((n) => n === valid[0]);
  };
  let farTarget,
    confirmedTurn = 0,
    greenUsed = false;
  let leaving = intent.leaveInitialPrompt === true;
  function clearProgress() {
    best = distanceAnchor = priorDistance = previous = farTarget = pending = undefined;
    turns = confirmedTurn = stationary = advancing = consecutiveWalks = lowProgress = mismatches = blind = 0;
    noEvidence = missing = prompt = unreadSteps = 0;
    postDetour.length = plan.length = 0;
  }
  const allow = () => !signal?.aborted && now() - start < timeoutMs;
  const report = async (event) => {
    if (record) await record({ ...event, at: now() });
  };
  const recent = (v) =>
    Number.isSafeInteger(v.capturedAt) && now() >= v.capturedAt && now() - v.capturedAt <= 500;
  async function observe(phase) {
    let restored, rim, restated;
    while (allow()) {
      if (lastRead >= now() || ended >= now()) await wait(3);
      let v = await read(phase, {
        via,
        offset: points?.[point],
        corridor: phase === 'corridor',
        sweep: phase === 'sweep',
        survey: phase === 'sweep' && Math.abs(sweep) === limit,
        clearing: !!clearance && stats.inputs < clearance.steps,
      });
      stats.observations++;
      if (v?.mode === 'waiting' && v.reason === 'dimmed') {
        waitingSince ??= now();
        if (now() - waitingSince >= 45000) return { result: finish('waiting-for-scene') };
        stats.waitReads++;
        restored = undefined;
        prompt = 0;
        farTarget = undefined;
        leaving = false;
        await wait(600);
        continue;
      }
      if (v?.mode)
        return {
          result: finish(
            v.reason ?? 'unavailable',
            v.mode === 'stop' ? 'stop' : v.mode === 'user' ? 'user' : 'agent'
          ),
        };
      if (
        !v ||
        !sameScene(v, intent) ||
        v.verified !== true ||
        v.covered !== false ||
        v.freeRoam !== true ||
        v.costFree !== true ||
        v.reversible !== true ||
        v.tone !== tone ||
        typeof v.prompt !== 'boolean' ||
        !Number.isInteger(v.width) ||
        !Number.isInteger(v.height) ||
        v.width < 768 ||
        v.height < 400 ||
        !(v.jpeg instanceof Uint8Array) ||
        !v.jpeg.length
      )
        return { result: finish('scene-unverified') };
      if (!base) base = [v.width, v.height];
      if (base[0] !== v.width || base[1] !== v.height) return { result: finish('viewport-changed') };
      if (!recent(v) || v.capturedAt <= Math.max(lastRead, ended)) {
        if (++missing > 2) return { result: finish('stale-frame') };
        stats.rechecks++;
        await wait(80);
        continue;
      }
      lastRead = v.capturedAt;
      if (pending && identical(v.jpeg, previous.jpeg)) {
        if (++missing > 3) return { result: finish('frozen-feedback') };
        stats.duplicates++;
        stats.rechecks++;
        await wait(115);
        continue;
      }
      if (v.ambiguous === true && (via === 'pin' || via === 'bearing' || via === 'clearance')) {
        if (++missing > 3) return { result: finish('uncertain-map') };
        stats.rechecks++;
        await wait(90);
        continue;
      }
      const passing = passNear && stats.inputs < clearance.steps && distance(v.meters) && v.meters >= 3;
      const pinnedExit = passNear && via === 'clearance' && stats.inputs < clearance.steps && v.radius >= 23;
      leaving =
        leaving &&
        v.prompt &&
        v.initialPrompt === true &&
        stats.walks < 6 &&
        (pinnedExit || (!via && (passing || !distance(v.meters) || v.meters >= 10)));
      if (
        v.distantCheck === true &&
        v.prompt &&
        v.score >= 0.55 &&
        finite(v.x) &&
        finite(v.y) &&
        !v.ambiguous
      ) {
        const far = leaving
          ? true
          : via === 'pin'
            ? v.farPin === true
            : distance(v.meters)
              ? v.meters >= 10
              : distance(farTarget?.meters) &&
                farTarget.meters >= 10 &&
                closeTarget(farTarget, v) &&
                v.capturedAt - farTarget.capturedAt < 1700;
        if (far) {
          // A single far read can suppress a prompt only for observation.
          // Match a second frame before any movement, and never press F here.
          if (!farTarget || !closeTarget(farTarget, v) || v.capturedAt - farTarget.capturedAt >= 1700) {
            farTarget = v;
            stats.rechecks++;
            await wait(90);
            continue;
          }
          prompt = 0;
          v = { ...v, prompt: false, bystander: true, allowStride: false };
        }
      }
      if (v.prompt) {
        if (++prompt >= 2) return { result: finish('interaction-visible', 'done') };
        stats.rechecks++;
        await wait(90);
        continue;
      }
      if (prompt) return { result: finish('interaction-changed') };
      if (phase === 'sweep') {
        if (v.sweep !== sweep || v.ambiguous || v.bystander) return { result: finish('unverified-sweep') };
        if (waitingSince !== undefined) return { result: finish('sweep-interrupted') };
        missing = 0;
        return { v };
      }
      if (phase === 'corridor') {
        if (v.corridorSteps !== corridor || v.ambiguous || v.bystander)
          return { result: finish('unverified-corridor') };
        if (waitingSince !== undefined) return { result: finish('corridor-interrupted') };
        missing = 0;
        return { v };
      }
      if (v.ambiguous === true) {
        if (++missing > 2) return { result: finish('ambiguous-target') };
        stats.rechecks++;
        await wait(100);
        continue;
      }
      if (!finite(v.x) || !finite(v.y) || v.score < 0.55 || !Number.isFinite(v.score)) {
        if (++missing > 3) return { result: finish('lost-marker') };
        stats.rechecks++;
        await wait(70);
        continue;
      }
      if (v.via !== via || (via && (!Number.isFinite(v.radius) || !Number.isFinite(v.bearingError))))
        return { result: finish('wrong-waypoint') };
      // A marker pinned to the bottom can indicate another level or a
      // target behind the camera. Horizontal centring no longer means W.
      if (!via && v.y >= 0.853 && offset(v.x) <= 0.22 && !distance(v.meters)) {
        if (rim) return { result: finish('lower-rim-marker') };
        rim = true;
        stats.rechecks++;
        await wait(120);
        continue;
      }
      missing = 0;
      if (distance(v.meters)) {
        // A single noisy higher digit must not become the new anchor. Allow
        // more forward displacement only for actual steps without a reading.
        const change = v.meters - distanceAnchor;
        const forward = pending?.stage === 'direct' && pending.action.kind !== 'look';
        const implausibleRise = forward && change > 1 + Math.min(3, unreadSteps);
        // A single too-small digit can make an otherwise steady approach
        // look like a retreat. Two matching rereads may correct that outlier
        // only if they still show progress from the last independent anchor.
        const repair =
          implausibleRise &&
          change <= 3 &&
          distance(priorDistance) &&
          priorDistance > v.meters &&
          priorDistance - distanceAnchor >= 3 &&
          previous?.meters === distanceAnchor &&
          mismatches > 0 &&
          restated?.meters === v.meters &&
          closeTarget(restated, v);
        if (
          distance(distanceAnchor) &&
          (Math.abs(change) > 5 + Math.min(7, unreadSteps * 2) || (implausibleRise && !repair))
        ) {
          restated = v;
          if (++mismatches > 2) return { result: finish('distance-jump') };
          stats.rechecks++;
          await wait(95);
          continue;
        }
        if (repair) {
          best = distanceAnchor = priorDistance;
          stats.meterRepairs++;
        }
        mismatches = 0;
        stats.meterReads++;
        farTarget = v.meters >= 10 ? v : undefined;
      }
      if (waitingSince !== undefined) {
        // Never resume an old escape plan on a
        // restored image. Rebind movement to two stable post-overlay frames.
        if (!restored) {
          restored = v;
          stats.rechecks++;
          await wait(120);
          continue;
        }
        if (
          !closeTarget(restored, v) ||
          (distance(restored.meters) && distance(v.meters) && Math.abs(restored.meters - v.meters) > 2)
        )
          return { result: finish('changed-after-wait') };
        if (!['initial', 'confirm', 'feedback', 'switch'].includes(phase))
          return { result: finish('interrupted-check') };
        if (previous && !via && (Math.abs(previous.x - v.x) > 0.21 || Math.abs(previous.y - v.y) > 0.21))
          return { result: finish('changed-after-wait') };
        endWait();
        clearProgress();
        await report({ event: 'resumed', phase });
      }
      return { v };
    }
    return { result: finish(signal?.aborted ? 'cancelled' : 'route-timeout') };
  }
  async function acquire(phase) {
    const first = await observe(phase);
    if (first.result) return first;
    const check = await observe('confirm');
    if (check.result) return check;
    if (!closeTarget(first.v, check.v)) return { result: finish('target-changed') };
    return check;
  }
  // When the objective is obscured by the HUD, rotate in a reviewed
  // direction without moving the character. Never carry a guessed position
  // into the walk. The normal two-frame acquisition starts from scratch.
  async function lookAround() {
    let last;
    for (let i = -1; i <= Math.abs(sweep); i++) {
      const next = await observe('sweep');
      if (next.result) return next.result;
      let v = next.v;
      if (i > 0) {
        if (identical(last.jpeg, v.jpeg)) return finish('frozen-feedback');
        let px = await compare(last.jpeg, v.jpeg, Math.sign(sweep));
        // A pan can temporarily hide the features on one side of the
        // image. Give the original turn one more frame, never repeat it.
        if (px === null || (Number.isFinite(px) && px >= 0 && px < 1)) {
          stats.rechecks++;
          await wait(185);
          const delayed = await observe('sweep');
          if (delayed.result) return delayed.result;
          v = delayed.v;
          if (identical(last.jpeg, v.jpeg)) return finish('frozen-feedback');
          px = await compare(last.jpeg, v.jpeg, Math.sign(sweep));
        }
        await report({ event: 'feedback', stage: 'sweep', px });
        if (!Number.isFinite(px) || px < 1) return finish('sweep-motion');
      }
      if (i >= 0 && ((v.acquired && Math.abs(sweep) < limit) || i === Math.abs(sweep))) break;
      last = v;
      if (i < 0) continue;
      if (!allow() || !recent(v)) return finish('expired-evidence');
      const action = { kind: 'look', dx: Math.sign(sweep) * 106 },
        sent = now();
      try {
        await move(action, v);
      } catch {
        return finish('input-uncertain');
      }
      ended = now();
      stats.inputs++;
      stats.turns++;
      await report({
        event: 'input',
        stage: 'sweep',
        action,
        sent,
        ended,
        from: v.capturedAt,
        source: 'review',
      });
      await wait(150);
    }
    if (stats.inputs >= limit) return finish('sweep-complete');
  }
  // The centre of a visible straight corridor need not coincide with the
  // distant objective. The host reviews the clear length in short steps.
  // Stop on the first unreliable displacement. Never steer or extend it.
  async function crossCorridor() {
    let last;
    for (let i = -1; i <= corridor; i++) {
      const next = await observe('corridor');
      if (next.result) return next.result;
      let v = next.v;
      if (last && identical(v.jpeg, last.jpeg) && i > 0) return finish('frozen-feedback');
      if (i > 0) {
        let px = await compare(last.jpeg, v.jpeg);
        if (px === null || (Number.isFinite(px) && px >= 0 && px < 1)) {
          // Movement can start a few frames late. Observe again from the
          // original pre-input frame without repeating the walk.
          stats.rechecks++;
          await wait(px === null ? 350 : 155);
          const delayed = await observe('corridor');
          if (delayed.result) return delayed.result;
          v = delayed.v;
          px = await compare(last.jpeg, v.jpeg);
        }
        await report({ event: 'feedback', stage: 'corridor', px });
        if (!Number.isFinite(px) || px < 1 || px > 65) return finish('corridor-motion');
      }
      if (i === corridor) break;
      last = v;
      if (i < 0) continue;
      if (!allow() || !recent(v)) return finish('expired-evidence');
      const action = walk('W'),
        sent = now();
      try {
        await move(action, v);
      } catch {
        return finish('input-uncertain');
      }
      ended = now();
      stats.inputs++;
      stats.walks++;
      await report({
        event: 'input',
        stage: 'corridor',
        action,
        sent,
        ended,
        from: v.capturedAt,
        source: 'review',
      });
      // Let the final step settle. The operator can use the last frame
      // as the next preview without reviewing a moving camera twice.
      await wait(i + 1 === corridor ? 340 : i === 0 ? 265 : 75);
    }
    if (stats.inputs >= limit) return finish('corridor-complete');
  }
  try {
    if (sweep) {
      const result = await lookAround();
      if (result) return result;
    }
    if (corridor) {
      const result = await crossCorridor();
      if (result) return result;
    }
    const startView = await acquire('initial');
    if (startView.result) return startView.result;
    let v = startView.v;
    if (clearance) {
      // A reviewed free side of a counter or doorway. Only the first few
      // short moves are specified. Every move still needs its own new frame.
      for (let i = 0; i < clearance.steps; i++)
        plan.push({ action: walk(clearance.key, 165), source: 'review' });
    }
    while (allow()) {
      if (pending) {
        const { action, stage } = pending;
        if (action.kind === 'look') {
          advancing = 0;
          const rotation = angularError(v.map?.heading, previous.map?.heading) * Math.sign(action.dx);
          // The 3D icon can cling to the rim throughout a 90–180° turn.
          // Large spins still require independent camera progress on the map.
          if (rotation > 0 && rotation <= 26) confirmedTurn += Math.min(rotation, 10);
          else if (rotation < -7 || rotation > 26) confirmedTurn = Math.max(0, confirmedTurn - 10);
          const delta = (previous.x - v.x) / action.dx;
          if (delta > 0.00023 && delta < 0.0016) gain = gain * 0.65 + delta * 0.35;
          if (Math.abs(previous.x - v.x) < 0.0025 && offset(v.x) < 0.31) blind++;
          else blind = 0;
          if (via) {
            if (
              Math.abs(previous.radius - v.radius) > 4 ||
              Math.abs(previous.bearingError - v.bearingError) > 34
            )
              return finish('waypoint-jump');
          } else if (Math.abs(previous.x - v.x) > 0.21 || Math.abs(previous.y - v.y) > 0.21)
            return finish('marker-jump');
          if (blind >= 2) return finish('unconfirmed-turn');
        } else {
          turns = confirmedTurn = 0;
          const px = await compare(previous.jpeg, v.jpeg);
          const valid = Number.isFinite(px) && px >= 0;
          if (!valid) {
            stats.missingMotion++;
            noEvidence++;
          } else noEvidence = 0;
          const still = valid && px < 0.3;
          advancing =
            stage === 'direct' &&
            valid &&
            px >= 1.25 &&
            px <= 62 &&
            offset(v.x) < 0.035 &&
            Math.abs(previous.x - v.x) < 0.018
              ? advancing + 1
              : 0;
          if (stage === 'direct') {
            stationary = still ? stationary + 1 : 0;
            consecutiveWalks++;
            if (escape && !via) {
              postDetour.push(v.meters);
              if (postDetour.length > 9) postDetour.shift();
            }
            if (via) {
              if (!distance(best) || v.radius < best - 0.8) {
                best = Math.round(v.radius);
                lowProgress = 0;
              } else lowProgress++;
            }
            if (distance(v.meters)) {
              if (!distance(best) || best > v.meters) {
                if (distance(best)) noEvidence = 0;
                best = v.meters;
                lowProgress = 0;
              } else lowProgress++;
              priorDistance = distanceAnchor;
              distanceAnchor = v.meters;
              unreadSteps = 0;
            } else if (!via) unreadSteps++;
          }
          if (!via && (Math.abs(previous.x - v.x) > 0.24 || Math.abs(previous.y - v.y) > 0.22))
            return finish('marker-jump');
          await report({ event: 'feedback', stage, px: valid ? px : null, stationary, meters: v.meters });
          if (noEvidence >= 4 && !distance(v.meters)) return finish('motion-unknown');
        }
        pending = undefined;
      }
      if (via && reached(v)) {
        const seen = await observe('waypoint');
        if (seen.result) return seen.result;
        if (reached(seen.v)) {
          if (via === 'bearing') stats.orientations++;
          else if (via !== 'clearance') stats.waypoints++;
          await report({ event: 'waypoint', via, index: point, radius: seen.v.radius });
          if (intent.via === 'green') return finish('waypoint-reached', 'done');
          // A bounded prefix may end with the objective still behind us.
          // Preserve the verified final frame for review without trying to
          // acquire a marker we can no longer move toward on this ticket.
          if (stats.inputs >= limit)
            return finish(via === 'clearance' ? 'clearance-finished' : 'route-limit');
          via = points && ++point < points.length ? 'pin' : undefined;
          clearProgress();
          const next = await acquire('switch');
          if (next.result) return next.result;
          v = next.v;
          continue;
        }
        v = seen.v;
      }
      if (stats.inputs >= limit) return finish('route-limit');
      if (!allow()) break;
      if (!recent(v)) {
        stats.rechecks++;
        const refreshed = await observe('refresh');
        if (refreshed.result) return refreshed.result;
        if (!closeTarget(v, refreshed.v) || v.bystander !== refreshed.v.bystander)
          return finish('expired-evidence');
        v = refreshed.v;
      }
      // Do not let a single distance read complete a route.
      if (distance(v.meters) && v.meters <= stopDistance) {
        const retry = await observe('arrival');
        if (retry.result) return retry.result;
        if (distance(retry.v.meters) && retry.v.meters <= stopDistance) return finish('near-marker');
        if (stopDistance > 1) return finish('check-distance');
        v = retry.v;
      }
      if (!via && distance(v.meters) && postDetour.at(-1) === v.meters && onPlateau()) {
        const confirm = await observe('stuck');
        if (confirm.result) return confirm.result;
        if (!closeTarget(v, confirm.v)) return finish('target-changed');
        if (v.meters === confirm.v.meters) {
          stats.stalls++;
          await report({ event: 'plateau', meters: v.meters, steps: postDetour.length });
          return finish('blocked');
        }
        return finish('check-distance');
      }
      if (stationary >= 2 || lowProgress >= (via ? 4 : 8)) {
        stats.stalls++;
        if (intent.allowDetour !== true || escape >= 2) return finish('blocked');
        const verify = await observe('stuck');
        if (verify.result) return verify.result;
        if (!closeTarget(v, verify.v)) return finish('target-changed');
        const g = v.map?.green,
          h = verify.v.map?.green;
        v = verify.v;
        if (
          !greenUsed &&
          !points &&
          !via &&
          intent.allowGreenDetour === true &&
          v.allowGreenDetour === true &&
          !v.bystander &&
          v.meters >= 13 &&
          g &&
          h &&
          h.radius > 14 &&
          h.radius < 49 &&
          Math.hypot(g.x - h.x, g.y - h.y) < 2.5 &&
          Number.isFinite(v.map.heading)
        ) {
          // Optional, reviewed intermediate landmark. On arrival we reacquire
          // the original quest, never interact with the landmark.
          greenUsed = true;
          via = 'green';
          clearProgress();
          const waypoint = await acquire('switch');
          if (waypoint.result) return waypoint.result;
          v = waypoint.v;
          if (!v.map?.green || Math.hypot(v.map.green.x - h.x, v.map.green.y - h.y) >= 3)
            return finish('waypoint-changed');
          await report({ event: 'reroute', via });
          continue;
        }
        // When a corner hides the goal, make space away from that wall first.
        side = escape ? (side === 'A' ? 'D' : 'A') : v.bystander || v.x < 0.5 ? 'D' : 'A';
        plan = [
          { action: walk('S', 165), source: 'script' },
          { action: walk(side, 165) },
          { action: walk(side, 165) },
          { action: walk(side, 165) },
        ];
        if (v.bystander) plan.push({ action: walk(side) }, { action: walk(side) }, { action: walk(side) });
        postDetour.length = 0;
        stats.escapes++;
        escape++;
        stationary = 0;
        lowProgress = unreadSteps = 0;
        best = distanceAnchor = priorDistance = undefined;
        await report({ event: 'detour', side, source: 'script', attempt: escape });
      }
      if (plan[0]?.source === 'review' && distance(v.meters) && v.meters < (passNear ? 3 : 5))
        return finish('clearance-near-goal');
      const lateral = via === 'pin' && Math.abs(Math.abs(v.bearingError) - 90) <= 23;
      const stage = plan.length
        ? 'detour'
        : via === 'bearing' || (!lateral && offset(v.x) > (via ? 0.165 : 0.055))
          ? 'align'
          : 'direct';
      const longStep =
        intent.allowStride === true &&
        v.allowStride === true &&
        stage === 'direct' &&
        !via &&
        advancing >= 2 &&
        distance(v.meters) &&
        v.meters >= 14 &&
        v.score >= 0.73 &&
        mismatches === 0 &&
        lowProgress === 0 &&
        v.meters <= best;
      const command = plan.shift() ?? {
        action:
          stage === 'align'
            ? fix(v.x, gain)
            : longStep
              ? { kind: 'stride', ms: 396 }
              : walk(
                  lateral ? (v.bearingError < 0 ? 'A' : 'D') : 'W',
                  distance(v.meters) && v.meters <= 4 ? 132 : 198
                ),
      };
      const action = command.action;
      if (via === 'bearing' && action.kind !== 'look') return finish('bearing-only');
      if (via === 'clearance' && command.source !== 'review') return finish('clearance-finished');
      if (action.kind === 'look') {
        if (++turns > 32 || (turns > 12 && confirmedTurn < (turns - 4) * 2.5)) return finish('turn-limit');
        consecutiveWalks = 0;
      } else if (stage === 'direct' && !consecutiveWalks && distance(v.meters))
        best = distanceAnchor = v.meters;
      if (!allow()) break;
      if (!recent(v)) return finish('expired-evidence');
      const sent = now();
      try {
        await move(action, v);
      } catch {
        return finish('input-uncertain');
      }
      ended = now();
      stats.inputs++;
      if (action.kind === 'look') stats.turns++;
      else stats.walks++;
      if (action.kind === 'stride') stats.strides++;
      pending = { action, stage };
      previous = v;
      await report({
        event: 'input',
        stage,
        action,
        sent,
        ended,
        from: v.capturedAt,
        source: command.source ?? 'script',
        x: v.x,
        y: v.y,
        meters: v.meters,
      });
      await wait(action.kind === 'look' ? 130 : 75);
      const next = await observe('feedback');
      if (next.result) {
        return next.result;
      }
      v = next.v;
    }
    return finish(signal?.aborted ? 'cancelled' : 'route-timeout');
  } catch (e) {
    await report({ event: 'interrupted', message: String(e.message).slice(0, 140) });
    return finish('observation-error');
  }
}
