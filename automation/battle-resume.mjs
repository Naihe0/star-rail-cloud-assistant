import { setTimeout as delay } from 'node:timers/promises';
import { createCuaDriver } from './cua-driver.mjs';
import { classifyGameFrame, createFrameReader } from './observe-game.mjs';
import { createWorkflow } from './workflow.mjs';
import { allowBattlePoll } from './screen-assist.mjs';

const destinations = { field: 'field', training: 'daily', survivalIndex: 'stage',
  stageSetup: 'stage', planarSetup: 'stage' };

function victoryFamily(view) {
  if (view.kind === 'planarResult') return 'ornament';
  if (view.kind === 'battleResult' && view.victory === true) return view.family;
}

// The recognizers check each page's title, labels and neighboring controls.
// Additionally require both ends of the light button face on this exact frame.
function resultButton(image, view, currency) {
  const { width, height, data } = image;
  const scale = Math.min(width / 880, height / 495);
  const left = (width - 880 * scale) / 2, top = (height - 495 * scale) / 2;
  const [x, y] = view.exit ?? [Math.round(left + (currency ? 440 : 328) * scale),
    Math.round(top + (currency ? 411 : 447) * scale)];
  for (const dx of [-70, -64, 64, 70]) {
    for (const dy of [-6, 0, 6]) {
      const i = 4 * (Math.round(y + dy * scale) * width + Math.round(x + dx * scale));
      if (!(Math.min(data[i], data[i + 1], data[i + 2]) >= 190)) return;
    }
  }
  return [x, y];
}

function buttonFrame(frame, sequence, config, at) {
  const { observation, jpeg, rgba } = frame;
  const { family, selectedStageId, currency } = config;
  const cw = family === 'currency';
  const action = cw ? 'currency.continueNode' : 'daily.leaveResult';
  const capture = { width: rgba.width, height: rgba.height, left: 0, top: 0,
    sourceWidth: observation.width, sourceHeight: observation.height };
  const stage = cw ? {
    flow: 'currency', screen: 'node-result', buttons: ['continue-node'], victory: true,
    version: currency.version, season: currency.season, runMode: currency.runMode,
    finalNode: currency.finalNode, pendingChoice: currency.pendingChoice, goalSatisfied: currency.goalSatisfied,
  } : {
    flow: 'daily', screen: 'daily.staminaResult',
    daily: { selectedStageId, victory: true, resultVerified: true, visibleActions: [action] },
  };
  return { ...stage, jpeg, controls: [{ action, enabled: true, at, sequence, capture }],
    observation: { ...observation, sequence, screenVerified: true, stateKey: JSON.stringify([stage.screen, family]) } };
}

