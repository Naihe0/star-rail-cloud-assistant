import { setTimeout as delay } from 'node:timers/promises';
import { createCuaDriver } from './cua-driver.mjs';
import { classifyGameFrame, createFrameReader } from './observe-game.mjs';
import { createWorkflow } from './workflow.mjs';
import { allowBattlePoll } from './screen-assist.mjs';
import { isCurrencyOutcome, validCurrencyResultScope } from './currency.mjs';
import { battleControlGuard } from './battle-setup.mjs';

const destinations = { field: 'field', training: 'daily', survivalIndex: 'stage',
  stageSetup: 'stage', planarSetup: 'stage' };

function victoryFamily(view) {
  if (view.kind === 'planarResult') return 'ornament';
  if (view.kind === 'battleResult' && view.victory === true) return view.family;
}

// Record the timing that the observer can actually prove. The battle ends
// somewhere between the last visible HUD and the first visible outcome.
// Never charge the whole polling interval to post-battle wait.
function observeCurrencyOutcome(stats, view, capturedAt, start) {
  if (stats.outcome) {
    if (stats.outcome.phase==='outcome-animation' && isCurrencyOutcome(view) &&
        view.phase!=='outcome-animation' && stats.outcome.animationMs===undefined) {
      stats.outcome.animationMs=capturedAt-stats.outcome.capturedAt;
    }
    return true;
  }
  if (view.assist) return false;
  if (view.kind === 'currencyBattle' || view.kind === 'battle' && view.autoBattle) {
    stats.lastBattleAt = capturedAt;
    return false;
  }
  if (!isCurrencyOutcome(view)) return false;
  stats.outcome = { kind:view.kind, phase:view.phase ?? 'victory', capturedAt,
    observation:stats.observations, waitMs:Math.max(0, capturedAt - start),
    ...(stats.lastBattleAt === undefined ? {} : { transitionMs:capturedAt - stats.lastBattleAt }) };
  return true;
}

// Only an explicitly verified entry with a stable ID can adjust the HUD.
// Otherwise preserve the existing result-only authorization.
async function checkSettings(guard, frame, sequence, stats) {
  if (!guard || guard.closed) return;
  if (frame.observation.readOnly) {
    guard.breakPair();
    stats.settings=guard.summary();
    return;
  }
  try {
    return await guard.inspect(frame,sequence);
  } finally {
    stats.settings=guard.summary();
  }
}

