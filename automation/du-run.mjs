import { setTimeout as pause } from 'node:timers/promises';
import { Buffer } from 'node:buffer';
import { createFrameReader } from './observe-game.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';
import { driveUniverseRoom } from './drive-universe-room.mjs';
import { inspectCombatFrame, inspectCombatRoom, runCombatEncounter } from './universe-encounter.mjs';
import { createDuObjectAssist } from './du-objects.mjs';
import { inspectDuRoom, createDuRoomInspector, readChestOutcome } from './du-room.mjs';
import { inspectDuBattle } from './du-battle.mjs';
import * as duChoice from './du-choice.mjs';
import { inspectDuBoss } from './du-boss.mjs';
import { inspectDuDialogue } from './du-dialogue.mjs';
import { inspectFreeEvent } from './du-free-event.mjs';
import { inspectDuResult } from './du-result.mjs';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';

const choices = new Set(['route', 'blessing', 'equation', 'miracle', 'curio', 'forcedDiscard', 'freeEvent']);
const notices = new Set(['maskLevelUp', 'equationInvalid', 'blessingsLost', 'curiosObtained', 'blessingEnhanced', 'eventText',
  'fragmentsObtained', 'beaconDeployed', 'waypointUpgrade', 'waypointChange', 'blessingObtained', 'equationExpanded', 'curioRepaired']);
const authStops = new Set(['expired', 'remoteLogin', 'captcha']);
const narrativeEvents = new Set(['sailing', 'shopping', 'jim', 'wax', 'ocean', 'paint', 'dance', 'dash',
  'duel', 'mirror', 'bargain', 'flea', 'life', 'meal', 'cake']);
// Each cue identifies a distinct pose. Never chain movements on elapsed
// time: a subsequent step requires two fresh sightings of another pose.
const stairs = new Map([
  ['gardenWall', { op: 'retreat', durationMs: 620 }],
  ['gardenFoot', { op: 'approach', durationMs: 1200 }],
  ['gardenBack', { op: 'strafe', durationMs: 1200 }],
  ['gardenTop', { op: 'strafe', durationMs: 1150, key: 'd' }],
]);
const shifts = new Map([
  ['occurrence:avenue-right', ['d', 1040]],
  ['occurrence:wax-right', ['d', 620]],
  ['occurrence:avenue-left', ['a', 1110]],
  ['occurrence:red-right', ['d', 480]],
  ['occurrence:night-right', ['d', 1080]],
  ['occurrence:choices-right', ['d', 1140]],
  ['occurrence:choices-back', ['a', 700]],
  ['occurrence:choices-exit', ['a', 1080]],
  ['reward:theatre', ['a', 1020]],
  ['reward:mall-right', ['d', 1390]],
  ['reward:garden-left', ['a', 1390]],
  ['reward:garden-return', ['d', 1050]],
]);

// Selection can reveal a previously unreadable title. Never accept two
// different known names. The selected card additionally needs matching
// title lettering across the entire draw and a path-only -> named upgrade.
function sameFreeDraw(selected, view, sameCards) {
  const source = view.drawSource ?? view.victorySource;
  if (!selected.draw || view.kind !== 'blessing' || view.action !== 'confirm' ||
      !source || source !== selected.source || !view.victory &&
        !['abilityTreeBonus', 'trotterBonus', 'bonusAfterVictory', 'duel:fair', 'flea:tail', 'meal:stew'].includes(source) ||
      view.candidates?.length !== 3 || selected.draw.length !== 3 ||
      !selected.cardPrints || !view.cardPrints) return false;
  let changed = false;
  for (const [i, before] of selected.draw.entries()) {
    const after = view.candidates[i];
    if (!after || before.id !== after.id || !before.path || before.path !== after.path ||
        !before.stars || before.stars !== after.stars) return false;
    if (before.name === after.name) continue;
    if (!!before.pathOnly === !!after.pathOnly) return false;
    if (before.id === selected.pick && (!before.pathOnly ||
        !sameCards?.(selected.titlePrints, view.titlePrints, 3))) return false;
    changed = true;
  }
  return changed;
}

export function inspectDuScreen(rgba, state, detectors = {}) {
  const canvas = makeUniverseCanvas(rgba);
  if (!canvas) return null;
  if (state?.index === 13) {
    const result = inspectDuResult(rgba, canvas);
    if (result) return result;
  }
  const battle = (detectors.inspectDuBattle ?? inspectDuBattle)(rgba, canvas,
    { index: state?.index, preferredPaths: state?.preferredPaths, preferredDomain: state?.preferredDomain,
      freeMiracleRerolls: state?.freeMiracleRerolls });
  if (state?.index === 13) {
    // No route cards or events on the verified final-boss path. Do not
    // mistake a cut-in for a selectable card or advance an unknown notice.
    if (battle?.kind === 'dismiss' && battle.phase === 'curioRepaired' && battle.signature === 'repaired-pouch') {
      return battle;
    }
    if (battle) return battle.kind === 'battle' ? battle : { kind: 'review', phase: 'final-interruption' };
  } else {
    if (battle && battle.phase !== 'blessing' && battle.phase !== 'unknownNotice') return battle.choice ?? battle;
    const event = inspectFreeEvent(canvas, state);
    if (event) return event;
    const choice = (detectors.inspectDuChoice ?? duChoice.inspectDuChoice)(rgba, state, canvas);
    if (choice || battle) return choice ?? battle;
    const dialogue = inspectDuDialogue(rgba, canvas);
    if (dialogue) return dialogue;
  }
  const room = (detectors.inspectDuRoom ?? inspectDuRoom)(rgba, canvas);
  if (['boss', 'elite'].includes(room?.roomKind)) room.boss = (detectors.inspectDuBoss ?? inspectDuBoss)(rgba, canvas, room);
  if (room?.boss?.dormantDoor && room.door) return { ...room, door: null };
  return room;
}

