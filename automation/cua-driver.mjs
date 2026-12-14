import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { withTrainingCapture } from '../vision/capture.mjs';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { recognizeTrainingPage } from './training-page.mjs';

function viewportPoint(target, observation) {
  const { width, height, coordinateSpace } = observation;
  const [x, y] = Array.isArray(target?.at) ? target.at : [];
  if (coordinateSpace !== 'tab-click' ||
      ![width, height, x, y].every(Number.isSafeInteger)) return;
  const crop = target.capture ?? {
    width, height, left: 0, top: 0, sourceWidth: width, sourceHeight: height,
  };
  const { left, top, sourceWidth, sourceHeight } = crop;
  if (![left, top, sourceWidth, sourceHeight, crop.width, crop.height].every(Number.isSafeInteger) ||
      left < 0 || top < 0 || sourceWidth < 1 || sourceHeight < 1 ||
      left + sourceWidth > width || top + sourceHeight > height ||
      x < 0 || y < 0 || x >= crop.width || y >= crop.height) return;
  return [left + Math.floor(x * sourceWidth / crop.width), top + Math.floor(y * sourceHeight / crop.height)];
}

// Inputs are the full tab image (possibly downscaled) and the click-space size
// for THIS capture. Crops need an explicit offset and are not accepted here.
async function readDailyTraining(frame, decodeJpeg, now, checkAssignments) {
  if (frame?.flow !== 'daily' || (frame.screen && frame.screen !== 'daily.training') ||
      (!frame.rgba && !frame.jpeg)) return frame;
  const { rgba, ...view } = frame;
  const meta = frame.observation;
  if (meta?.auth !== 'ready' || meta.blocker !== 'none' || meta.screenVerified === false) return view;
  const prior = frame.daily ?? {};
  const expected = prior.training;
  const samePage = frame.screen === 'daily.training' && meta.screenVerified === true;
  const manualTiers = samePage && !rgba && !decodeJpeg && Number.isSafeInteger(expected?.activity) &&
    Array.isArray(expected.tiers) && expected.tiers.length === 5;
  const unverified = () => ({ ...view, daily: { ...prior, training: undefined, cards: [], cardsComplete: false, visibleActions: [] },
    controls: [], observation: { ...meta, screenVerified: false } });
  const age = now() - meta.capturedAt;
  if (!Number.isSafeInteger(meta.capturedAt) || !Number.isFinite(age) || age < 0 || age > 15_000 ||
      !Number.isSafeInteger(meta.sequence) || meta.coordinateSpace !== 'tab-click' ||
      ![meta.width, meta.height].every(n => Number.isSafeInteger(n) && n > 0)) return unverified();

  let image;
  try {
    image = rgba ?? await (decodeJpeg ?? decodeTrainingJpeg)(frame.jpeg);
  } catch (error) {
    // Legacy callers can attach an archival JPEG to already verified tier
    // evidence. Never use an undecodable image to introduce a card claim.
    if (manualTiers && Array.isArray(prior.visibleActions) && !prior.visibleActions.includes('daily.claimCard')) {
      return { ...view, controls: (view.controls ?? []).filter(c => c?.action !== 'daily.claimCard') };
    }
    console.warn('每日实训截图解码失败：', error.message);
    return unverified();
  }
  // Downsampling may round its short edge by a pixel. A different aspect
  // ratio would bind the detected buttons to an unrelated part of the tab.
  if (!image || Math.abs(image.width * meta.height - image.height * meta.width) >
      Math.max(meta.width, meta.height)) return unverified();
  const capture = { width: image.width, height: image.height, left: 0, top: 0,
    sourceWidth: meta.width, sourceHeight: meta.height };
  if (frame.capture && !isDeepStrictEqual(frame.capture, capture)) return unverified();
  const result = recognizeTrainingPage(image, { readCards: true });
  if (!result) return unverified();
  if (expected && ((expected.activity !== undefined && expected.activity !== result.training.activity) ||
      (expected.tiers !== undefined && !isDeepStrictEqual(expected.tiers, result.training.tiers)))) return unverified();

  const controls = samePage && Array.isArray(frame.controls) && Array.isArray(prior.visibleActions) ? frame.controls.filter(control =>
    control?.sequence === meta.sequence && control.enabled === true &&
    control.action !== 'daily.claimTier' && control.action !== 'daily.claimCard' &&
    prior.visibleActions.includes(control.action)) : [];
  for (const { threshold, at } of result.targets) {
    controls.push({ action: 'daily.claimTier', params: { threshold }, at, capture,
      sequence: meta.sequence, enabled: true });
  }
  // Supply/power may have been checked earlier in this cycle. Task cards
  // and other controls are page-local and need their own current evidence.
  const daily = samePage ? { ...prior } : { supplyStatus: prior.supplyStatus, ordinaryPower: prior.ordinaryPower };
  daily.training = result.training;
  const read = result.cardRead;
  const cardEvidence = samePage && Array.isArray(prior.cards) ? prior.cards : [];
  const conflict = read && cardEvidence.some(manual => {
    const found = read.cards.find(card => card.id === manual?.id);
    if (!found) return read.complete;
    return found.status !== manual.status || (typeof found.taskComplete === 'boolean' &&
      typeof manual.taskComplete === 'boolean' && found.taskComplete !== manual.taskComplete);
  });
  daily.cards = read && !conflict ? read.cards : [];
  daily.cardsComplete = read?.complete === true && !conflict;
  if (read && !conflict && result.training.activity < 500) {
    if (checkAssignments && read.assignmentAt) {
      controls.push({ action: 'daily.openAssignments', at: read.assignmentAt, capture,
        sequence: meta.sequence, enabled: true });
    }
    for (const { id, at } of read.targets) {
      if (read.cards.some(card => card.id === id && card.status === 'claimable')) {
        controls.push({ action: 'daily.claimCard', params: { cardId: id }, at, capture,
          sequence: meta.sequence, enabled: true });
      }
    }
  }
  daily.visibleActions = [...new Set(controls.map(control => control.action))];
  const { activity, tiers } = result.training;
  // A UI reorder alone does not authorize a second click on the same card.
  const cards = daily.cards.map(card => [card.id, card.status]).sort(([a], [b]) => a.localeCompare(b));
  const stateKey = JSON.stringify(['daily.training', activity, tiers, cards]);
  return { ...view, screen: 'daily.training', daily, controls,
    observation: { ...meta, screenVerified: true, stateKey } };
}

