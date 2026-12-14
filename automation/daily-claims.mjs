import { createCuaDriver } from './cua-driver.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { classifyGameFrame, createFrameReader } from './observe-game.mjs';
import { createWorkflow } from './workflow.mjs';
import { recognizeRewardPage } from './reward-vision.mjs';
import { assistUnknown } from './screen-assist.mjs';
import { assignmentCloseAt, assignmentItems, matchesAssignmentReceipt, recognizeAssignmentPage } from './assignment-vision.mjs';

const tierJade = [10, 10, 10, 15, 15];

function buttonFrame(frame, screen, action, at, daily) {
  const { observation, jpeg, rgba } = frame;
  const capture = { width: rgba.width, height: rgba.height, left: 0, top: 0,
    sourceWidth: observation.width, sourceHeight: observation.height };
  return {
    flow: 'daily', screen, jpeg,
    observation: { ...observation, screenVerified: true, stateKey: JSON.stringify([screen, daily]) },
    daily: { ...daily, visibleActions: [action] },
    controls: [{ action, enabled: true, at, sequence: observation.sequence, capture }],
  };
}

function expectedTiers(training) {
  const indices = tierJade.map((_, i) => i).filter(i => training.tiers[i] === 'claimable');
  return { phase: 'receipt', source: 'activityTier', kind: 'itemsObtained', indices,
    amount: indices.reduce((total, i) => total + tierJade[i], 0) };
}

function followUp(action, training, frame, pending) {
  switch (action) {
    case 'daily.claimCard': return { phase: 'card', activity: training.activity };
    case 'daily.claimTier': return expectedTiers(training);
    case 'daily.claimSupply':
      return { phase: 'receipt', source: 'expressSupply', kind: 'supply', amount: 90 };
    case 'daily.openAssignments': return { phase: 'open' };
    case 'daily.collectAssignments':
      return { phase: 'receipt', source: 'assignment', kind: 'itemsObtained', items: assignmentItems(frame.rgba) };
    case 'daily.dismissReward': return { ...pending, phase: 'return' };
    case 'daily.returnToHud': return { phase: 'guide' };
  }
}

