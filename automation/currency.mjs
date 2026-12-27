/**
 * One observation in, at most one semantic action out. The caller handles capture,
 * authorization, safety overlays and checking the resulting screen after each action.
 * Buttons are enabled control IDs from the current UI, never stored coordinates.
 *
 * Common fields: version ("4.7" or "4.8"), season ("Voyage Into the Canvas"), screen, buttons[].
 * goal.kind: "weekly", "rank" or "season". goal.runMode ("standard" or "overclock")
 * permits play in that chosen mode. Omitting it allows a claim-only task.
 * goal.rewardPage and goal.rewardIds[] identify exactly which FREE rows may be claimed.
 * goalSatisfied=true means the requested target AND every requested claim are confirmed.
 *
 * Play screens: runMode, plus savedMode/savedNode on "mode-select"; formationReady,
 * goalConditionsMet (requirements for starting this fight), and pendingChoice=false
 * on "preparation"; autoBattle on "battle"; victory/finalNode on "node-result";
 * resultRecorded on "run-result". pendingChoice=true anywhere suspends automation.
 * Reward rows: claim={page, ids, free, claimable}. ids lists ALL affected row IDs,
 * including bundled rows. On "reward-receipt", hand the popup to the agent for
 * reading and archiving the actual award before updating goalSatisfied.
 */
export const currencyActions = Object.freeze([
  'currency.resume', 'currency.startBattle', 'currency.waitForBattle',
  'currency.continueNode', 'currency.settleRun', 'currency.returnToHub', 'currency.claim',
  'currency.nextRating', 'currency.nextTeam',
]);

const rewardPages = new Map([
  ['weekly', ['weekly']],
  ['rank', ['rank']],
  ['season', ['guide', 'ascension', 'expected-profit', 'bond', 'index']],
]);

const agent = reason => ({ mode: 'agent', reason });

// Recognition only. A result animation, partial clear or grade cannot bind
// a control. The battle workflows independently verify the exact next page.
export function isCurrencyOutcome(view) {
  return view?.family==='currency' && !view.assist &&
    (['battleResult','currencyResult'].includes(view.kind) ||
      view.kind==='currencyNotice' && ['incomplete','promotion','outcome-animation'].includes(view.phase));
}

// Only the destination of an already acknowledged ordinary result. Never
// an action page, an initial entry point or a final settlement receipt.
export function isCurrencyIntermission(view) {
  return view?.family==='currency' && !view.assist &&
    (view.kind==='bossPreview' || view.kind==='planeTransition' ||
      isCurrencyDecision(view));
}

export function isCurrencyDecision(view) {
  return view?.family==='currency' && !view.assist && view.kind==='choice' &&
    ['hacker','black-market','duet','trailblazer-store'].includes(view.choiceKind) && view.readOnly===true;
}

export function standardRankRun(c) {
  return supportsCurrencySeason(c) && c.version==='4.8' && c.runMode==='standard' &&
    c.goal?.kind==='rank' && c.goal.runMode==='standard' && c.pendingChoice===false &&
    c.goalSatisfied!==true;
}

// Both the browser and the native verifier check scope before reading receipts.
export function validCurrencyResultScope(c) {
  return supportsCurrencySeason(c) &&
    typeof c.finalNode === 'boolean' && c.pendingChoice === false && c.goalSatisfied !== true &&
    (c.resumeAt === undefined || c.finalNode && (['rating','team','damage'].includes(c.resumeAt) ||
      standardRankRun(c) && ['eliminated','loss-rating','loss-team'].includes(c.resumeAt))) &&
    ['standard', 'overclock'].includes(c.runMode) && c.goal?.runMode === c.runMode &&
    rewardPages.has(c.goal.kind) && (c.goal.kind !== 'rank' || c.runMode === 'standard');
}

// Only an ongoing standard rank run that delegated the entire ordinary
// node can resume a non-terminal loss. A result-only watch, a final node
// or an ambiguous result must still be handed over.
export function canContinueCurrencyLoss(currency,view) {
  return validCurrencyResultScope(currency) && currency.version==='4.8' &&
    currency.goal.kind==='rank' && currency.finalNode===false && currency.startBattle===true &&
    currency.afterBattle==='collect' && view?.family==='currency' && view.kind==='currencyNotice' &&
    view.phase==='incomplete' && view.language==='zh' && view.continuable===true && !view.assist;
}

function button(frame, id, action, reason, params) {
  if (!Array.isArray(frame.buttons) || !frame.buttons.includes(id)) {
    return agent('当前画面缺少可用的目标按钮，复核文字与可点击状态。');
  }
  return params ? { mode: 'action', action, params, reason } : { mode: 'action', action, reason };
}