// Targets come from this observation only. A resized or cropped image supplies
// the geometry needed to map its target back to the verified tab-click space.
export function createCuaDriver(tab, observe, { now = Date.now, trainingCapture, decodeJpeg, checkAssignments = false } = {}) {
  const observePage = async source => readDailyTraining(await observe(source), decodeJpeg, now, checkAssignments);
  const readFrame = trainingCapture ? withTrainingCapture(observePage, trainingCapture) : observePage;
  const attemptedCardClaims = new Set();
  let current;
  let busy = false;
  return {
    async observe() {
      if (busy) throw new Error('同一标签页已有操作进行中。');
      busy = true;
      current = undefined;
      try {
        current = await readFrame(tab);
        return current;
      } finally {
        busy = false;
      }
    },
    async execute(decision, frame) {
      if (busy || frame !== current || !current || decision.mode !== 'action') {
        throw new Error('需要对应当前截图的单次操作。');
      }
      busy = true;
      current = undefined;
      try {
        const { capturedAt, sequence } = frame.observation;
        const age = now() - capturedAt;
        if (!Number.isSafeInteger(capturedAt) || !Number.isFinite(age) || age < 0 || age > 15_000) {
          throw new Error('控件绑定已经过期。');
        }
        if (decision.milliseconds !== undefined) {
          if (!Number.isSafeInteger(decision.milliseconds) ||
              decision.milliseconds < 1 || decision.milliseconds > 15_000) {
            throw new Error('等待时间超出单次观察范围。');
          }
          await wait(decision.milliseconds);
          return;
        }

        const targets = Array.isArray(frame.controls) ? frame.controls.filter(control =>
          control?.sequence === sequence && control.enabled === true &&
          control.action === decision.action &&
          isDeepStrictEqual(control.params ?? null, decision.params ?? null)) : [];
        const point = targets.length === 1 ? viewportPoint(targets[0], frame.observation) : undefined;
        if (!point) {
          throw new Error('在当前截图中找不到唯一且可用的控件。');
        }
        if (decision.action === 'daily.claimCard') {
          const { sessionId, cycleId } = frame.observation;
          const key = JSON.stringify([sessionId, cycleId, decision.params.cardId]);
          if (attemptedCardClaims.has(key)) throw new Error('本周期已点击该任务卡，请核对领取结果。');
          // A click can reach the game even if the following observation fails.
          attemptedCardClaims.add(key);
        }
        await tab.click(point);
        await tab.getAXState({ emit: false });
      } finally {
        busy = false;
      }
    },
  };
}