// A receipt is attributed only to this run's preceding click. The tier sum
// checks the visual read, never fills in a missing amount.
export async function runDailyClaims(tab, options) {
  const { sessionId, cycleId, allowSupply, record, onReceipt, signal, afterInputAt = -Infinity } = options;
  const checkAssignments = options.checkAssignments === true;
  const read = createFrameReader(options);
  const decide = createWorkflow({ flow: 'daily', sessionId, cycleId, plan: { checkAssignments } });
  let current;
  const driver = createCuaDriver(tab, async () => current, { trainingCapture: record, checkAssignments });
  const actions = [], receipts = [];
  const stats = { observations: 0, repeats: 0, transitions: 0, alternateReads: 0 };
  let training, cards, cardsComplete, pending, lastInputAt;
  let status = options.supplyStatus;
  let checkedAssignments = false;
  let misses = 0, backup, triedAssist = false;
  const finish = (mode, reason) => ({ mode, reason, actions, receipts, stats, training, cards,
    cardsComplete, supplyStatus: status, checkedAssignments });
  try {
    while (stats.observations < 56) {
      signal?.throwIfAborted();
      // Allow the tab to begin its animation before polling. In particular
      // the next request must start in a later clock tick than the click.
      if (Date.now() === (lastInputAt ?? afterInputAt)) await delay(16, undefined, { signal });
      const width = pending?.phase === 'receipt' ? 1120 : 1200;
      // A downsized view can preserve tiers but lose a claimable card.
      // Keep both normal reads ahead of the diagnostic width.
      const retryTraining = !!backup && stats.observations >= backup.after && !pending;
      const preferredWidth = retryTraining ? backup.width : misses % 2 === 0 ? width : (width === 1120 ? 1200 : 1120);
      if (retryTraining) backup = undefined;
      if (preferredWidth !== width) stats.alternateReads++;
      const frame = await read(preferredWidth);
      const sequence = ++stats.observations;
      if (frame.mode === 'agent' || frame.mode === 'stop') return finish(frame.mode, frame.reason);
      if (lastInputAt && Date.now() - lastInputAt > 10_000) return finish('agent', '等待画面变化超时。');
      if (frame.mode === 'repeat') {
        stats.repeats++;
        continue;
      }
      if (frame.observation.capturedAt <= (lastInputAt ?? afterInputAt)) {
        return finish('agent', '请在上次输入完成后重新截图。');
      }
      frame.observation = { ...frame.observation, sequence };
      const page = recognizeRewardPage(frame.rgba);
      const assignment = !page && checkAssignments && recognizeAssignmentPage(frame.rgba);
      if (retryTraining && (page || assignment)) continue;
      if (assignment) {
        if (pending?.phase === 'guide' || pending?.source === 'assignment' && pending.phase === 'receipt') continue;
        if (pending && pending.phase !== 'open' && pending.source !== 'assignment') {
          return finish('agent', '派遣页与之前的动作不符。');
        }
        if (assignment.readyCount === 1) {
          if (checkedAssignments || pending?.phase === 'return') continue;
          current = buttonFrame(frame, 'daily.assignments', 'daily.collectAssignments', assignment.claimAt,
            { readyCount: 1 });
        } else {
          const closeAt = assignmentCloseAt(frame.rgba);
          if (!closeAt) return finish('agent', '派遣已清空，请核对返回按钮。');
          checkedAssignments = true;
          current = buttonFrame(frame, 'daily.assignments', 'daily.returnToHud', closeAt, { readyCount: 0 });
        }
      } else if (page?.kind === 'supply' && page.phase === 'claimable') {
        if (pending?.source === 'expressSupply' && pending.phase === 'receipt') continue;
        if (allowSupply !== true || pending || status === 'claimed' || status === 'notEntitled' ||
            !Array.isArray(page.dismissAt)) return finish('agent', '请先核实免费列车补给与本次授权。');
        current = buttonFrame(frame, 'daily.supply', 'daily.claimSupply', page.dismissAt,
          { supplyStatus: 'claimable', freeClaim: true, rewardJade: 90 });
      } else if (page) {
        if (pending?.phase === 'return' && page.kind === pending.kind) continue;
        if (pending?.phase !== 'receipt' || page.phase !== 'receipt' || page.kind !== pending.kind) {
          return finish('agent', '请核对奖励来源。');
        }
        const materials = pending.source === 'assignment';
        if (!Array.isArray(page.dismissAt) || (!materials && page.jadeAmount === null)) {
          stats.transitions++;
          if (++misses <= 5) continue;
          return finish('agent', '未读清回执金额或关闭提示。');
        }
        const verified = materials
          ? page.jadeAmount === null && matchesAssignmentReceipt(frame.rgba, pending.items)
          : page.jadeAmount === pending.amount;
        if (!verified) return finish('agent', '奖励与前一页不符，请核实物品和金额。');
        current = buttonFrame(frame, 'daily.reward', 'daily.dismissReward', page.dismissAt,
          { rewardSource: pending.source, itemsVerified: true, jadeAmount: page.jadeAmount });
      } else {
        current = { flow: 'daily', observation: frame.observation, jpeg: frame.jpeg, rgba: frame.rgba,
          daily: { supplyStatus: status } };
      }
      const observed = await driver.observe();
      if (!page && !assignment) {
        const next = observed.daily?.training;
        if (!next) {
          if (pending?.phase === 'return' && pending.source === 'expressSupply') {
            return finish('agent', '补给已核对，请从当前画面进入每日实训。');
          }
          stats.transitions++;
          const limit = pending?.source === 'expressSupply' ? 16 : 5;
          // The resampled frame is diagnostic only. Request an independent
          // fresh viewport and let the normal driver bind every control.
          if (++misses > limit) return finish('agent', '未能稳定识别实训页或下一张回执。');
          if (options.predictScreen && !triedAssist && !pending && frame.observation.screenVerified === true) {
            triedAssist = true;
            const retry = await assistUnknown(frame.rgba, { scope: 'daily', expect: 'training',
              predictScreen: options.predictScreen, signal }, stats, classifyGameFrame);
            if (retry) backup = { width: retry.assist.width, after: sequence + 1 };
          }
          continue;
        }
        if (pending?.phase === 'open') continue;
        if (pending?.phase === 'receipt') {
          if (pending.source !== 'activityTier' || pending.indices.some(i => next.tiers[i] === 'claimed')) {
            return finish('agent', '页面已变化，尚缺本次到账回执。');
          }
          continue;
        }
        if (training && (next.activity < training.activity ||
            training.tiers.some((value, i) => value === 'claimed' && next.tiers[i] !== 'claimed'))) {
          return finish('agent', '活跃度或档位回退，请检查是否已刷新。');
        }
        if (pending?.phase === 'card' && next.activity <= pending.activity) continue;
        if (pending?.phase === 'return' && pending.indices?.some(i => next.tiers[i] !== 'claimed')) continue;
        training = next;
        cards = observed.daily.cards;
        cardsComplete = observed.daily.cardsComplete;
      }
      const decision = decide(observed);
      if (decision.mode !== 'action') return finish(decision.mode, decision.reason);
      if (decision.action === 'daily.openAssignments' && checkedAssignments) {
        return finish('agent', '派遣已核查，其他任务需要选择。');
      }
      const nextPending = followUp(decision.action, training, frame, pending);
      if (!nextPending) return finish('agent', '其余任务需要核实当前目标。');
      if (decision.action === 'daily.collectAssignments' && !nextPending.items) {
        return finish('agent', '派遣物品未看清，无法核对领取回执。');
      }
      if (decision.action === 'daily.dismissReward') {
        const receipt = { source: pending.source, jade: page.jadeAmount, capturedAt: frame.observation.capturedAt };
        receipts.push(receipt);
        if (pending.source === 'expressSupply') status = 'claimed';
        await onReceipt?.(receipt, frame.jpeg);
      }
      signal?.throwIfAborted();
      await driver.execute(decision, observed);
      lastInputAt = Date.now();
      pending = nextPending;
      misses = 0;
      backup = undefined;
      triedAssist = false;
      actions.push({ action: decision.action, params: decision.params });
    }
    return finish('agent', '已到观察次数上限，请核对当前画面。');
  } catch (error) {
    return finish('agent', error.message);
  }
}