// The recognizers check each page's title, labels and neighboring controls.
// Additionally require both ends of the light button face on this exact frame.
function resultButton(image, view, currency) {
  const { width, height, data } = image;
  const scale = Math.min(width / 880, height / 495);
  const left = (width - 880 * scale) / 2, top = (height - 495 * scale) / 2;
  const [x, y] = view.exit ?? [Math.round(left + (currency ? 440 : 328) * scale),
    Math.round(top + (currency ? 411 : 447) * scale)];
  // "Return to Currency Wars" extends into the shorter labels' sample points.
  const edges = currency && view.language === 'en' ? [-77, -73, 73, 77] : [-70, -64, 64, 70];
  for (const dx of edges) {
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

// A long Currency Wars fight can still be on the battle HUD at four
// minutes. Only fresh evidence of ongoing combat buys another 30 s.
// Never extend explicit timeouts, button ages or post-victory waits.
function currencyBattleDeadline(start,end,capturedAt,options,stats) {
  if(options.timeoutMs!==undefined || stats.outcome || capturedAt<end-30_000 ||
      capturedAt>=end || end>=start+300_000)return end;
  stats.battleExtensionMs=(stats.battleExtensionMs??0)+30_000;
  return end+30_000;
}

// Exactly one result action per call. Never enter another battle, repeat a
// stage, choose a reward or confirm a quote, even if a caller supplies controls.
export async function runBattleResume(tab, options) {
  const { sessionId, cycleId, family, selectedStageId, signal, record, onReceipt,
    timeoutMs = family === 'currency' ? 240_000 : 90_000, intervalMs = 1500, now = Date.now } = options;
  if (!['relic', 'calyx', 'ornament', 'currency'].includes(family) ||
      !Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 5000 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > (family === 'currency' ? 300_000 : 120_000)) {
    throw new TypeError('需要指定战斗类型、有效观察间隔与时限。');
  }
  const cw = family === 'currency';
  // Planar's fine lettering can lose contrast at the usual 1200px fallback.
  const alternate = family === 'ornament' ? 1280 : 1200;
  const currency = cw && structuredClone(options.currency ?? {});
  const config = { family, selectedStageId, currency };
  const read = createFrameReader(options);
  const start = now();
  let end = start + timeoutMs;
  const stats = { observations: 0, repeats: 0, autoBattle: 0, unknown: 0 };
  const actions = [], receipts = [];
  let view, current, candidate, clickedAt;
  const finish = (mode, reason, next = mode === 'stop' ? 'stop' : 'review') => ({ mode, reason, next,
    view: mode === 'stop' ? undefined : view, actions, receipts, stats: { ...stats, elapsedMs: now() - start } });
  if (cw && (!validCurrencyResultScope(currency) || currency.finalNode)) {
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
    const settings = options.battleId === undefined ? null : battleControlGuard(tab,options);
    while (now() < end) {
      signal?.throwIfAborted();
      if (wait) await delay(Math.min(wait, end - now()), undefined, { signal });
      if (now() >= end) break;
      const preferredWidth = settings && !settings.closed && !actions.length && !candidate ? 1120 :
        candidate ? (candidate.preferredWidth === 1120 ? alternate : 1120)
        : misses % 2 ? alternate : 1120;
      const frame = await read(preferredWidth);
      const sequence = ++stats.observations;
      if (frame.mode === 'stop' || frame.mode === 'agent') return finish(frame.mode, frame.reason);
      signal?.throwIfAborted();
      if (now() >= end) break;
      wait = Math.min(intervalMs, 450);
      if (!actions.length && stats.outcome?.phase==='outcome-animation' &&
          stats.outcome.animationMs===undefined && now()-stats.outcome.capturedAt>5000)
        return finish('agent','战果动画后未出现可核实的按钮。');
      if (frame.mode === 'repeat') {
        stats.repeats++;
        if (candidate || misses || actions.length || stats.outcome) {
          if (++misses > 3) return finish('agent', '画面重复，无法确认结算或返回。');
        } else wait = intervalMs;
        continue;
      }
      const { width, height, capturedAt } = frame.observation;
      if (clickedAt !== undefined && capturedAt <= clickedAt) return finish('agent', '需要操作完成后的新截图。');
      const currencyView = cw && !actions.length && await classifyGameFrame(frame.rgba,{scope:'battle'});
      const outcome = currencyView && observeCurrencyOutcome(stats,currencyView,capturedAt,start);
      if (outcome && currencyView.phase==='outcome-animation') {
        view=currencyView;
        candidate=undefined;
        wait=Math.min(intervalMs,250);
        continue;
      }
      const setting = !actions.length && !outcome && await checkSettings(settings,frame,sequence,stats);
      if (['review','not-confirmed','already-attempted'].includes(setting)) {
        return finish('agent','战斗开关未确认，不重复点击。');
      }
      if (setting==='confirm' || setting==='sent' || setting==='resized') {
        candidate=undefined;
        wait=180;
        continue;
      }
      view = currencyView || await classifyGameFrame(frame.rgba, {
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
        if (cw && view.kind === 'currencyNotice' && view.family === 'currency') {
          return finish('agent', '已到货币战争节点提示，请核对本次选择或过场。', 'currency');
        }
        const next = cw ? (view.kind === 'preparation' && view.family === family && 'currency')
          : destinations[view.kind];
        if (next && (!view.stageKind || view.stageKind === family)) {
          return finish('done', '已确认结算后到达的页面。', next);
        }
        return finish('agent', '结算后到达其他页面，请核实下一步。');
      }
      if (!actions.length && ((view.kind === 'battle' && view.autoBattle === true) ||
          (cw && view.kind === 'currencyBattle'))) {
        candidate = undefined;
        misses = 0;
        stats.autoBattle++;
        if(cw)end=currencyBattleDeadline(start,end,capturedAt,options,stats);
        lastBattle = now();
        wait = settings && !settings.closed ? Math.min(500,intervalMs) : intervalMs;
        continue;
      }
      if (view.kind === 'unknown' || (actions.length && victoryFamily(view) === family)) {
        if (view.kind === 'unknown') stats.unknown++;
        // A label can survive only one of the two capture widths. Such a
        // loop used to reset misses on each first match until timeout.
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
      if (stats.outcome) stats.outcome.toActionMs = now() - stats.outcome.capturedAt;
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

const finale = [
  ['victory', 'node-result', 'settle', 'currency.settleRun'],
  ['rating', 'result-rating', 'next-rating', 'currency.nextRating'],
  ['team', 'result-team', 'next-team', 'currency.nextTeam'],
  ['damage', 'run-result', 'return-to-hub', 'currency.returnToHub'],
];

// An explicit, terminal-only flow. Never reuse the ordinary continue button,
// skip a receipt, infer victory from a grade, or retry an uncertain click.
export async function runCurrencyResults(tab, options) {
  const { sessionId, cycleId, now = Date.now, signal, record, onReceipt,
    intervalMs = 420, timeoutMs = 240_000 } = options;
  const currency = structuredClone(options.currency ?? {});
  const start = now();
  let end = start + timeoutMs;
  const stats = { observations: 0, repeats: 0, unknown: 0, battle: 0 };
  const actions = [], receipts = [];
  // A handoff can resume only at the explicitly reviewed page. Do not infer a
  // skipped page or reuse receipts from an earlier invocation.
  let index = finale.findIndex(([phase]) => phase === (currency.resumeAt ?? 'victory'));
  let current, first, lastClick = -Infinity, wait = 0, misses = 0, view;
  const finish = (mode, reason) => ({ mode, reason, next: mode === 'done' ? 'currency' : mode === 'stop' ? 'stop' : 'review',
    actions, receipts, view: mode === 'stop' ? undefined : view, stats: { ...stats, elapsedMs:now() - start } });
  if (!validCurrencyResultScope(currency) || !currency.finalNode || typeof onReceipt !== 'function' ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000 ||
      !Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 2000) {
    return finish('agent', '需要明确终关、无待选项、有效观察时限和逐页保存凭证的方法。');
  }
  const read = createFrameReader(options);
  const decide = createWorkflow({ sessionId, cycleId, flow:'currency', plan:currency.goal ?? {} }, { now });
  const driver = createCuaDriver({
    click(point) {
      actions.push({ action:current.controls[0].action });
      return tab.click(point);
    },
    getAXState: request => tab.getAXState(request),
  }, async () => current, { now, trainingCapture:record });
  try {
    const settings = index || options.battleId === undefined ? null : battleControlGuard(tab,options);
    while (now() < end) {
      signal?.throwIfAborted();
      if (wait) await delay(Math.min(wait, end - now()), undefined, { signal });
      if (now() >= end) break;
      const frame = await read(!index && !first && settings && !settings.closed ? 1120 :
        stats.observations % 2 ? 1280 : 1120);
      const sequence = ++stats.observations;
      if (frame.mode === 'stop' || frame.mode === 'agent') return finish(frame.mode, frame.reason);
      signal?.throwIfAborted();
      if (now() >= end) break;
      wait = intervalMs;
      if (!index && stats.outcome?.phase==='outcome-animation' &&
          stats.outcome.animationMs===undefined && now()-stats.outcome.capturedAt>5000)
        return finish('agent','战果动画后未出现可核实的按钮。');
      if (frame.mode === 'repeat') {
        first = undefined;
        stats.repeats++;
        if (++misses > 10) return finish('agent','结算画面一直未更新。');
        continue;
      }
      const { rgba, jpeg, observation } = frame;
      const { capturedAt, width, height } = observation;
      if (capturedAt <= lastClick) return finish('agent','缺少操作后的新画面。');
      view = await classifyGameFrame(rgba, { scope:'battle' });
      const outcome = !index && observeCurrencyOutcome(stats,view,capturedAt,start);
      if (outcome && view.phase==='outcome-animation') {
        first=undefined;
        wait=Math.min(intervalMs,250);
        continue;
      }
      const setting = !index && !outcome && await checkSettings(settings,frame,sequence,stats);
      if (['review','not-confirmed','already-attempted'].includes(setting)) {
        return finish('agent','战斗开关未确认，不重复点击。');
      }
      if (setting==='confirm' || setting==='sent' || setting==='resized') {
        first=undefined;
        wait=180;
        continue;
      }
      if (!index && (view.kind === 'currencyBattle' || view.kind === 'battle' && view.autoBattle)) {
        first = undefined;
        misses = 0;
        stats.battle++;
        end=currencyBattleDeadline(start,end,capturedAt,options,stats);
        wait = Math.max(wait, 950);
        continue;
      }
      if (index === 1 && actions.length && currency.runMode === 'standard' &&
          view.kind === 'currencyNotice' && view.phase === 'promotion') {
        first = undefined;
        stats.promotionFrames = (stats.promotionFrames ?? 0) + 1;
        if (++misses > 24) return finish('agent','职级动画后未出现可核实的下一步。');
        continue;
      }
      if (view.kind === 'unknown' || (actions.length && view.kind === 'currencyResult' && view.phase === finale[index - 1][0])) {
        first = undefined;
        stats.unknown += Number(view.kind === 'unknown');
        if (++misses > 12) return finish('agent','结算页没有按预期切换，保留最后一次操作。');
        continue;
      }
      if (index === finale.length && view.kind === 'currencyHub') return finish('done','已保存本局记录并返回货币战争首页。');
      const step = finale[index];
      if (!step || view.kind !== 'currencyResult' || view.phase !== step[0]) {
        return finish('agent','当前页面与本局结算顺序不符。');
      }
      if (view.language === 'en' && (currency.runMode !== 'standard' || currency.version !== '4.8')) {
        return finish('agent','英文终局目前仅核验过 4.8 标准博弈。');
      }
      const [phase, screen, button, action] = step;
      const at = resultButton(rgba, view, true);
      if (!at || observation.readOnly) return finish('agent','未核实可用的结算控件。');
      const buttonY = at[1] / rgba.height;
      if (!first) {
        first = { width, height, capturedAt, language:view.language, buttonY };
        continue;
      }
      if (first.width !== width || first.height !== height || first.language !== view.language ||
          Math.abs(first.buttonY - buttonY) > .005 || now() - first.capturedAt > 15_000) {
        return finish('agent','两次画面的点击区域不一致或画面过期。');
      }
      const capture = { width:rgba.width, height:rgba.height, left:0, top:0, sourceWidth:width, sourceHeight:height };
      current = { flow:'currency', version:currency.version, season:currency.season, runMode:currency.runMode,
        screen, buttons:[button], victory:true, finalNode:true, pendingChoice:false, jpeg,
        controls:[{ action, enabled:true, at, sequence, capture }],
        observation:{ ...observation, sequence, stateKey:screen, screenVerified:true } };
      const receipt = { source:'currency-' + phase, family:'currency', capturedAt };
      await onReceipt({ ...receipt }, Buffer.from(jpeg));
      receipts.push(receipt);
      current.resultRecorded = true;
      const observed = await driver.observe();
      const decision = decide(observed);
      if (decision.mode !== 'action' || decision.action !== action) return finish('agent',decision.reason);
      signal?.throwIfAborted();
      if (now() >= end) break;
      if (!index && stats.outcome) stats.outcome.toActionMs = now() - stats.outcome.capturedAt;
      await driver.execute(decision, observed);
      lastClick = now();
      first = undefined;
      misses = 0;
      index++;
    }
    return finish('agent','终局结算观察超时。');
  } catch (error) {
    return finish('agent',error.message);
  }
}