// A route confirmation is an intention. Credit a room only after two
// sightings of the next numbered room and the corresponding destination.
export function createDuProgress({ version, startIndex, maxRooms = 3, chestOpened = false, state = {},
  verifiedFleaMarketDraws, verifiedMealDraws, verifiedEliteGift, verifiedBossGift, strategyMode = 'hybrid', fromEntry = false }, sameCards = duChoice.sameDuCards) {
  if (![startIndex, maxRooms].every(n => Number.isInteger(n) && n >= 1 && n <= 13)) {
    throw new RangeError('请按当前存档核实起始域编号和连续测试上限。');
  }
  let index = startIndex, nextDomain, selected, committed, prev, lastPoint, seen = 0;
  let lastNotice, fought = false, bypass, pending, enteredDoor = false;
  let previousPrints, dismissedPrints, fragmentArrival = false;
  if (!['hybrid', 'agent', 'default'].includes(strategyMode)) throw new TypeError('Unknown DU strategy mode');
  const strategy = { ...state, gameVersion: version ?? '4.7', paths: { ...state.paths } };
  if (strategyMode === 'default') {
    strategy.preferredDomain ??= 'combat';
    strategy.domainOrder ??= ['store', 'combat', 'wealth', 'reward', 'blank', 'occurrence', 'aberration'];
    strategy.freeBlessingTie ??= 'first';
    strategy.preferredBlessingRoles ??= ['damage', 'buff', 'debuff', 'defense'];
  }
  // Manual handoff on the first screen of a confirmed free reward only.
  // This flag never grants an extra blessing or authorizes an exchange.
  let resumeBossGift = !fromEntry && verifiedBossGift === true && [4, 9].includes(startIndex);
  let resumeEliteGift = !fromEntry && verifiedEliteGift === true && [2, 3, 5, 6, 7, 8, 10, 11].includes(startIndex);
  let freeBlessing = false, eliteGift = false, windowObtained;
  let fruitStage, duel, passTarget;
  // An explicit handoff on the already purchased Pom-Pom's Tail reward.
  // Only this invocation can consume those draws. No exchange action here.
  let fleaDraws = !fromEntry && startIndex < 13 && [1, 2, 3].includes(verifiedFleaMarketDraws)
    ? verifiedFleaMarketDraws : 0;
  const fleaUsed = new Set();
  let mealDraws = !fromEntry && !fleaDraws && startIndex < 13 && strategy.autoFreeEvents === true &&
    [1, 2].includes(verifiedMealDraws) ? verifiedMealDraws : 0;
  const mealUsed = new Set();
  let lastReshuffle, refreshedRoute;
  const scoringState = () => ({ ...strategy, index, freeBlessing, eliteGift: eliteGift || resumeEliteGift,
    routeRefreshed: !!refreshedRoute, resumeEliteGift, resumeBossGift, windowObtained, fleaDraws, mealDraws,
    duelDraws: duel?.sightings >= 2 ? duel.left : 0,
    fruitDraw: fruitStage === 'draw', paths: { ...strategy.paths } });
  function applyConfirmedChoice() {
    if (!pending) return;
    const { kind, pick } = pending;
    pending = undefined;
    if (kind === 'equation') {
      if (!pick.requirementsMet) strategy.equation = pick.name;
      const [a, b] = pick.progress ?? [];
      if (pick.paths?.length === 2 && a && b) {
        strategy.paths[pick.paths[0]] = a.count;
        strategy.paths[pick.paths[1]] = b.count;
      }
      if (pick.name === 'The Wellerman' && a?.required === 4 && b?.required === 2) {
        strategy.paths.elation = a.count;
        strategy.paths.hunt = b.count;
      }
      if (pick.name === 'Starlight Bandits' && a?.required === 6 && b?.required === 4) {
        strategy.paths.elation = a.count;
        strategy.paths.hunt = b.count;
      }
    }
    if (kind === 'blessing' && Number.isSafeInteger(strategy.paths[pick.path])) strategy.paths[pick.path]++;
  }
  const completed = [];
  const bossSteps = new Set();
  const dialogueSteps = new Set();
  function snapshot() { return { index, completed: [...completed], nextDomain, chestOpened }; }
  function decide(view) {
    const wait = reason => ({ op: 'wait', reason });
    const review = reason => ({ op: 'review', reason });
    const stamp = JSON.stringify([view?.kind, view?.phase, view?.index, view?.roomKind, view?.signature, view?.amount,
      view?.action, view?.pick, view?.selected, view?.prompt, !!view?.chest, !!view?.door,
      view?.boss?.phase, view?.boss?.action, view?.boss?.fixedEntry, view?.event?.kind, !!view?.blockingMachine, !!view?.doorOccluded,
      view?.roomKind === 'reward' && view?.detection?.recovered === 'event', view?.event?.variant, view?.event?.title,
      view?.remainingFrame, view?.stair, view?.freeRerolls, view?.blockingMachine?.bypass]);
    // The same slot can be at .73494 and .73506 after scaling the JPEG.
    // Bound physical drift instead of comparing rounded screen coordinates.
    const point = view?.at ?? view?.boss?.at;
    const aligned = !lastPoint && !point || Array.isArray(lastPoint) && Array.isArray(point) &&
      point.length === 2 && point.every((n, i) => Math.abs(n - lastPoint[i]) <= .004);
    const prints = view?.noticePrints;
    const sameNotice = !previousPrints && !prints ||
      previousPrints && prints && sameCards?.(previousPrints, prints, prints.length);
    seen = stamp === prev && aligned && sameNotice ? seen + 1 : 1;
    previousPrints = prints;
    lastPoint = point;
    prev = stamp;
    // A new 75-fragment receipt may look identical to the one just closed.
    // Require the distinct entrance animation AND two settled close prompts.
    // Break the chain on any intervening unknown frame. Three triggers max.
    if (view?.kind === 'review' && view.phase === 'fragmentArrival' && [35, 75].includes(view.amount)) {
      fragmentArrival = !selected && lastNotice?.phase === 'fragmentsObtained' &&
        lastNotice.amount === 75 && (view.amount === 35 || lastNotice.count < 3) && view.amount;
      return wait('notice-transition');
    }
    if (view?.kind !== 'dismiss' || view.phase !== 'fragmentsObtained' || view.amount !== fragmentArrival) fragmentArrival = false;
    if (!view) return wait('transition');
    if (completed.length >= maxRooms) return { op: 'done' };
    if (view.kind === 'forcedDiscard' &&
        (!windowObtained || view.obtained !== windowObtained || !view.cardPrints)) return review('unverified-exchange');
    if (view.kind !== 'curio') resumeEliteGift = resumeBossGift = false;
    if (mealDraws && view.kind !== 'blessing' && view.signature !== 'meal:stew' &&
        (seen >= 2 || view.kind === 'battle')) mealDraws = 0;
    if (fleaDraws && view.kind !== 'blessing' && (seen >= 2 || view.kind === 'battle')) fleaDraws = 0;
    if (view.kind === 'battle' && (view.autoBattle === true || ['locked', 'cutIn'].includes(view.phase))) {
      if (duel && view.autoBattle === true && !selected && !nextDomain) duel.sightings++;
      return wait('battle-in-progress');
    }
    if (seen < 2) return wait('stabilizing');
    const mandatoryRoute = view.kind === 'route' && view.forced === true && view.candidates?.length === 1 &&
      view.candidates[0].domain === ({ 3: 'boss', 8: 'boss', 11: 'respite', 12: 'boss' })[index] &&
      !!view.candidates[0].domain;
    if (strategyMode === 'agent' && (choices.has(view.kind) && !mandatoryRoute ||
        view.kind === 'passTarget' || view.kind === 'dialogue')) return review('strategy-requested');
    if (view.kind === 'passTarget') {
      if (!passTarget || selected || nextDomain || !view.at) return review('unverified-pass-target');
      if (passTarget.upgrade && view.signature === 'combat:1+2' && view.action === 'select') {
        passTarget = { signature: view.signature, action: 'select' };
      }
      if (view.signature === 'beacon:elite2' && view.action === 'select' &&
          passTarget.signature === 'beacon:combat5' && passTarget.action === 'select' &&
          Array.isArray(strategy.domainOrder) && strategy.domainOrder.includes('elite')) {
        passTarget = { signature: view.signature, action: 'select' };
      }
      if (view.signature !== passTarget.signature) return review('unverified-pass-target');
      if (view.action !== passTarget.action) return wait('pass-selection-transition');
      passTarget = view.action === 'select' ? { ...passTarget, action: 'confirm' } : undefined;
      return { op: 'click', what: view.signature, action: view.action, at: view.at };
    }
    if (view.kind !== 'miracle' || view.signature !== committed) passTarget = undefined;
    if (duel && view.kind !== 'blessing' &&
        !(view.kind === 'dismiss' && view.phase === 'eventText' && view.signature === 'duel:continue') &&
        view.signature !== 'duel:fair') duel = undefined;
    if (view.kind === 'duResult') {
      if (index !== 13 || view.index !== 13 || view.phase !== 'success' ||
          !['cyclical:13/13', 'ordinary:13/13'].includes(view.signature) || nextDomain || selected) return review('unexpected-result');
      if (!enteredDoor) return { op: 'done', reason: 'already-complete' };
      if (!completed.includes(13)) completed.push(13);
      return { op: 'done', reason: 'du-success' };
    }
    if (view.kind === 'dialogue' && !selected && !nextDomain && (
        view.phase === 'timeBank' && /^timeBank:[1-6]$/.test(view.signature) ||
        strategy.autoFreeEvents === true && (narrativeEvents.has(view.phase) && view.signature === view.phase + ':options' ||
          view.phase === 'shopping' && view.signature === 'shopping:glory'))) {
      const key = index + '-' + view.signature;
      if (dialogueSteps.has(key)) return wait('dialogue-transition');
      dialogueSteps.add(key);
      return { op: 'click', what: view.signature, at: view.at };
    }
    const newReward = view.kind === pending?.kind && view.action === 'select' &&
      view.signature !== committed && !view.selected;
    if (pending && (view.kind !== pending.kind || newReward) &&
        (view.kind === 'room' && view.index === index || view.kind === 'dismiss' && notices.has(view.phase) ||
         choices.has(view.kind) && view.signature)) {
      applyConfirmedChoice();
      if (choices.has(view.kind)) {
        prev = undefined;
        return wait('rescore');
      }
    }
    if (view.kind === 'dismiss' && notices.has(view.phase) && !selected) {
      if (view.phase === 'eventText' && (nextDomain || !prints ||
          !Array.from(narrativeEvents).some(name => view.signature === name + ':continue') ||
          strategy.autoFreeEvents !== true)) return review('unverified-text');
      const notice = { phase: view.phase, signature: view.signature, amount: view.amount,
        count: fragmentArrival ? lastNotice.count + 1 : 1 };
      fragmentArrival = false;
      // The title may only decode at one width. Do not dismiss the same
      // expansion again when a named reading replaces a generic one.
      if (notice.count === 1 && lastNotice?.phase === notice.phase && (lastNotice.signature === notice.signature ||
          notice.phase === 'equationExpanded' &&
          [lastNotice.signature, notice.signature].includes('expanded:standalone'))) {
        // Two different cards can share a large part of the effect text.
        // All regions must be stable. At least two must differ from the
        // dismissed card, e.g. the path icon and title of a free blessing.
        if (!prints || !dismissedPrints || prints.length !== dismissedPrints.length ||
            !sameCards?.(dismissedPrints, dismissedPrints, prints.length) ||
            prints.filter((p, i) => !sameCards([p, p], [dismissedPrints[i], dismissedPrints[i]], 2)).length < 2) {
          return wait('notice-transition');
        }
      }
      lastNotice = notice;
      if (fruitStage) fruitStage = fruitStage === 'receipt' && view.phase === 'fragmentsObtained' ? 'draw' : undefined;
      dismissedPrints = prints;
      if (view.phase === 'equationExpanded' && view.name === strategy.equation) {
        strategy.equation = undefined;
      }
      if (['blessingsLost', 'blessingObtained'].includes(view.phase)) strategy.paths = {};
      if (view.phase === 'equationExpanded' && view.confirmedPaths) {
        Object.assign(strategy.paths, view.confirmedPaths);
      }
      return { op: 'click', what: view.phase, pick: view.name, at: view.at };
    }
    if (view.kind === 'room') {
      if (!view.roomKind || !view.index) return wait('room-header');
      if (selected) return review('selection-not-confirmed');
      if (nextDomain) {
        if (view.index === index) return wait('route-transition');
        if (view.index !== index + 1 || view.roomKind !== nextDomain) return review('destination-mismatch');
        completed.push(index);
        index = view.index;
        nextDomain = undefined;
        bypass = refreshedRoute = undefined;
        chestOpened = fought = enteredDoor = freeBlessing = eliteGift = false;
        if (completed.length >= maxRooms) return { op: 'done' };
      }
      if (view.index !== index) return review('unexpected-room');
      if (enteredDoor) return wait('await-door-result');
      windowObtained = undefined;
      fruitStage = undefined;
      freeBlessing = eliteGift = false;
      committed = lastNotice = undefined;
      if (index === 13 && view.roomKind !== 'boss') return review('unexpected-final-room');
      if (view.roomKind === 'reward' && stairs.has(view.stair) &&
          (['gardenBack', 'gardenTop'].includes(view.stair) ? !view.door : view.door?.kind === 'door') &&
          !view.event && !view.prompt && !view.chest) {
        const key = index + '-' + view.stair;
        if (dialogueSteps.has(key)) return wait('stair-transition');
        dialogueSteps.add(key);
        return { ...stairs.get(view.stair) };
      }
      if (view.roomKind === 'reward' && !view.prompt &&
          (dialogueSteps.has(index + '-gardenBack') || dialogueSteps.has(index + '-garden-return')) &&
          !dialogueSteps.has(index + '-gardenFoot')) return wait('locate-stairs');
      const shift = shifts.get(view.roomKind + ':' + view.remainingFrame);
      if (shift && !view.event && !view.prompt && !view.door && !view.chest) {
        const key = index + '-' + view.remainingFrame;
        if (dialogueSteps.has(key)) return wait('frame-transition');
        dialogueSteps.add(key);
        return { op: 'strafe', durationMs: shift[1], ...(shift[0] === 'd' ? { key: 'd' } : {}) };
      }
      if (view.roomKind === 'wealth' && !chestOpened) {
        return view.chest || view.prompt === 'wealthChest' ? { op: 'navigate', goal: 'wealthChest' } : wait('locate-chest');
      }
      const edge = view.blockingMachine?.bypass === 'edge' && view.doorOccluded &&
        view.blockingMachine.x < .36 && view.blockingMachine.size > .5 && !view.door;
      const justPassed = bypass?.alongside && view.door?.kind === 'door' &&
        view.door.size > .30 && view.door.size < .36 && view.door.x > .41 && view.door.x < .46;
      if (view.roomKind === 'wealth' && !view.chest && !view.prompt && (edge || justPassed)) {
        if (bypass?.edge) return wait('machine-shift');
        bypass = { passed: true, edge: true };
        return { op: 'approach', durationMs: 800 };
      }
      if (view.roomKind === 'wealth' && view.blockingMachine?.bypass === 'alongside' &&
          !view.prompt && !view.door && view.doorOccluded && !view.chest &&
          view.blockingMachine.x < .43 && view.blockingMachine.size > .28) {
        if (bypass?.alongside) return wait('machine-shift');
        bypass = { passed: true, alongside: true };
        return { op: 'approach', durationMs: 1200 };
      }
      // The blue cabinet moves out of the doorway before it moves out
      // of our path. Pass its right edge before steering back to the gate.
      if (view.roomKind === 'wealth' && bypass?.right && !view.prompt) {
        const d = view.door;
        if (d?.kind !== 'door' || !(d.x > .31 && d.x < .46 && d.size > .13 && d.size < .24) ||
            view.blockingMachine && !(view.blockingMachine.x < .4 &&
              bypass.x - view.blockingMachine.x >= .04)) return wait('machine-shift');
        bypass = { passed: true };
        return { op: 'approach', durationMs: 1050 };
      }
      if (view.roomKind === 'wealth' && !view.prompt && view.blockingMachine?.kind === 'wealthMachine' &&
          (view.doorOccluded || bypass)) {
        const { x, size } = view.blockingMachine;
        if (!(x > .14 && x < .86 && size > .08 && size < .9)) return review('machine-geometry');
        if (view.blockingMachine.bypass === 'central' && view.doorOccluded && !view.door &&
            x >= .49 && x <= .52 && size > .20 && size < .25) {
          if (bypass) return wait('machine-shift');
          bypass = { x, steps: 1, right: true };
          return { op: 'strafe', key: 'd', durationMs: 910 };
        }
        if (view.blockingMachine.bypass === 'right' && view.doorOccluded && x < .49 && !view.door) {
          if (bypass) return wait('machine-shift');
          bypass = { x, steps: 1, right: true };
          return { op: 'strafe', key: 'd', durationMs: x < .45 ? 510 : 680 };
        }
        if (bypass?.passed) return wait('machine-shift');
        if (bypass && x - bypass.x < .015) return wait('machine-shift');
        if (bypass && x > .60 && view.door) {
          bypass = undefined;
          return { op: 'approach', durationMs: 540 };
        }
        if (bypass?.steps >= 3) return review('exit-obscured');
        bypass = { x, steps: (bypass?.steps ?? 0) + 1 };
        return { op: 'strafe', durationMs: 380 };
      }
      // In the last room the large boss silhouette sometimes matches a portal.
      const finalExit = index === 13 && view.roomKind === 'boss' && view.boss?.index === index &&
        view.boss.phase === 'exit' && view.boss.action === 'door' && view.door?.kind === 'door' && !view.prompt;
      if (finalExit || (index < 13 && (view.door || view.prompt === 'door'))) {
        return { op: 'navigate', goal: view.roomKind === 'wealth' ? 'wealthDoor' : 'door' };
      }
      const paired = view.event?.entrance === 'pair' && view.event.close === true &&
        ['purple', 'green', 'flame'].includes(view.event.variant) && view.prompt === 'event' &&
        view.event.size >= .27 && Math.abs(view.event.x - .5) <= .12;
      const verifiedReward = view.roomKind === 'reward' && view.event?.kind === 'event' && (paired ||
        (view.detection?.recovered === 'event' || view.event.entrance === 'hotel' &&
          ['moon', 'theatre'].includes(view.event.variant)) && (!view.prompt ||
            view.prompt === 'event' && view.event.variant === 'moon' && view.event.title === 'Sailing in the Nether Realm'));
      if ((['occurrence', 'aberration'].includes(view.roomKind) || verifiedReward) && ['event', 'goldEvent'].includes(view.event?.kind) &&
          (!view.prompt || view.prompt === view.event.kind || view.prompt === 'event')) {
        return { op: 'navigate', goal: view.event.kind };
      }
      if (view.roomKind === 'combat' && !fought && !view.prompt) return { op: 'encounter' };
      if (['boss', 'elite'].includes(view.roomKind) && view.boss?.index === index && !view.prompt && !fought) {
        const boss = view.boss, key = index + '-' + boss.phase;
        if (bossSteps.has(key)) {
          // A cloud keypress can be dropped on the first frame of a room.
          // Retry only a confirmed fixed spawn, never an attack or a later phase.
          if (boss.fixedEntry === true && boss.phase === 'entry' && seen >= 5 &&
              boss.action === 'forward' && boss.key === 'w' && !bossSteps.has(key + '-retry') &&
              !Array.from(bossSteps).some(step => step.startsWith(index + '-') && step !== key)) {
            bossSteps.add(key + '-retry');
            return { op: 'approach', durationMs: 850, recovery: 'retry-fixed-entry' };
          }
          return wait('boss-transition');
        }
        bossSteps.add(key);
        if (boss.action === 'forward' && boss.key === 'w' && Number.isInteger(boss.durationMs) &&
            boss.durationMs > 0 && boss.durationMs <= 1200) return { op: 'approach', durationMs: boss.durationMs };
        if (boss.action === 'strafe' && boss.key === 'a' && Number.isInteger(boss.durationMs) &&
            boss.durationMs >= 100 && boss.durationMs <= 450) return { op: 'strafe', durationMs: boss.durationMs };
        if (boss.action === 'attack') {
          fought = true;
          return { op: 'click', what: 'boss', at: boss.at };
        }
      }
      return wait('locate-exit-or-encounter');
    }
    if (view.kind === 'route' && refreshedRoute && refreshedRoute === view.signature && !view.selected) {
      return wait('route-redraw-transition');
    }
    if (view.kind === 'route' && view.action === 'redraw') {
      if (strategy.freeRouteRedraw !== true || selected || view.selected || view.pick || nextDomain ||
          refreshedRoute || !view.at || !view.signature || view.freeRerolls !== 4 ||
          ![1, 2, 4, 5, 6, 7, 9, 10].includes(index) || !sameCards?.(prints, prints, 3) ||
          view.candidates?.length !== 3 || view.candidates.some(c =>
            !c.domain || !Number.isFinite(c.score) || !c.blocked && ['store', 'combat', 'wealth'].includes(c.domain))) {
        return review('unverified-route-redraw');
      }
      refreshedRoute = view.signature;
      return { op: 'click', what: 'route', action: 'redraw', at: view.at };
    }
    if (view.kind === 'miracle' && view.action === 'reshuffle') {
      if (strategy.freeMiracleRerolls !== true || selected || view.selected || view.pick || nextDomain ||
          !view.at || !view.signature || ![2, 3].includes(view.freeRerolls) ||
          !prints || !sameCards?.(prints, prints, 3)) return review('unverified-reshuffle');
      if (lastReshuffle && (view.freeRerolls !== lastReshuffle.count - 1 ||
          sameCards?.(lastReshuffle.prints, prints, 3))) return wait('reshuffle-transition');
      lastReshuffle = { count: view.freeRerolls, prints };
      return { op: 'click', what: 'miracle', action: 'reshuffle', at: view.at };
    }
    if (!choices.has(view.kind) || !view.signature || !view.pick) return wait(view.reason ?? view.phase ?? 'unverified');
    if (view.kind === 'freeEvent' && (strategy.autoFreeEvents !== true || !view.cardPrints || nextDomain ||
        !(view.signature === 'sailing:five' && view.pick === 'build' ||
          view.signature === 'jim:collection' && view.pick === 'collection' ||
          view.signature === 'duel:fair' && view.pick === 'fair' ||
          view.signature === 'meal:stew' && view.pick === 'stew' ||
          view.signature === 'cake:fight' && view.pick === 'fight' ||
          view.signature === 'life:correct' && view.pick === 'correct' && strategy.skipOptionalRisks === true ||
          ['mirror:leave', 'dance:leave'].includes(view.signature) && view.pick === 'leave' && strategy.skipOptionalRisks === true ||
          view.signature === 'wax:prayer' && view.pick === 'prayer' ||
          view.signature === 'shopping:fruit' && view.pick === 'fruit'))) return review('unverified-event');
    if (view.signature === 'shopping:eye' && (strategy.autoFreeEvents !== true || strategy.noRewrite !== true ||
        view.kind !== 'curio' || fruitStage !== 'draw' || view.pick !== 'middle' ||
        !view.cardPrints || nextDomain)) return review('unverified-curio');
    if (view.action === 'select' && selected) return wait('select-transition');
    if (committed === view.signature) return wait('choice-transition');
    if (view.drawSource === 'meal:stew' && (!mealDraws || nextDomain || view.kind !== 'blessing' ||
        !view.cardPrints || view.candidates.length !== 3 || mealUsed.has(view.signature) ||
        !view.candidates.every(c => [1, 2].includes(c.stars)))) return review('unverified-meal-reward');
    if (view.drawSource === 'flea:tail' && (!fleaDraws || nextDomain || view.kind !== 'blessing' ||
        !view.cardPrints || view.candidates.length !== 3 ||
        !view.candidates.every(c => c.stars === 3) || fleaUsed.has(view.signature))) {
      return review('unverified-flea-reward');
    }
    if (view.kind === 'blessing' && view.duelReward &&
        (!duel || duel.left <= 0 || duel.sightings < 2 || nextDomain ||
         duel.previous === view.signature || !view.cardPrints ||
         view.candidates.length !== 3 || !view.candidates.every(c => [1, 2].includes(c.stars)))) {
      return review('unverified-duel-reward');
    }
    if (nextDomain && view.kind === 'route') return review('route-not-verified');
    if (selected && (selected.pick !== view.pick ||
        selected.signature !== view.signature && !sameFreeDraw(selected, view, sameCards))) {
      return review('changed-selection');
    }
    const pick = view.candidates.find(c => c.id === view.pick);
    if (!pick || pick.blocked || !Number.isFinite(pick.score) || view.candidates.some(c => c !== pick &&
        (!Number.isFinite(c.score) || c.score >= pick.score))) return review('ambiguous-score');
    if (view.action === 'select' && !selected && !view.selected) {
      selected = { signature: view.signature, pick: view.pick, cardPrints: view.cardPrints,
        source: view.drawSource ?? view.victorySource, titlePrints: view.titlePrints,
        draw: view.kind === 'blessing' ? view.candidates.map(c => ({ ...c })) : null };
    } else if (view.action === 'confirm' && selected && view.selected === selected.pick) {
      if ((selected.cardPrints || view.cardPrints) &&
          (!selected.cardPrints || !view.cardPrints || !sameCards?.(selected.cardPrints, view.cardPrints,
            view.kind === 'forcedDiscard' ? view.candidates.length : 3))) {
        return review('changed-cards');
      }
      if (view.kind === 'route') {
        if (!pick.domain) return review('unknown-destination');
        nextDomain = pick.domain;
      }
      if (view.kind === 'miracle' && strategy.preferredDomain === 'combat') {
        if (pick.name === 'Designated Combat +2') passTarget = { signature: 'combat:2+2', action: 'confirm', upgrade: true };
        if (pick.name === 'Beacon on one designated domain') passTarget = { signature: 'beacon:combat5', action: 'select' };
      }
      if (view.kind === 'miracle') lastReshuffle = undefined;
      if (['equation', 'blessing'].includes(view.kind)) pending = { kind: view.kind, pick };
      if (view.kind === 'freeEvent' && view.signature === 'meal:stew') {
        mealDraws = 2;
        mealUsed.clear();
      } else if (view.drawSource === 'meal:stew') {
        mealUsed.add(view.signature);
        mealDraws--;
      } else mealDraws = 0;
      if (view.drawSource === 'flea:tail') {
        fleaUsed.add(view.signature);
        fleaDraws--;
      } else fleaDraws = 0;
      if (view.kind === 'freeEvent' && view.signature === 'duel:fair') {
        duel = { left: 2, sightings: 0 };
      } else if (duel && view.kind === 'blessing') {
        if (view.duelReward && --duel.left > 0) duel.previous = view.signature;
        else duel = undefined;
      }
      resumeEliteGift = resumeBossGift = false;
      eliteGift = view.kind === 'blessing' && view.victory === true && view.victorySource === 'elite';
      freeBlessing = (view.kind === 'blessing' && view.victory === true) ||
        (freeBlessing && view.kind === 'curio' && view.windowDraw === false);
      windowObtained = view.kind === 'curio' && view.windowDraw && strategy.autoWindow === true
        ? pick.name : undefined;
      committed = view.signature;
      fruitStage = view.kind === 'freeEvent' && committed === 'shopping:fruit' ? 'receipt' : undefined;
      lastNotice = undefined;
      selected = undefined;
    } else return wait('verify-selection');
    return { op: 'click', what: view.kind, action: view.action, pick: pick.name, at: view.at };
  }
  function arrived(goal) {
    if (goal === 'wealthChest') chestOpened = true;
    if (goal === 'encounter') fought = true;
    if (goal === 'door' || goal === 'wealthDoor') enteredDoor = true;
    prev = undefined;
  }
  return { decide, snapshot, arrived, scoringState, encounterStarted: () => fought };
}

