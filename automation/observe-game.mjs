import { Buffer } from 'node:buffer';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { takeDecodedViewport } from './tab-observer.mjs';
import { buildPlanarResultObserver } from './planar-result.mjs';
import { recognizeTrainingPage } from './training-page.mjs';
import { recognizeAssignmentPage } from './assignment-vision.mjs';
import { assistUnknown, allowBattlePoll } from './screen-assist.mjs';

const planarResult = buildPlanarResultObserver();

// Each poll must prove its scope even when the cloud stream sends the same JPEG.
// A repeated image may extend a wait, but never supplies another click target.
export function createFrameReader({ observe, sessionId, cycleId, afterInputAt = -Infinity, now = Date.now }) {
  if (typeof observe !== 'function' || !sessionId || !cycleId) {
    throw new TypeError('需要当前截图观察器、会话和刷新周期。');
  }
  let lastCapture = afterInputAt;
  let previous;
  return async function read(preferredWidth) {
    const frame = await observe({ preferredWidth });
    const meta = frame?.observation;
    if (['expired', 'captcha', 'remoteLogin'].includes(meta?.auth)) {
      return { mode: 'stop', reason: '登录失效、验证码或异地登录。' };
    }
    if (meta?.auth !== 'ready' || meta.blocker !== 'none' || meta.screenVerified === false ||
        meta.sessionId !== sessionId || meta.cycleId !== cycleId) {
      return { mode: 'agent', reason: '请核实会话、周期、遮挡或登录状态。' };
    }
    const age = now() - meta.capturedAt;
    if (!Number.isSafeInteger(meta.capturedAt) || meta.capturedAt <= lastCapture ||
        !Number.isFinite(age) || age < 0 || age > 15_000 ||
        meta.coordinateSpace !== 'tab-click' || ![meta.width, meta.height].every(v => Number.isSafeInteger(v) && v > 0)) {
      return { mode: 'agent', reason: '截图过期、时间重复或点击区域无效。' };
    }
    lastCapture = meta.capturedAt;
    const jpeg = Buffer.from(frame.jpeg);
    if (previous?.equals(jpeg)) return { mode: 'repeat' };
    const rgba = takeDecodedViewport(frame, jpeg) ?? await decodeTrainingJpeg(jpeg);
    if (Math.abs(rgba.width * meta.height - rgba.height * meta.width) > Math.max(meta.width, meta.height)) {
      return { mode: 'agent', reason: '需要与游戏点击区域匹配的整幅 JPEG。' };
    }
    previous = jpeg;
    return { mode: 'fresh', jpeg, rgba, observation: meta };
  };
}

// For a one-frame diagnostic, avoid sending RGBA buffers, browser metadata or
// private screenshots to the caller. Only classify pages relevant to this step.
export async function inspectGameFrame(jpeg, options) {
  return classifyGameFrame(await decodeTrainingJpeg(jpeg), options);
}

export async function classifyGameFrame(rgba, options = {}, stats) {
  const view = await readRules(rgba, options);
  if (view.kind !== 'unknown' || !options.predictScreen) return view;
  return await assistUnknown(rgba, options, stats, readRules) ?? view;
}

