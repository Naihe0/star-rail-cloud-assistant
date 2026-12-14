/**
 * Pure daily planner. frame.flow is "daily", frame.screen is one of the switch
 * cases below, and frame.daily contains normalized evidence. The host checks
 * account, reset cycle and freshness. Every button action also needs its name
 * in daily.visibleActions on THIS screen. No action is a coordinate or macro.
 *
 * training: {activity, tiers: [100,200,300,400,500].map(...)}. Tier values
 * are "locked", "claimable" or "claimed", in threshold order. cards are
 * {id, status: "claimable"|"incomplete"|"claimed"|"capped"} with semantic IDs.
 * "capped" describes the whole-day cap shown in place of a card's own status.
 * cardsComplete is false when any fully visible card could not be read.
 * Supply status is "claimed", "notEntitled", "claimable" or
 * unknown. A free claim additionally needs freeClaim:true and rewardJade:90.
 *
 * plan: {stageIds: [approved stage + difficulty IDs in preference order],
 * preferredStageKinds?: ("relic"|"ornament"|"calyx")[], drainAfterCap?: boolean,
 * teamPresetId?: string, maxRunsPerBatch?: integer,
 * maxPowerPerBatch?: integer, stopAfterBatch?: boolean}. Both optional batch
 * caps must be positive safe integers. Stage rows are {id, kind:
 * "ornament"|"relic"|"calyx", cost, maxRuns, doubleRemaining}; zero means the
 * bonus is verified absent/exhausted. Among affordable approved stages, prefer
 * the specified kinds equally, then remaining double rewards, then stageIds order.
 * Guide/setup need all approved rows for
 * comparison and ordinaryPower (excludes reserve). Setup additionally needs
 * selectedStageId, selectedRuns, quickRefill and, before starting, powerSource:
 * "ordinary" and quotedCost. A count change always requires a new quote.
 * The party screen repeats the quote checks before entry and shows preset
 * IDs, selectedPresetId and teamVerified (the actual members were checked).
 * On later screens selectedStageId identifies the actual stage in progress.
 */
export const dailyActions = Object.freeze([
  'daily.openGuide', 'daily.openTraining', 'daily.openSupplyStatus',
  'daily.claimSupply', 'daily.claimCard', 'daily.claimTier',
  'daily.openAssignments', 'daily.collectAssignments', 'daily.returnToHud',
  'daily.dismissReward', 'daily.openStaminaGuide', 'daily.openStage',
  'daily.disableQuickRefill', 'daily.setRuns', 'daily.startStage',
  'daily.selectTeamPreset', 'daily.enterStage', 'daily.engageEnemy',
  'daily.enableAutoBattle', 'daily.waitForBattle', 'daily.leaveResult',
]);

const agent = reason => ({ mode: 'agent', reason });
const done = reason => ({ mode: 'done', reason });
const count = n => Number.isSafeInteger(n) && n >= 0;
const validId = id => typeof id === 'string' && id.trim().length > 0;
const costs = new Map([['ornament', 40], ['relic', 40], ['calyx', 10]]);
const closedSupply = status => status === 'claimed' || status === 'notEntitled';

function act(d, action, reason, params) {
  if (!Array.isArray(d.visibleActions) || !d.visibleActions.includes(action)) {
    return agent('当前画面没有核实对应控件或状态。');
  }
  return params ? { mode: 'action', action, params, reason } : { mode: 'action', action, reason };
}

function validTraining(t) {
  return t && count(t.activity) && t.activity <= 500 &&
    Array.isArray(t.tiers) && t.tiers.length === 5 &&
    Array.from(t.tiers).every((state, i) => (i + 1) * 100 > t.activity
      ? state === 'locked' : state === 'claimable' || state === 'claimed');
}

function afterTraining(d) {
  if (!closedSupply(d.supplyStatus)) {
    if (Array.isArray(d.visibleActions) && !d.visibleActions.includes('daily.openSupplyStatus') &&
        d.visibleActions.includes('daily.returnToHud')) {
      return act(d, 'daily.returnToHud', '返回主界面查看当日列车补给状态。');
    }
    return act(d, 'daily.openSupplyStatus', '核对此周期列车补给的领取状态。');
  }
  if (d.plan?.drainAfterCap === true) {
    if (!count(d.ordinaryPower)) return agent('需要读取当前普通开拓力。');
    if (d.ordinaryPower >= 10) {
      return act(d, 'daily.openStaminaGuide', '继续已授权的普通开拓力刷取。');
    }
  }
  return done('每日实训五档与列车补给均已核清。');
}