// Only slow down the sampler during an already observed battle animation.
// A newly recognized menu, room or prompt returns to fast confirmation.
export function duPollDelay(reason, watchingBattle, idleMs) {
  if (reason === 'battle-in-progress') return 1100;
  if (reason === 'transition' && watchingBattle && idleMs >= 0 && idleMs < 18000) return 800;
  return 265;
}

// Report the last observed boundary separately from the count of complete
// rooms. A strategy handoff never upgrades a partial room to a full one.
export function duHandoff(view, reason, index, mode = 'agent') {
  const screen = view?.kind ?? null;
  const phase = view?.phase ?? view?.roomKind ?? null;
  let kind = 'unknown';
  if (mode === 'stop') kind = 'safety';
  else if (['run-limit', 'aborted'].includes(reason)) kind = 'limit';
  else if (['unexpected-room', 'unexpected-final-room', 'destination-mismatch', 'route-not-verified',
      'unexpected-result', 'unverified-frame', 'expired-frame', 'stale-input', 'invalid-coordinates'].includes(reason)) kind = 'verification';
  else if (choices.has(screen) || ['dialogue', 'passTarget'].includes(screen) ||
      reason === 'event-choice') kind = 'strategy';
  else if (screen === 'dismiss' || ['unknownNotice', 'fragmentArrival'].includes(phase)) kind = 'receipt';
  else if (screen === 'battle' || screen === 'room' &&
      ['boss', 'combat', 'elite'].includes(phase) && !view.door && !view.prompt) kind = 'battle';
  else if (screen === 'room') kind = 'navigation';
  return { kind, screen, phase, index, reason };
}

