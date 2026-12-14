import { setTimeout as sleep } from 'node:timers/promises';

const maxFrameAgeMs = 15_000;
const streamDelayMs = 350;
const promptHoldMs = 650;
const stopBeforeInteractMs = 1300;
const promptFadeMs = 1800;
const targetRecoveryMs = 1500;
const authStops = ['expired', 'captcha', 'remoteLogin'];
const wealthGoals = ['wealthChest', 'wealthMachine', 'wealthDoor'];
const doorGoals = ['door', 'wealthDoor'];

export function isRoomInteractionResult(goal, view) {
  return view?.scene === 'choice' &&
    ((doorGoals.includes(goal) && ['route', 'maskLevelUp', 'miracleSelection'].includes(view.uiKind)) ||
      (goal === 'door' && view.uiKind === 'duResult') ||
      (goal === 'event' && view.uiKind === 'eventChoice') ||
      (goal === 'goldEvent' && view.uiKind === 'goldEventChoice') ||
      (goal === 'wealthChest' && view.uiKind === 'wealthChestReward') ||
      (goal === 'wealthMachine' && view.uiKind === 'wealthMachineOffer'));
}

function visibleTarget(target) {
  return target && [target.x, target.y, target.size].every(value =>
    Number.isFinite(value) && value >= 0 && value <= 1) && target.size > 0;
}

function hasMoved(previous, target) {
  if (previous.axis === 'sidestep') {
    // Strafing around a blockage should shift the landmark in the opposite
    // direction. Only then is the parallel forward step authorized.
    const shift = previous.target.x - target.x;
    return shift * previous.sign > 0.012 && Math.abs(target.x - 0.5) < 0.22;
  }
  if (previous.axis === 'horizontal') {
    return Math.abs(target.x - 0.5) < Math.abs(previous.target.x - 0.5) - 0.009;
  }
  const grew = target.size > previous.target.size + Math.max(0.0015, previous.target.size * 0.035);
  // The gym camera can bob while its measured placard remains the same size.
  if (['gym-full-frame','wealth-chest','wealth-machine'].includes(target.scaleBasis)) return grew;
  // Approaching other tall objects can move their visual centre upwards or downwards.
  return grew || Math.abs(target.y - previous.target.y) > 0.015;
}

function forwardStepMs(goal, target, continuous = false) {
  const { size } = target;
  // Wealth chests are shorter than the player. Advance conservatively as
  // the box fills the viewport and the interaction name starts to appear.
  if (goal === 'wealthChest') {
    if (size < 0.12) return 950;
    if (size < 0.14) return 650;
    return size < 0.25 ? 400 : 220;
  }
  // Door targets estimate the whole doorway; event targets cover the placard.
  if (doorGoals.includes(goal) || goal === 'wealthMachine') {
    if (continuous && doorGoals.includes(goal) && Math.abs(target.x - .5) <= .055) {
      if (size < .22) return 1150;
      if (size < .35) return 800;
      if (size < .49) return 550;
      if (size < .65) return 380;
    }
    if (size >= 0.55) return 200;
    return size >= 0.35 ? 350 : 600;
  }
  // The distant gym target is measured across its full purple frame. The
  // same heights in the single-placard layout are already at close range.
  if (target.scaleBasis === 'gym-full-frame') {
    if (continuous && goal === 'event' && Math.abs(target.x - .5) <= .055) {
      if (size < .23) return 710;
      if (size < .32) return 450;
      if (size < .38) return 290;
    }
    if (size < 0.17) return 850;
    if (size < 0.23) return 500;
    return size < 0.32 ? 275 : 150;
  }
  if (size >= 0.21) return 150;
  if (size >= 0.13) return 225;
  if (size >= 0.085) return 380;
  return 800;
}