function training(d) {
  if (!validTraining(d.training)) return agent('活跃度与五档奖励状态缺失或不一致。');
  const { activity, tiers } = d.training;
  const tier = tiers.indexOf('claimable');
  const claimTier = () => act(d, 'daily.claimTier', '领取当前可领档位，随后复核五档状态。', { threshold: (tier + 1) * 100 });
  if (activity === 500) return tier !== -1 ? claimTier() : afterTraining(d);
  if (d.cards === undefined && tier !== -1) return claimTier();
  if (!Array.isArray(d.cards) || !Array.from(d.cards).every(c => c && validId(c.id) &&
      ['claimed', 'claimable', 'incomplete'].includes(c.status)) ||
      new Set(d.cards.map(c => c.id)).size !== d.cards.length) {
    return tier !== -1 ? claimTier() : agent('需要重新辨认任务卡及各卡领取状态。');
  }
  const visible = Array.isArray(d.visibleActions) ? d.visibleActions : [];
  const ready = d.cards.find(c => c.status === 'claimable');
  if (ready && visible.includes('daily.claimCard')) {
    return act(d, 'daily.claimCard', '按当前任务卡领取活跃度。', { cardId: ready.id });
  }
  if (ready || d.cardsComplete === false) {
    return tier !== -1 ? claimTier() : agent('需要确认其余任务卡或可领取的按钮。');
  }
  const pending = new Set(d.cards.filter(c => c.status === 'incomplete').map(c => c.id));
  if (pending.has('assignment') && d.assignmentReady === true && visible.includes('daily.openAssignments')) {
    return act(d, 'daily.openAssignments', '领取已完成的派遣以推进实训。');
  }
  if (pending.has('assignment') && d.plan?.checkAssignments === true && tier === -1 &&
      visible.includes('daily.openAssignments')) {
    return act(d, 'daily.openAssignments', '从本帧的派遣任务卡打开派遣，核对可领奖励。');
  }
  if (pending.has('spendPower') || pending.has('defeatEnemies')) {
    if (count(d.ordinaryPower) && d.ordinaryPower >= 10 && d.plan?.stageIds?.length &&
        visible.includes('daily.openStaminaGuide')) {
      return act(d, 'daily.openStaminaGuide', '通过已批准的副本完成体力或战斗任务。');
    }
  }
  return tier !== -1 ? claimTier() : agent('当前任务卡需要另选完成方式。');
}

function stageChoice(d) {
  const ids = d.plan?.stageIds;
  if (d.plan?.drainAfterCap !== true && (!validTraining(d.training) || d.training.activity === 500)) return;
  if (!Array.isArray(ids) || !ids.length || !Array.from(ids).every(validId) ||
      new Set(ids).size !== ids.length || !Array.isArray(d.stages) || !count(d.ordinaryPower)) return;
  const powerBudget = Math.min(d.ordinaryPower, d.plan.maxPowerPerBatch ?? d.ordinaryPower);
  let best;
  for (const id of ids) {
    const rows = d.stages.filter(s => s?.id === id);
    if (rows.length !== 1) return;
    const [stage] = rows;
    if (!costs.has(stage.kind) || stage.cost !== costs.get(stage.kind) ||
        !count(stage.maxRuns) || !count(stage.doubleRemaining)) return;
    let runs = Math.min(Math.floor(powerBudget / stage.cost), stage.maxRuns, d.plan.maxRunsPerBatch ?? stage.maxRuns);
    if (stage.doubleRemaining) runs = Math.min(runs, stage.doubleRemaining);
    if (runs === 0) continue;
    const preferred = d.plan.preferredStageKinds?.includes(stage.kind);
    const priority = (preferred ? 2 : 0) + (stage.doubleRemaining > 0 ? 1 : 0);
    if (!best || priority > best.priority) best = { stage, runs, priority };
  }
  return best;
}

function prepareStage(d, party) {
  const choice = stageChoice(d);
  if (!choice || d.selectedStageId !== choice.stage.id) return agent('当前副本、奖励余量或授权目标需要复核。');
  if (d.quickRefill === true) return act(d, 'daily.disableQuickRefill', '关闭快捷补充，再重新核对消耗。');
  if (d.quickRefill !== false || !count(d.selectedRuns)) return agent('快捷补充状态或挑战次数不清。');
  const { stage, runs } = choice;
  if (!party && d.selectedRuns !== runs) {
    return act(d, 'daily.setRuns', '按普通开拓力、双倍余量和界面上限设置次数。', { stageId: stage.id, runs });
  }
  const cost = stage.cost * runs;
  if (d.selectedRuns !== runs || d.powerSource !== 'ordinary' || d.quotedCost !== cost) {
    return agent('当前结算报价、次数或开拓力来源未能对应。');
  }
  if (party) {
    const preset = d.plan?.teamPresetId;
    if (!validId(preset)) return agent('需要已批准的队伍预设。');
    if (d.selectedPresetId !== preset) {
      if (!Array.isArray(d.visiblePresetIds) || !d.visiblePresetIds.includes(preset)) {
        return agent('当前画面未找到已批准的队伍。');
      }
      return act(d, 'daily.selectTeamPreset', '切换到已批准的队伍预设。', { presetId: preset });
    }
    if (d.teamVerified !== true) return agent('需要核对当前出战队员。');
  }
  return act(d, party ? 'daily.enterStage' : 'daily.startStage', '普通开拓力报价已核对。', { stageId: stage.id, runs, cost });
}