// Exactly one result action per call. Never enter another battle, repeat a
// stage, choose a reward or confirm a quote, even if a caller supplies controls.
export async function runBattleResume(tab, options) {
  const { sessionId, cycleId, family, selectedStageId, signal, record, onReceipt,
    timeoutMs = 90_000, intervalMs = 1500, now = Date.now } = options;
  if (!['relic', 'calyx', 'ornament', 'currency'].includes(family) ||
      !Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 5000 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new TypeError('需要指定战斗类型、有效观察间隔与时限。');
  }
  const cw = family === 'currency';
  // Planar's fine lettering can lose contrast at the usual 1200px fallback.
  const alternate = family === 'ornament' ? 1280 : 1200;
  const currency = cw && structuredClone(options.currency ?? {});
  const config = { family, selectedStageId, currency };
  const read = createFrameReader(options);
  const start = now(), end = start + timeoutMs;
  const stats = { observations: 0, repeats: 0, autoBattle: 0, unknown: 0 };
  const actions = [], receipts = [];
  let view, current, candidate, clickedAt;
  const finish = (mode, reason, next = mode === 'stop' ? 'stop' : 'review') => ({ mode, reason, next,
    view: mode === 'stop' ? undefined : view, actions, receipts, stats: { ...stats, elapsedMs: now() - start } });
  if (cw && (currency.finalNode !== false || currency.pendingChoice !== false)) {
    return finish('agent', '先核实当前为普通节点，且没有待处理的玩法选择。');
  }
  const decide = createWorkflow({ sessionId, cycleId, flow: cw ? 'currency' : 'daily',
    plan: cw ? currency.goal ?? {} : options.plan ?? {} }, { now });
  const driver = createCuaDriver({
    click(point) {
      // The tab may have accepted input even if the following AX read fails.
      actions.push({ action: current.controls[0].action });
      return tab.click(point);
    },
    getAXState: request => tab.getAXState(request),
  }, async () => current, { now, trainingCapture: record });
  let misses = 0, wait = start === options.afterInputAt ? 16 : 0;
  // A stage load or a character cut-in can hide every battle control. Extend
  // observation only, never the validity of a candidate or a previous button.
  let lastBattle = options.verifiedBattleEntry === true ? start : -Infinity;
  try {
    while (now() < end) {
      signal?.throwIfAborted();
      if (wait) await delay(Math.min(wait, end - now()), undefined, { signal });
      if (now() >= end) break;
      const preferredWidth = candidate ? (candidate.preferredWidth === 1120 ? alternate : 1120)
        : misses % 2 ? alternate : 1120;
      const frame = await read(preferredWidth);
      const sequence = ++stats.observations;
      if (frame.mode === 'stop' || frame.mode === 'agent') return finish(frame.mode, frame.reason);
      signal?.throwIfAborted();
      if (now() >= end) break;
      wait = Math.min(intervalMs, 450);
      if (frame.mode === 'repeat') {
        stats.repeats++;
        if (candidate || misses || actions.length) {
          if (++misses > 3) return finish('agent', '画面重复，无法确认结算或返回。');
        } else wait = intervalMs;
        continue;
      }
      const { width, height, capturedAt } = frame.observation;
      if (clickedAt !== undefined && capturedAt <= clickedAt) return finish('agent', '需要操作完成后的新截图。');
      view = await classifyGameFrame(frame.rgba, {
        scope: actions.length ? 'all' : 'battle', strategy: options.strategy, signal,
        // Read-only destination checks after the sole allowed click.
        predictScreen: actions.length && !cw ? options.predictScreen : undefined, expect: Object.keys(destinations),
      }, stats);
      if (actions.length && view.kind !== 'unknown' && !victoryFamily(view)) {
        if (record) {
          try {
            await record({ jpeg: frame.jpeg, auth: 'ready', reason: 'action-result',
              stateKey: JSON.stringify([view.kind, view.stageKind, view.choiceKind]) });
          } catch (error) { console.warn(error.message); }
        }
        if (cw && view.kind === 'planeTransition') return finish('agent', '请核实新位面与节点路线。', 'review');
        if (cw && view.kind === 'bossPreview') return finish('agent', '请核实首领预告与敌方词缀。', 'review');
        if (cw && view.choiceKind === 'chimera') return finish('agent', '请先选择兽园奇美拉。', 'choice');
        if (cw && view.kind === 'strategy' && view.choiceKind === 'investment') {
          return finish('agent', '已进入投资选择，请核实候选。', 'choice');
        }
        const next = cw ? (view.kind === 'preparation' && view.family === family && 'currency')
          : destinations[view.kind];
        if (next && (!view.stageKind || view.stageKind === family)) {
          return finish('done', '已确认结算后到达的页面。', next);
        }
        return finish('agent', '结算后到达其他页面，请核实下一步。');
      }
      if (!actions.length && view.kind === 'battle' && view.autoBattle === true) {
        candidate = undefined;
        misses = 0;
        stats.autoBattle++;
        lastBattle = now();
        wait = intervalMs;
        continue;
      }
      if (view.kind === 'unknown' || (actions.length && victoryFamily(view) === family)) {
        if (view.kind === 'unknown') stats.unknown++;
        // A label can survive only one of the two capture widths. Such a
        // loop used to reset misses on each first match for up to 120 s.
        if (candidate) {
          stats.unconfirmedResults = (stats.unconfirmedResults ?? 0) + 1;
          if (stats.unconfirmedResults >= 3) {
            return finish('agent', '连续三次无法用第二张截图核实结算，请检查标题和退出按钮。');
          }
        }
        candidate = undefined;
        if (++misses > 3) {
          if (!actions.length && misses <= (cw ? 16 : 8) && now() - lastBattle < (cw ? 20_000 : 13_000)) {
            stats.transitionPolls = (stats.transitionPolls ?? 0) + 1;
          } else if (actions.length || !allowBattlePoll(frame.rgba, options.predictScreen, stats)) {
            return finish('agent', '尚未确认结算或返回，请检查当前画面。');
          }
        }
        wait = Math.min(intervalMs, 850);
        continue;
      }
      if (actions.length || victoryFamily(view) !== family) return finish('agent', '战斗类型或结算页与授权不符。');
      const at = resultButton(frame.rgba, view, cw);
      if (!at) return finish('agent', '未确认结算按钮可用。');
      if (!candidate) {
        candidate = { width, height, preferredWidth, capturedAt };
        misses = 0;
        continue;
      }
      if (width !== candidate.width || height !== candidate.height) return finish('agent', '点击区域已改变。');
      if (now() - candidate.capturedAt > 15_000) return finish('agent', '首张结算截图已过期。');
      current = buttonFrame(frame, sequence, config, at);
      const observed = await driver.observe();
      const decision = decide(observed);
      if (decision.mode !== 'action' || decision.action !== current.controls[0].action) {
        return finish('agent', decision.reason);
      }
      const receipt = { source: 'battleResult', family, capturedAt };
      await onReceipt?.(receipt, frame.jpeg);
      receipts.push(receipt);
      signal?.throwIfAborted();
      if (now() >= end) break;
      await driver.execute(decision, observed);
      clickedAt = now();
      candidate = undefined;
      misses = 0;
    }
    return finish('agent', '已到本次战斗观察时限。');
  } catch (error) {
    return finish('agent', error.message);
  }
}