// The blue cabinet stands in front of the Wealth exit. Near its interaction,
// a short strafe can expose the eyes on the door. Verify the cabinet moved
// sideways in the new frame before taking another step around its footprint.
function passWealthMachine(view, state, time) {
  if (state.done || view.roomKind !== 'wealth' || view.prompt === 'wealthDoor') return;
  const machine = view.blockingMachine?.kind === 'wealthMachine' && visibleTarget(view.blockingMachine)
    ? view.blockingMachine : null;
  const door = view.target?.kind === 'wealthDoor' && visibleTarget(view.target) ? view.target : null;
  if (!state.steps && (view.prompt !== 'wealthMachine' || !machine)) return;

  const settling = time - state.movedAt < 2600;
  if (state.steps && machine && state.sign * (state.lastX - machine.x) < 0.012) {
    return settling ? { waiting: 'check-machine-sidestep' } : { reason: 'machine-did-not-shift' };
  }
  const pathClear = !machine || Math.abs(machine.x - 0.5) >= Math.max(0.07, Math.min(0.22, machine.size * 0.32));
  if (door && pathClear && Math.abs(door.x - 0.5) < 0.28) {
    state.done = true;
    return { action: 'w', durationMs: Math.min(450, forwardStepMs('wealthDoor', door)), recovery: 'pass-machine' };
  }
  if (!machine) return settling ? { waiting: 'locate-wealth-exit' } : { reason: 'missing-target' };
  if (state.steps >= 4) return { reason: 'exit-still-obscured' };
  if (!state.steps) {
    // Pick the side of the visible exit or, when it is hidden, move away
    // from the cabinet's centre to reveal one side of the known doorway.
    state.sign = door && Math.abs(door.x - machine.x) > 0.025 ? Math.sign(door.x - machine.x) :
      (machine.x <= 0.5 ? 1 : -1);
  }
  state.steps++;
  state.lastX = machine.x;
  state.movedAt = time;
  return { action: state.sign > 0 ? 'd' : 'a', durationMs: 380, recovery: 'clear-machine' };
}