export async function runDuRooms(tab, options, detectors = {}) {
  const { sessionId, cycleId, observe, record, signal, onFrame, timeoutMs = 150000,
    afterInputAt, now = Date.now, wait: sleep = pause } = options;
  if (!['4.7', '4.8'].includes(options.version) || options.expansion !== 'arcadian_chronicles' ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) {
    throw new TypeError('请核对版本、乐园漫记主题及测试时限。');
  }
  const progress = createDuProgress(options, detectors.sameDuCards);
  const objects = options.detectObjects && createDuObjectAssist(options.detectObjects);
  const start = now(), trace = [], visited = new Set();
  // Disjoint wall time buckets. Input includes the browser's post-action AX
  // refresh. Decode, classification, callbacks and disk I/O go in otherMs.
  const timing = { observeMs: 0, inputMs: 0, waitMs: 0 };
  const rooms = [];
  let roomStart = start;
  let stableGraceUsed = false;
  let passiveRoom, lastView;
  async function measure(key, fn) {
    const t = now();
    try { return await fn(); } finally { timing[key] += now() - t; }
  }
  const wait = (...args) => measure('waitMs', () => sleep(...args));
  let lastInput = afterInputAt ?? -Infinity, count = 0, latest, blocked, actions = 0;
  const expired = () => signal?.aborted || now() - start >= timeoutMs || actions >= 90;
  function finish(mode, reason) {
    const elapsedMs = now() - start;
    const otherMs = elapsedMs - timing.observeMs - timing.inputMs - timing.waitMs;
    const snapshot = progress.snapshot();
    return { mode, reason, ...snapshot, trace,
      ...(mode === 'done' ? {} : { handoff: duHandoff(lastView, reason, snapshot.index, mode) }),
      stats: { observations: count, actions, elapsedMs, timing: { ...timing, otherMs },
        ...(objects ? { detector: objects.stats } : {}),
        rooms, fullRooms: rooms.filter(r => r.fromEntry).map(r => r.index) } };
  }
  let preferredWidth = 1200;
  async function fresh() {
    if (expired()) throw Error('run-limit');
    const frame = await measure('observeMs', () => observe({ preferredWidth }));
    const m = frame?.observation;
    count++;
    if (authStops.has(m?.auth)) { blocked = true; throw Error('authentication'); }
    if (m?.sessionId !== sessionId || m?.cycleId !== cycleId || m.auth !== 'ready' || m.blocker !== 'none' ||
        m.screenVerified === false || m.coordinateSpace !== 'tab-click' || !frame.jpeg ||
        !Number.isSafeInteger(m.capturedAt) || m.capturedAt <= Math.max(lastInput, latest?.observation.capturedAt ?? -Infinity) ||
        now() - m.capturedAt > 15000 || now() < m.capturedAt ||
        ![m.width, m.height].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('unverified-frame');
    latest = frame;
    return frame;
  }
  async function input(fn) {
    if (expired()) throw Error('run-limit');
    if (!latest || now() - latest.observation.capturedAt > 15000 ||
        latest.observation.capturedAt <= lastInput) throw Error('stale-input');
    actions++;
    await measure('inputMs', async () => {
      try { await fn(); } finally { lastInput = now(); }
      await tab.getAXState({ emit: false });
    });
  }
  const press = (key, durationMs) => input(() => tab.pressKey(null, key, { durationMs }));
  let read = createFrameReader({ ...options, observe: fresh });
  const retries = new Set();
  let idleSince = start, watchingBattle = false, bossAttack = false, eventMenu = false;
  try {
    while (!expired()) {
      const frame = await read();
      if (frame.mode === 'agent' || frame.mode === 'stop') return finish(frame.mode, frame.reason);
      if (frame.mode === 'repeat') {
        // Repeated bytes are not a second independent sighting. Change the
        // sample width so a static but live menu can still be verified.
        preferredWidth = preferredWidth === 1200 ? 1120 : 1200;
        trace.push({ n: count, index: progress.snapshot().index, op: 'wait', reason: 'repeat' });
        await wait(265);
        continue;
      }
      const original = inspectDuScreen(frame.rgba, progress.scoringState(), detectors);
      const checkEnemy = ['combat', 'boss', 'elite'].includes(original?.roomKind) &&
        !progress.encounterStarted() && !original.door;
      const v = objects && !original?.event?.entrance && !original?.remainingFrame && !original?.stair &&
        (!checkEnemy || options.enemyAssist === true)
        ? await objects.room(original, frame, progress.snapshot()) : original;
      lastView = v;
      let plan = progress.decide(v);
      // A summon can carry into the next room. While it clears enemies the
      // HUD returns briefly between rewards and the open door is obscured.
      // If a cut-in hid an untouched enemy formation, allow one fresh
      // inspection after positive evidence. Never retry an issued input.
      if (plan.op === 'encounter' && passiveRoom === v.index) {
        const retryKey = v.index + '-recheck-formation';
        const proof = !retries.has(retryKey) && inspectCombatFrame(frame.rgba);
        if (proof?.scene === 'combatRoom' && proof.index === v.index && proof.silverWolf &&
            proof.summon && (proof.canUseTechnique || proof.approach && proof.castInProgress)) {
          retries.add(retryKey);
          passiveRoom = undefined;
        } else plan = { op: 'wait', reason: 'await-summon-or-exit' };
      } else if (plan.op !== 'wait') {
        passiveRoom = undefined;
      }
      const { index, completed } = progress.snapshot();
      const at = now();
      if (completed.length > rooms.length) {
        rooms.push({ index: completed.at(-1), fromEntry: rooms.length > 0 || options.fromEntry === true,
          elapsedMs: at - roomStart });
        roomStart = at;
      }
      const entry = { n: count, elapsedMs: at - start, index, kind: v?.kind, phase: v?.phase ?? v?.roomKind,
        ...(v?.detection ? { detection: v.detection } : {}),
        scores: v?.candidates?.map(c => [c.name, c.score]), ...plan };
      trace.push(entry);
      if (onFrame) await onFrame(entry, latest.jpeg);
      if (record && v && v.kind !== 'review') {
        const stateKey = JSON.stringify(['du', index, v.kind, entry.phase, v.boss?.phase, v.signature, v.action]);
        if (!visited.has(stateKey)) {
          visited.add(stateKey);
          try { await record({ jpeg: latest.jpeg, auth: 'ready', stateKey, reason: 'screen-change' }); }
          catch (error) { entry.captureError = error.message; }
        }
      }
      if (plan.op === 'done') return finish('done', plan.reason ?? 'room-limit');
      if (plan.op === 'review') return finish('agent', plan.reason);
      if (plan.op === 'wait') {
        if (plan.reason === 'rescore') {
          read = createFrameReader({ ...options, observe: fresh, afterInputAt: lastInput });
          idleSince = now();
        }
        if (plan.reason === 'battle-in-progress') {
          idleSince = now();
          watchingBattle = true;
        } else if (watchingBattle && (choices.has(v?.kind) || v?.kind === 'dismiss' ||
            v?.kind === 'duResult' || v?.kind === 'room' && v.index === index && v.door)) {
          // The last cut-in may outlive a normal menu timeout. Start one
          // fresh window to read the first reward, even if it is still fading in.
          watchingBattle = bossAttack = false;
          idleSince = now();
        }
        const incompleteRoom = v?.kind === 'room' &&
          (!v.index || !v.roomKind || v.roomKind === 'boss' && !v.boss && !v.prompt);
        if (plan.reason !== 'stabilizing' && plan.reason !== 'battle-in-progress' &&
            (choices.has(v?.kind) || !v || incompleteRoom)) {
          // A small 5/8 can merge at both common widths. Try the third
          // sample only for incomplete headers, retaining all score margins.
          preferredWidth = preferredWidth === 1200 ? 1120 :
            preferredWidth === 1120 && incompleteRoom && (!v.index || !v.roomKind) ? 960 : 1200;
        }
        const obscured = v?.kind === 'room' && ['respite', 'wealth', 'occurrence', 'aberration', 'boss', 'elite', 'reward', 'store'].includes(v.roomKind);
        // Boss cut-ins can hide the HUD for an entire phase, including
        // the first 30 seconds of the second plane. Only extend passive
        // observation after a verified attack or battle HUD.
        const postCombat = v?.roomKind === 'combat' && progress.encounterStarted() && !v.door;
        // The post-battle fade can briefly restore the HUD without a
        // legible header. Keep the same deadline, never restart it here.
        const fading = incompleteRoom && !v.prompt && !v.door && !v.boss && (!v.index || v.index === index);
        const graceMs = watchingBattle && (!v || fading) ? (bossAttack || [4, 9, 13].includes(index) ? 75000 : 23000) :
          progress.snapshot().nextDomain || obscured || passiveRoom === index || incompleteRoom || postCombat ? 20000 : 9500;
        if (now() - idleSince > graceMs) {
          // A slow first decode must still leave one chance to corroborate
          // the visible control. Never keep extending a flickering screen.
          const newTarget = v?.kind === 'room' && v.index === index && v.roomKind &&
            (v.event || v.door || v.chest || v.remainingFrame || v.boss?.action);
          if (plan.reason !== 'stabilizing' || stableGraceUsed || !(v?.at || newTarget)) {
            if (!v && !eventMenu) {
              const hint = duChoice.inspectCurioHandoff(makeUniverseCanvas(frame.rgba));
              if (hint) {
                lastView = hint;
                return finish('agent', 'unverified-curio-source');
              }
            }
            return finish('agent', eventMenu && !v ? 'event-choice' : plan.reason);
          }
          stableGraceUsed = true;
        }
        await wait(duPollDelay(plan.reason, watchingBattle, now() - idleSince));
        continue;
      }
      watchingBattle = bossAttack = plan.what === 'boss';
      stableGraceUsed = false;
      if (plan.op === 'retreat') {
        await press('s', plan.durationMs);
      } else if (plan.op === 'approach' || plan.op === 'strafe') {
        await press(plan.op === 'approach' ? 'w' : plan.key === 'd' ? 'd' : 'a', plan.durationMs);
      } else if (plan.op === 'click') {
        if (!Array.isArray(plan.at) || plan.at.length !== 2 ||
            !plan.at.every(n => Number.isFinite(n) && n > 0 && n < 1)) return finish('agent', 'invalid-coordinates');
        const { width, height } = latest.observation;
        await input(() => tab.click([Math.round(plan.at[0] * width), Math.round(plan.at[1] * height)]));
      } else {
        const goal = plan.goal ?? 'encounter';
        if (!['event', 'goldEvent'].includes(goal)) preferredWidth = 1200;
        let chestInput = false, credited = false;
        let cleared;
        const navTab = {
          async pressKey(_, key, options) {
            await press(key, options.durationMs);
            if (goal === 'wealthChest' && key === 'f') chestInput = true;
          },
          // press() has already refreshed the tab's AX state.
          getAXState() {},
        };
        entry.steps = [];
        const step = async (e, f) => {
          entry.steps.push(e);
          // A moving sign behind the translucent room name can obscure
          // letters at just one of the two scales. Acquire a new frame
          // at the other width before concluding that the target is gone.
          if (['event', 'goldEvent', 'wealthDoor', 'wealthChest'].includes(goal) &&
              !e.target && !e.prompt && (e.scene === 'room' || e.uiKind === 'unverifiedWealthInteraction')) {
            preferredWidth = preferredWidth === 1200 ? 1120 : 1200;
          }
          if (onFrame) await onFrame({ index, n: count, goal, op: 'observe', ...e }, f.jpeg);
        };
        const inspector = goal === 'encounter' ? null :
          (detectors.createDuRoomInspector ?? createDuRoomInspector)({ objective: goal, expectedIndex: index,
            ...(goal === 'event' && v.event?.variant ? { initialTarget: v.event } : {}) });
        const outcome = goal === 'encounter' ? await runCombatEncounter({
          roomIndex: index, outcomeFrames: 6,
          attack: ([x, y]) => {
            const { width, height } = latest.observation;
            return input(() => tab.click([Math.round(x * width), Math.round(y * height)]));
          },
          inspect: objects && options.enemyAssist === true ?
            async jpeg => objects.combat(await (detectors.inspectCombatRoom ?? inspectCombatRoom)(jpeg), jpeg)
            : detectors.inspectCombatRoom,
          observe: async () => { const f = await fresh(); return { jpeg: f.jpeg, ...f.observation }; },
          onStep: step, press, signal, wait, now,
        }) : await driveUniverseRoom({ goal, tab: navTab, record, observe: fresh, continuous: true, maxActions: 28,
          async inspect(jpeg) {
            const view = await inspector(jpeg);
            // A payout can appear before the lid finishes opening. The
            // next two different frames must still show the same room.
            let payout;
            if (chestInput && view.scene === 'room' && !view.prompt && !view.uiKind) {
              payout = readChestOutcome(await decodeTrainingJpeg(jpeg), index, credited);
              if (payout === 'credited') credited = true;
            }
            if (chestInput && view.scene === 'room' && !view.prompt && !view.target &&
                !view.uiKind && (payout === 'cleared' || objects && await objects.clearedChest(jpeg, index))) {
              const captured = latest.observation.capturedAt;
              cleared ??= { captured, jpeg: Buffer.from(jpeg) };
              if (captured - cleared.captured >= 500 && !cleared.jpeg.equals(Buffer.from(jpeg))) {
                return { ...view, clearedChest: true };
              }
            } else cleared = undefined;
            // Forced Boss and Respite have different headings than a normal fork.
            if (view.scene === 'other' && !view.uiKind && ['door','wealthDoor'].includes(goal)) {
              const rgba = await decodeTrainingJpeg(jpeg);
              if (index === 13 && inspectDuResult(rgba)) return { scene: 'choice', uiKind: 'duResult' };
              const choice = (detectors.inspectDuChoice ?? duChoice.inspectDuChoice)(rgba, progress.scoringState());
              if (choice?.kind === 'route') return { scene: 'choice', uiKind: 'route' };
            }
            if (!objects) return view;
            const checked = await objects.navigate(view, jpeg, goal, index, v.roomKind);
            // A second picture can become clearer than the first. Only
            // follow the artwork that originally authorized this walk.
            if (goal === 'event' && v.event?.variant && checked?.target &&
                checked.target.variant !== v.event.variant) return view;
            return checked;
          },
          roomKey: String(index), onStep: step, signal, wait, now });
        entry.result = outcome.reason;
        entry.steps = outcome.trace;
        if (outcome.mode === 'stop') return finish('stop', outcome.reason);
        eventMenu = ['event', 'goldEvent'].includes(goal) && outcome.mode === 'arrived';
        const retryKey = index + '-' + goal;
        if (outcome.mode === 'arrived' || ['battle', 'blessing'].includes(outcome.reason) ||
            (['door','wealthDoor'].includes(goal) && outcome.stats?.interactions === 1 &&
              outcome.reason === 'unconfirmed-interaction')) {
          progress.arrived(goal);
        } else if (goal === 'encounter' && outcome.reason === 'unverified-encounter' &&
            outcome.casts === 0 && outcome.approaches === 0 &&
            (outcome.trace.at(-1)?.scene === 'other' ||
              outcome.trace.at(-1)?.scene === 'combatRoom' &&
              (outcome.trace.at(-1)?.silverWolf && !outcome.trace.at(-1)?.summon ||
               outcome.trace.at(-1)?.layout === 'autumn' && outcome.trace.at(-1)?.summon))) {
          // A carried summon can clear a new room between the two HUD
          // readings and the encounter's first frame. Let the outer reader
          // recognize a free reward or an exit. Never retry a cast here.
          passiveRoom = index;
          progress.decide(null);
        } else if (['missing-target', 'unrecognized-room', 'prompt-disappeared'].includes(outcome.reason) &&
            outcome.stats?.interactions === 0 && !retries.has(retryKey)) {
          retries.add(retryKey);
          progress.decide(null);
        } else return finish('agent', outcome.reason);
      }
      read = createFrameReader({ ...options, observe: fresh, afterInputAt: lastInput });
      idleSince = now();
      await wait(380);
    }
    return finish('agent', 'run-limit');
  } catch (error) {
    return finish(blocked ? 'stop' : 'agent', error.message);
  }
}