async function readRules(rgba, { scope = 'all', strategy, indexEntries } = {}) {
  if (scope === 'all' || scope === 'daily') {
    const training = recognizeTrainingPage(rgba, { readCards: true, allowReview: true });
    if (training) {
      return { kind: 'training', ...training.training, cards: training.cardRead.cards,
        cardsComplete: training.cardRead.complete, ...(training.readOnly ? { readOnly:true } : {}) };
    }
    const { recognizeRewardPage } = await import('./reward-vision.mjs');
    const reward = recognizeRewardPage(rgba);
    if (reward) return reward;
    const assignments = recognizeAssignmentPage(rgba);
    if (assignments) return assignments;
  }
  if (scope === 'all' || scope === 'battle') {
    const view = await battleState(rgba, scope === 'battle');
    if (view.shopOpen && strategy?.family === 'currency' && strategy.kind === 'shop') {
      const { compareCurrencyShop } = await import('./currency-advisor.mjs');
      return { ...view, advice: compareCurrencyShop(view, strategy, indexEntries) };
    }
    if (view.kind !== 'unknown') return view;
  }
  if (scope === 'all' || scope === 'activity') {
    const { inspectActivityFrame } = await import('./activity-vision.mjs');
    const view = inspectActivityFrame(rgba);
    if (view) return view;
  }
  if (scope === 'all' || scope === 'weekly') {
    const { inspectWeeklyFrame } = await import('./weekly-vision.mjs');
    const view = inspectWeeklyFrame(rgba);
    if (view) return view;
  }
  if (['all', 'stage', 'interaction', 'strategy', 'field', 'story', 'duResult'].includes(scope)) {
    // These modules share the 880 x 495 viewport. Never cache it across frames.
    const { makeUniverseCanvas } = await import('./universe-room-vision.mjs');
    const canvas = makeUniverseCanvas(rgba);
    if (!canvas) return { kind: 'unknown' };
    if (scope === 'all' || scope === 'duResult') {
      const { inspectDuResult } = await import('./du-result.mjs');
      const end = inspectDuResult(rgba, canvas);
      if (end) return end;
    }
    if (scope === 'all') {
      const { inspectCalyxResult } = await import('./calyx-result.mjs');
      const result = inspectCalyxResult(rgba, canvas);
      if (result) return result;
    }
    if (scope === 'all' || scope === 'stage') {
      const { inspectStageFrame } = await import('./stage-vision.mjs');
      const view = inspectStageFrame(rgba, canvas);
      if (view) return view;
    }
    if (scope === 'all' || scope === 'strategy') {
      const { inspectStrategyFrame, compareStrategyFrame } = await import('./strategy-vision.mjs');
      const { inspectWaypointFrame } = await import('./waypoint-vision.mjs');
      const view = inspectStrategyFrame(rgba, canvas) ?? inspectWaypointFrame(rgba, canvas);
      if (view) return strategy ? { ...view, advice: compareStrategyFrame(view, strategy, indexEntries) } : view;
    }
    if (scope === 'all' || scope === 'interaction') {
      const { inspectInteractionFrame } = await import('./interaction-vision.mjs');
      const view = inspectInteractionFrame(rgba, canvas, { includeRoom: scope === 'all' });
      if (view) return view;
    }
    if (scope === 'all' || scope === 'field' || scope === 'story') {
      const { inspectFieldFrame } = await import('./field-vision.mjs');
      const view = inspectFieldFrame(rgba, canvas);
      if (scope !== 'field') {
        const { inspectStoryFrame } = await import('./story-vision.mjs');
        const story = inspectStoryFrame(rgba, canvas, view);
        if (scope === 'story') return story ?? { kind: 'unknown' };
        if (story) return view && story.phase !== 'dialogue' ? { ...view, story } : story;
      }
      if (view) return view;
    }
  }
  return { kind: 'unknown' };
}

async function battleState(rgba, includeChallenges = true) {
  const { inspectBattleFrame } = await import('./battle-vision.mjs');
  const signal = inspectBattleFrame(rgba);
  if (signal) return signal;
  const result = planarResult(rgba);
  if (result) return { kind: 'planarResult', exit: result.exit };
  if (includeChallenges) {
    const { inspectCalyxResult } = await import('./calyx-result.mjs');
    const challenge = inspectCalyxResult(rgba);
    if (challenge) return challenge;
  }
  return { kind: 'unknown' };
}

// A cut-in can briefly hide both HUD controls. Recheck a few fresh images,
// never pressing anything, and return a known result or blocker immediately.
export async function watchBattle(options) {
  const read = createFrameReader(options);
  const { signal, record, intervalMs = 1500, timeoutMs = 90_000 } = options;
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 5000 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new TypeError('无效的战斗观察间隔或时限。');
  }
  const { setTimeout: delay } = await import('node:timers/promises');
  const start = Date.now();
  const stats = { observations: 0, repeats: 0, autoBattle: 0, unknown: 0 };
  let uncertain = 0;
  const endAt = start + timeoutMs;
  try {
    while (Date.now() < endAt) {
      signal?.throwIfAborted();
      const frame = await read();
      stats.observations++;
      if (frame.mode === 'stop') return { ...frame, stats };
      if (signal?.aborted || Date.now() >= endAt) break;
      if (frame.mode === 'repeat') {
        stats.repeats++;
        if (uncertain && ++uncertain > 3) return { mode: 'agent', reason: '画面停留在未知状态。', stats };
      } else {
        if (frame.mode !== 'fresh') return { ...frame, stats };
        const view = await battleState(frame.rgba);
        if (view.kind === 'battle' && view.autoBattle === true) {
          uncertain = 0;
          stats.autoBattle++;
        } else if (view.kind === 'unknown' && (++uncertain <= 3 ||
            allowBattlePoll(frame.rgba, options.predictScreen, stats))) {
          stats.unknown++;
        } else {
          if (record && view.kind !== 'unknown') {
            try {
              await record({ jpeg: frame.jpeg, auth: 'ready', reason: 'action-result',
                stateKey: JSON.stringify([view.kind, view.family]) });
            } catch (error) {
              console.warn(error.message);
            }
          }
          return { mode: 'agent', reason: '请核实战斗后的画面。', view, stats };
        }
      }
      const next = uncertain ? Math.min(intervalMs, 850) : intervalMs;
      await delay(Math.max(0, Math.min(next, endAt - Date.now())), undefined, { signal });
    }
    return { mode: 'agent', reason: '已到本次观察时限。', stats };
  } catch (error) {
    return { mode: 'agent', reason: error.message, stats };
  }
}