// inspect(jpeg, goal) reads the whole current viewport. A scene of "room"
// certifies a Divergent Universe room; x/y and the apparent target size are
// normalized to the viewport. A separately recognized prompt must name the
// requested interaction before F is allowed. No menus or choices are clicked.
export async function runUniverseNavigation({
  goal, observe, inspect, press, turn, onStep, signal, continuous = false,
  maxActions = goal === 'goldEvent' || wealthGoals.includes(goal) ? 36 : 16, now = Date.now, wait = sleep,
}) {
  if (!['door', 'event', 'goldEvent', ...wealthGoals].includes(goal) || !Number.isSafeInteger(maxActions) || maxActions < 1) {
    throw new TypeError('Provide a supported room goal and a positive action limit.');
  }
  const started = now();
  const trace = [];
  const stats = { observations: 0, actions: 0, moves: 0, turns: 0, probes: 0, detours: 0, interactions: 0, elapsedMs: 0 };
  let previous, view = null, lastCapture = -Infinity, lastInput = -Infinity;
  let quietFrames = 0, stableDoorFrames = 0, staleFrames = 0, promptSince, fadingSince;
  let missingSince, missingFrames = 0, alignmentX, roomRecoverySince;
  let lastDetourSign = 0;
  const machineBypass = { steps: 0, done: false };
  const finish = (mode, reason) => {
    stats.elapsedMs = now() - started;
    stats.inspectedFrames = trace.length;
    return { mode, reason, view, stats, trace };
  };

  while (!signal?.aborted) {
    const raw = await observe();
    const meta = raw?.observation ?? raw;
    stats.observations++;
    if ([raw?.auth, meta?.auth].some(auth => authStops.includes(auth))) return finish('stop', 'authentication');
    if (meta?.auth !== 'ready' || meta.blocker !== 'none' || meta.screenVerified === false ||
        raw?.screenVerified === false || (raw.auth !== undefined && raw.auth !== 'ready') ||
        (raw.blocker !== undefined && raw.blocker !== 'none')) return finish('agent', 'unverified-screen');
    const frame = { jpeg: raw.jpeg, capturedAt: meta.capturedAt, auth: meta.auth, blocker: meta.blocker };
    const age = now() - frame.capturedAt;
    if (frame.jpeg == null || !Number.isSafeInteger(frame.capturedAt) ||
        !Number.isFinite(age) || age < 0 || age > maxFrameAgeMs) return finish('agent', 'invalid-frame');
    if (frame.capturedAt <= lastCapture || frame.capturedAt < lastInput) {
      if (++staleFrames >= 4) return finish('agent', 'stale-frame');
      await wait(streamDelayMs);
      continue;
    }
    staleFrames = 0;
    lastCapture = frame.capturedAt;
    view = await inspect(frame.jpeg, goal);
    const entry = { capturedAt: frame.capturedAt, scene: view?.scene ?? 'unknown',
      prompt: view?.prompt ?? null, target: view?.target ?? null };
    if (view?.uiKind) entry.uiKind = view.uiKind;
    if (view?.detection) entry.detection = view.detection;
    if (goal === 'wealthDoor' && view?.blockingMachine) entry.blockingMachine = view.blockingMachine;
    trace.push(entry);
    if (onStep) await onStep(entry, frame, view);
    if (signal?.aborted) return finish('stop', 'aborted');
    // The common Occurrence heading can render before the gold event's title.
    // After F, wait for its own result; the generic page alone cannot confirm it.
    const waitingForGoldTitle = stats.interactions && goal === 'goldEvent' &&
      view?.scene === 'choice' && view.uiKind === 'eventChoice';
    if (view?.scene === 'choice' && !waitingForGoldTitle) {
      if (!stats.interactions) return finish('agent', 'choice');
      return isRoomInteractionResult(goal, view) ? finish('arrived', 'choice-after-interaction') :
        finish('agent', 'unexpected-choice-after-interaction');
    }
    if (stats.interactions) {
      if (goal === 'wealthChest' && view?.scene === 'room' && view.clearedChest === true &&
          !view.target && !view.prompt && !view.uiKind) {
        entry.clearedChest = true;
        return finish('arrived', 'chest-cleared-after-interaction');
      }
      // Cloud frames can still show the same F prompt after the input. Further
      // frames can confirm the transition, but this invocation never presses F twice.
      if (waitingForGoldTitle) entry.waiting = 'gold-event-title';
      if (++quietFrames >= 12) return finish('agent', 'unconfirmed-interaction');
      await wait(streamDelayMs);
      continue;
    }
    if (view?.scene === 'other' && (view.uiKind === 'unverifiedInteraction' ||
        (wealthGoals.includes(goal) && view.uiKind === 'unverifiedWealthInteraction'))) {
      // The F icon can fade in ahead of its text. No movement or interaction
      // while it is unreadable, and any previous name confirmation is invalid.
      promptSince = undefined;
      fadingSince ??= frame.capturedAt;
      // A close approach can conceal the chest behind the character.
      // Allow extra passive frames only after a positive sighting in DU.
      const covered = continuous && goal === 'wealthChest' && previous?.target?.kind === 'wealthChest' &&
        previous.target.size >= .15 && previous.target.size <= .34;
      const remaining = fadingSince + (covered ? 5200 : promptFadeMs) - now();
      if (remaining <= 0) return finish('agent', 'unverified-interaction');
      entry.waiting = 'read-prompt';
      await wait(Math.min(remaining, streamDelayMs));
      continue;
    }
    if (view?.scene !== 'room') {
      // A flash or camera bob can briefly obscure a HUD anchor on approach.
      // Only re-observe after a verified chest movement; never send input here.
      if (wealthGoals.includes(goal) && previous?.target.kind === goal &&
          view?.scene === 'other' && !view.uiKind) {
        roomRecoverySince ??= frame.capturedAt;
        const remaining = roomRecoverySince + 2200 - now();
        if (remaining > 0) {
          entry.waiting = 'recheck-wealth-room';
          await wait(Math.min(streamDelayMs, remaining));
          continue;
        }
      }
      return finish('agent', 'unrecognized-room');
    }
    roomRecoverySince = undefined;
    if (view.uiKind === 'lockedDoor') return finish('agent', 'locked-door');
    // Walking past the machine may keep its named F visible for several
    // steps. A distinct door target or blue cabinet must independently locate us.
    const passingMachine = goal === 'wealthDoor' && view.roomKind === 'wealth' && view.prompt === 'wealthMachine' &&
      ((view.target?.kind === goal && visibleTarget(view.target)) ||
        (view.blockingMachine?.kind === 'wealthMachine' && visibleTarget(view.blockingMachine)));
    if (view.prompt != null && view.prompt !== goal && !passingMachine) return finish('agent', 'other-prompt');
    if (fadingSince !== undefined && !view.prompt) return finish('agent', 'prompt-disappeared');
    fadingSince = undefined;
    if (stats.actions >= maxActions) return finish('agent', 'action-limit');

    const target = view.target;
    if (target?.kind && target.kind !== goal) return finish('agent', 'other-target');
    const requiredRoom = wealthGoals.includes(goal) ? 'wealth' : goal === 'goldEvent' ? 'gymOccurrence' : undefined;
    if (requiredRoom && (target || view.prompt) &&
        (view.roomKind !== requiredRoom || (target && target.kind !== goal))) {
      return finish('agent', 'unverified-target');
    }
    const bypass = goal === 'wealthDoor' && promptSince === undefined &&
      passWealthMachine(view, machineBypass, frame.capturedAt);
    if (bypass?.reason) return finish('agent', bypass.reason);
    if (bypass?.waiting) {
      entry.waiting = bypass.waiting;
      await wait(streamDelayMs);
      continue;
    }
    if (bypass?.action) {
      Object.assign(entry, bypass);
      if (bypass.recovery === 'clear-machine' && machineBypass.steps === 1) stats.detours++;
      previous = bypass.action === 'w' ? { axis: 'forward', target } : undefined;
    } else if (view.prompt === goal) {
      // A delayed cloud frame can still show the prompt from a position the
      // character has just run through. Stop moving and re-read the same label.
      promptSince ??= frame.capturedAt;
      const confirmAt = Math.max(promptSince + promptHoldMs, lastInput + stopBeforeInteractMs);
      if (frame.capturedAt < confirmAt) {
        entry.waiting = 'confirm-prompt';
        await wait(Math.max(streamDelayMs, confirmAt - frame.capturedAt));
        continue;
      }
      entry.action = 'f';
    } else {
      if (promptSince !== undefined) return finish('agent', 'prompt-disappeared');
      if (!visibleTarget(target)) {
        if (target != null) return finish('agent', 'missing-target');
        // At the Wealth spawn, the character's idle animation can fully cover
        // the chest for several seconds. Stay still while the Wealth HUD is
        // independently verified. In-flight loss gets the shorter grace time.
        const wealthEntry = !stats.actions && wealthGoals.includes(goal) && view.roomKind === 'wealth';
        missingSince ??= frame.capturedAt;
        // Running lifts the companion over the far wing until the avatar stops.
        const covered = (goal === 'wealthChest' && previous?.target?.size < .32) ||
          (continuous && goal === 'door' && ['store', 'respite'].includes(view.roomKind) && !view.prompt) ||
          (continuous && goal === 'event' && ['gymOccurrence','reward'].includes(view.roomKind) && !view.prompt);
        const remaining = missingSince + (wealthEntry ? 8000 : covered ? 5800 : targetRecoveryMs) - now();
        if (missingFrames++ >= (wealthEntry ? 24 : covered ? 14 : 3) || remaining <= 0) return finish('agent', 'missing-target');
        stableDoorFrames = 0;
        entry.waiting = 'reacquire-target';
        await wait(Math.min(streamDelayMs, remaining));
        continue;
      }
      missingSince = undefined;
      missingFrames = 0;
      if (previous && target.scaleBasis !== previous.target.scaleBasis) return finish('agent', 'target-layout-changed');
      const offset = target.x - 0.5;
      // A delayed stream can show only the beginning of an 800 ms step,
      // then jump straight through the prompt on the next step. Recheck
      // once at close range if the scale change suggests a partial frame.
      if (continuous && doorGoals.includes(goal) && previous?.axis === 'forward' &&
          !previous.checkedScale && Math.abs(offset) <= .055 && target.size >= .28 &&
          (target.size > previous.target.size * 1.42 ||
            target.size > previous.target.size && target.size < previous.target.size * 1.09)) {
        previous.checkedScale = true;
        previous.observedSize = target.size;
        entry.waiting = 'settle-forward';
        await wait(streamDelayMs);
        continue;
      }
      let sidestepSign = 0;
      // A gold frame or doorway may move only six pixels toward the centre
      // on the first strafe. Confirm the gain on two fresh observations.
      let smallAlignment = false;
      // A delayed forward step can finish during the first lateral tap.
      // Require two settled frames of the enlarged door before realigning.
      const lateAdvance = continuous && doorGoals.includes(goal) && previous?.axis === 'horizontal' &&
        target.size > previous.target.size * 1.3 && Math.abs(offset) <= .1 &&
        Math.abs(target.x - previous.target.x) < .025;
      // At arm's length the open doorway spans roughly a fifth of the
      // viewport. Wait for the end of a strafe before correcting again.
      const nearDoor = continuous && doorGoals.includes(goal) && !view.uiKind &&
        target.size >= .64 && Math.abs(offset) <= .072;
      const framedEvent = continuous && goal === 'event' && target.scaleBasis === 'gym-full-frame';
      if ((goal !== 'event' || framedEvent) && previous?.axis === 'horizontal' &&
          (lateAdvance || nearDoor && Math.abs(target.x - previous.target.x) > .012 ||
            Math.abs(previous.target.x - 0.5) - Math.abs(offset) >= 0.004)) {
        smallAlignment = alignmentX !== undefined && Math.abs(target.x - alignmentX) <= 0.003;
        alignmentX = target.x;
      } else {
        alignmentX = undefined;
      }
      if (framedEvent && alignmentX !== undefined && !smallAlignment) {
        entry.waiting = 'settle-placard';
        if (++quietFrames >= 5) return finish('agent', 'unstable-placard');
        await wait(streamDelayMs);
        continue;
      }
      // A cloud frame can show the centre crossing before a strafe ends.
      // Recheck alignment at close range before advancing past the doorway.
      if (continuous && doorGoals.includes(goal) && previous?.axis === 'horizontal' &&
          (nearDoor || target.size >= .35 && (previous.target.x - .5) * offset < 0 &&
            Math.abs(offset) >= .018 && Math.abs(offset) <= .055) &&
          !smallAlignment && alignmentX !== undefined) {
        entry.waiting = 'settle-door';
        if (++quietFrames >= 5) return finish('agent', 'unstable-door');
        await wait(streamDelayMs);
        continue;
      }
      // A 200 ms tap near an open door can yield only 2.5–3.5% growth.
      // Demand that the larger scale persists on the next distinct frame.
      const shortStep = continuous && doorGoals.includes(goal) && !view.uiKind &&
        previous?.axis === 'forward' && previous.target.size >= .55 && Math.abs(offset) <= .055 &&
        Math.abs(target.x - previous.target.x) <= .012 &&
        Math.abs(target.size - previous.observedSize) <= .004 &&
        Math.min(target.size, previous.observedSize) > previous.target.size * 1.025;
      if (previous && !smallAlignment && !shortStep && !hasMoved(previous, target)) {
        // A short keypress may only turn the character in place. Probe once
        // when the same visible open door stays directly ahead across five
        // fresh frames. Never probe for a drifting, locked or event target.
        const sameDoor = doorGoals.includes(goal) && !view.uiKind && previous.axis === 'forward' &&
          Math.abs(offset) <= 0.055 && Math.abs(target.x - previous.target.x) <= 0.012 &&
          Math.abs(target.y - previous.target.y) <= 0.012 &&
          Math.abs(target.size - previous.target.size) <= Math.max(0.002, previous.target.size * 0.025);
        stableDoorFrames = sameDoor ? stableDoorFrames + 1 : 0;
        // Allow a delayed scale change to appear during the longer gym walk.
        // Repeated observations at one size never authorize another gym step.
        const progressFrames = ['gym-full-frame', 'wealth-chest','wealth-machine'].includes(target.scaleBasis) ? 7 : 5;
        if (++quietFrames < progressFrames) {
          await wait(streamDelayMs);
          continue;
        }
        // A verified gold placard that stays centred at the same scale after
        // W can be approached from the side. Verify the lateral displacement
        // before proceeding and never move again on a missing cue.
        const knownDetour = (goal === 'goldEvent' && view.roomKind === 'gymOccurrence' &&
          target.scaleBasis === 'gym-full-frame') || (goal === 'wealthChest' && view.roomKind === 'wealth' &&
          target.scaleBasis === 'wealth-chest') || (goal === 'wealthMachine' && view.roomKind === 'wealth' &&
          target.scaleBasis === 'wealth-machine');
        const steadyTarget = knownDetour && target.kind === goal &&
          previous.axis === 'forward' && Math.abs(offset) <= 0.075 && target.size < 0.40 &&
          Math.abs(target.x - previous.target.x) < 0.018 &&
          Math.abs(target.size - previous.target.size) <= Math.max(
            goal === 'wealthChest' && target.size < .14 ? .014 : .005, previous.target.size * .045);
        if (steadyTarget && stats.detours < 2) {
          // The curved hedge can block W just after centering on a distant
          // treasure. First step back toward the open lane, away from the box.
          const away = goal === 'wealthChest' && target.size < .14 && Math.abs(offset) > .015;
          sidestepSign = lastDetourSign ? -lastDetourSign : away ? -Math.sign(offset) : (offset < -0.01 ? -1 : 1);
        } else {
          if (stats.probes || stableDoorFrames < 5) return finish('agent', 'no-progress');
          entry.probe = true;
        }
      }
      if (sidestepSign) {
        entry.action = sidestepSign > 0 ? 'd' : 'a';
        entry.durationMs = 370;
        entry.recovery = 'sidestep';
        previous = { axis: 'sidestep', sign: sidestepSign, target };
        lastDetourSign = sidestepSign;
        stats.detours++;
      } else if (previous?.axis === 'sidestep') {
        entry.action = 'w';
        entry.durationMs = Math.min(550, forwardStepMs(goal, target));
        entry.recovery = 'pass-obstacle';
        previous = { axis: 'forward', target };
      } else if (!nearDoor && Math.abs(offset) > 0.055) {
        entry.action = turn ? 'turn' : (offset < 0 ? 'a' : 'd');
        entry.direction = offset < 0 ? 'left' : 'right';
        entry.offset = Math.abs(offset);
        // At the far end of the station a 150 ms tap moves the door by only
        // a few pixels. Shorten the correction as the frame fills the view.
        const distant = continuous && (doorGoals.includes(goal) && target.size < .28 ||
          goal === 'event' && target.scaleBasis === 'gym-full-frame' && target.size < .22);
        const strafeMs = Math.min(420, distant
          ? 195 + 1850 * Math.abs(offset) : 100 + 900 * Math.abs(offset));
        const longStrafe = (goal === 'goldEvent' || wealthGoals.includes(goal)) && target.size < 0.20;
        entry.durationMs = Math.round(longStrafe ? Math.max(310, strafeMs) : strafeMs);
        previous = { axis: 'horizontal', target };
      } else {
        entry.action = 'w';
        entry.durationMs = entry.probe ? 300 : forwardStepMs(goal, target, continuous);
        previous = { axis: 'forward', target };
      }
    }
    // A slow observer, decoder or callback cannot authorize a stale input.
    if (now() - frame.capturedAt > maxFrameAgeMs) return finish('agent', 'expired-before-input');
    alignmentX = undefined;
    quietFrames = 0;
    stableDoorFrames = 0;
    stats.actions++;
    if (entry.action === 'turn') {
      stats.turns++;
      await turn(entry.direction, entry.offset);
    } else if (entry.action === 'f') {
      stats.interactions++;
      await press('f', 60);
    } else {
      stats.moves++;
      if (entry.probe) stats.probes++;
      await press(entry.action, entry.durationMs);
    }
    lastInput = now();
    await wait(streamDelayMs);
  }
  return finish('stop', 'aborted');
}