function hasApprovedStage(d) {
  return validId(d.selectedStageId) && Array.isArray(d.plan?.stageIds) &&
    d.plan.stageIds.includes(d.selectedStageId);
}

export function decideDaily(frame) {
  if (frame?.flow !== 'daily' || !frame.daily || typeof frame.daily !== 'object') {
    return agent('需要已识别的每日流程画面。');
  }
  const d = frame.daily;
  if (d.plan && Object.hasOwn(d.plan, 'preferredStageKinds') &&
      (!Array.isArray(d.plan.preferredStageKinds) || !Array.from(d.plan.preferredStageKinds).every(kind => costs.has(kind)))) {
    return agent('请在体力计划中设置可识别的材料类别。');
  }
  for (const key of ['maxRunsPerBatch', 'maxPowerPerBatch']) {
    if (d.plan && Object.hasOwn(d.plan, key) && (!Number.isSafeInteger(d.plan[key]) || d.plan[key] < 1)) {
      return agent('本批授权上限需要为正整数。');
    }
  }
  if (d.plan && Object.hasOwn(d.plan, 'stopAfterBatch') && typeof d.plan.stopAfterBatch !== 'boolean') {
    return agent('需要确认是否在本批结束后停止。');
  }
  switch (frame.screen) {
    case 'daily.hud':
    case 'daily.guide':
      if (validTraining(d.training) && d.training.activity === 500 && d.training.tiers.every(t => t === 'claimed')) {
        return afterTraining(d);
      }
      return frame.screen === 'daily.hud' ? act(d, 'daily.openGuide', '打开指南核对当日任务。')
        : act(d, 'daily.openTraining', '打开每日实训。');
    case 'daily.training':
      return training(d);
    case 'daily.supply':
      if (closedSupply(d.supplyStatus)) return act(d, 'daily.returnToHud', '本周期补给状态已确认。');
      if (d.supplyStatus === 'claimable' && d.freeClaim === true && d.rewardJade === 90) {
        return act(d, 'daily.claimSupply', '领取画面上明确可领的当日免费补给。');
      }
      return agent('需要核对补给领取状态、免费标记与奖励数量。');
    case 'daily.assignments':
      if (!count(d.readyCount)) return agent('派遣完成数量不明。');
      return d.readyCount > 0 ? act(d, 'daily.collectAssignments', '统一领取已完成派遣。')
        : act(d, 'daily.returnToHud', '派遣已核对，返回核查实训。');
    case 'daily.reward':
      if (!['assignment', 'expressSupply', 'activityTier'].includes(d.rewardSource) || d.itemsVerified !== true) {
        return agent('需要辨认奖励来源并核对物品。');
      }
      return act(d, 'daily.dismissReward', '奖励已核对，关闭结果页。');
    case 'daily.staminaGuide': {
      const reachedCap = validTraining(d.training) && d.training.activity === 500;
      const finishedSpending = count(d.ordinaryPower) && d.ordinaryPower < 10;
      if (finishedSpending || (reachedCap && d.plan?.drainAfterCap !== true)) {
        if (reachedCap && d.training.tiers.every(t => t === 'claimed') && closedSupply(d.supplyStatus)) {
          return done('每日实训、当日补给与可执行的体力目标均已核清。');
        }
        if (Array.isArray(d.visibleActions) && d.visibleActions.includes('daily.openTraining')) {
          return act(d, 'daily.openTraining', '返回每日实训核对新达成的任务卡。');
        }
        return act(d, 'daily.returnToHud', '返回主界面重新核对每日实训。');
      }
      const choice = stageChoice(d);
      if (!choice) return agent('需要可负担且已批准的副本和完整的加成、消耗信息。');
      return act(d, 'daily.openStage', '按本次计划的类别偏好、双倍加成和关卡顺序选关。', { stageId: choice.stage.id });
    }
    case 'daily.staminaSetup':
    case 'daily.party':
      return prepareStage(d, frame.screen === 'daily.party');
    case 'daily.encounter':
      if (hasApprovedStage(d) && d.enemyVerified === true) {
        return act(d, 'daily.engageEnemy', '目标副本敌人已进入攻击范围。');
      }
      return agent('需要定位当前副本中的敌人。');
    case 'daily.battle':
      if (!hasApprovedStage(d) || typeof d.autoBattle !== 'boolean') return agent('需要辨认副本和战斗状态。');
      return d.autoBattle ? act(d, 'daily.waitForBattle', '等待自动战斗结算。')
        : act(d, 'daily.enableAutoBattle', '开启当前副本的自动战斗。');
    case 'daily.staminaResult':
      if (!hasApprovedStage(d) || d.victory !== true || d.resultVerified !== true) return agent('需要核实副本结算。');
      return act(d, 'daily.leaveResult', '离开已核验的结算页，重新核对余量与目标。');
    default:
      return agent('当前画面需要人工判断。');
  }
}