function claimReward(frame) {
  const { goal, claim } = frame;
  if (!claim || claim.claimable !== true || claim.free !== true ||
      !rewardPages.get(goal.kind).includes(claim.page) || claim.page !== goal.rewardPage ||
      !Array.isArray(goal.rewardIds) || !Array.isArray(claim.ids) || !claim.ids.length ||
      !claim.ids.every(id => typeof id === 'string' && id.trim() && goal.rewardIds.includes(id))) {
    return agent('核对领奖页、可领状态以及按钮涵盖的每个目标。');
  }
  return button(frame, 'claim', 'currency.claim', '领取选定目标已开放的免费奖励。',
    { page: claim.page, rewardIds: [...claim.ids] });
}

export function supportsCurrencySeason(frame) {
  return ['4.7', '4.8'].includes(frame?.version) && frame.season === 'Voyage Into the Canvas';
}

export function decideCurrency(frame) {
  if (!supportsCurrencySeason(frame)) {
    return agent('核对版本、赛季名称和当前规则，再选择流程。');
  }
  const { goal } = frame;
  if (!rewardPages.has(goal?.kind)) return agent('先从当前进度选定周积分、段位或赛季目标。');
  if (frame.pendingChoice === true) return agent('先处理画面中的玩法选择。');
  if (frame.screen === 'reward-receipt') return agent('读取实得物品及星琼数量并留存压缩凭证。');
  if (frame.goalSatisfied === true) return { mode: 'done', reason: '目标与其指定领奖状态均已核实。' };
  if (frame.screen === 'rewards') return claimReward(frame);

  if (!['standard', 'overclock'].includes(goal.runMode) || frame.runMode !== goal.runMode ||
      (goal.kind === 'rank' && frame.runMode !== 'standard')) {
    return agent('核对授权的对局模式。提升段位需要标准博弈。');
  }
  switch (frame.screen) {
    case 'mode-select':
      if (frame.savedMode !== frame.runMode || typeof frame.savedNode !== 'string' || !frame.savedNode.trim()) {
        return agent('核对存档模式和节点，决定是否开局。');
      }
      return button(frame, 'resume', 'currency.resume', '继续当前模式中已有节点的存档。');
    case 'preparation':
      if (frame.placement?.warnings?.length || frame.placementCheck?.status==='blocked' ||
          frame.placementCheck?.status==='review') {
        return agent('先确认每名角色的前后台技能生效，核对站位后再开战。');
      }
      if (frame.formationReady !== true || frame.goalConditionsMet !== true || frame.pendingChoice !== false) {
        return agent('检查阵容、上阵光环、羁绊和未处理的整备选项。');
      }
      return button(frame, 'start-battle', 'currency.startBattle', '阵容已确认，当前开战条件满足。');
    case 'battle':
      if (frame.autoBattle !== true) return agent('确认当前是否正在自动战斗。');
      return { mode: 'action', action: 'currency.waitForBattle', params: { milliseconds: 3000 },
        reason: '自动战斗进行中，短等一次后复核画面。' };
    case 'node-result':
      if(frame.victory===false && frame.finalNode===true && frame.resultRecorded===true &&
          frame.eliminated===true && frame.resultPhase==='eliminated' && standardRankRun(frame))
        return button(frame,'settle','currency.settleRun','已保存挑战结束页，查看本局评级。');
      if(frame.victory===false && canContinueCurrencyLoss(frame,frame.outcome))
        return button(frame,'continue-node','currency.continueNode','普通节点失利，已确认小队仍有生命和继续挑战按钮。');
      if (frame.victory !== true) return agent('核对胜负和可选的结算方式。');
      if (frame.finalNode === false) {
        return button(frame, 'continue-node', 'currency.continueNode', '普通节点已胜利，进入下一节点后重新识别。');
      }
      if (frame.finalNode === true) {
        return button(frame, 'settle', 'currency.settleRun', '终关已胜利，查看本局结算。');
      }
      return agent('核对当前节点是否为终关。');
    case 'result-rating':
    case 'result-team':
      if(frame.victory===false && frame.eliminated===true && frame.resultRecorded===true &&
          frame.finalNode===true && standardRankRun(frame) &&
          frame.resultPhase===(frame.screen==='result-rating'?'loss-rating':'loss-team'))
        return frame.screen==='result-rating'
          ? button(frame,'next-rating','currency.nextRating','已保存落败评级，查看阵容。')
          : button(frame,'next-team','currency.nextTeam','已保存晋升结果和阵容，查看战报。');
      if (frame.finalNode !== true || frame.victory !== true || frame.pendingChoice !== false ||
          frame.resultRecorded !== true) return agent('先核对终局胜利、待选项和当前页凭证。');
      return frame.screen === 'result-rating'
        ? button(frame, 'next-rating', 'currency.nextRating', '已记录评级，查看阵容。')
        : button(frame, 'next-team', 'currency.nextTeam', '已记录阵容，查看战报。');
    case 'run-result':
      if (frame.resultRecorded !== true) return agent('先读取本局的等级、评级和目标进度。');
      return button(frame, 'return-to-hub', 'currency.returnToHub', '本局结果已记录，返回货币战争首页。');
    default:
      return agent('读取当前页面并决定商店、经济、升级、路线、阵容或新机制的下一步。');
  }
}
