import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';

// Agent-approved, one frame and one control per call. Only the existing
// daily planner can authorize the quote, team and action. No input retry.
const setup = ['daily.disableQuickRefill', 'daily.setRuns', 'daily.startStage'];
const party = ['daily.selectTeamPreset', 'daily.enterStage'];
const handoff = reason => ({ mode: 'agent', reason });

// This guard can veto conflicting observations only. Never populate a
// missing field in a reviewed plan from OCR or a detector prediction.
export function stageConflict(ui, daily, selected) {
  if (ui?.status !== 'ready' || ui.readOnly !== true) return '模型未就绪，请复核副本设置。';
  if (ui.covered) return '检测到遮挡，请先复核当前弹窗。';
  const {power,quote,runs} = ui.amounts ?? {};
  const different = (measured,checked) => Number.isSafeInteger(measured) &&
    Number.isSafeInteger(checked) && measured !== checked;
  if (different(power?.value, daily.ordinaryPower)) return '当前普通开拓力与复核记录不一致。';
  if (different(quote?.value, daily.quotedCost)) return '当前总报价与复核记录不一致。';
  if (different(runs?.value, daily.selectedRuns) || different(runs?.maximum, selected.maxRuns)) {
    return '当前次数或上限与复核记录不一致。';
  }
}

export function createStageOperator({ game, observe }, { sessionId, cycleId, plan, guardUi }) {
  if (guardUi !== undefined && typeof guardUi !== 'boolean') throw TypeError('invalid-stage-ui-guard');
  const step = game.start({ flow: 'daily', sessionId, cycleId, plan: structuredClone(plan) });
  let busy = false;
  return async function advance(review) {
    if (busy) throw Error('native-stage-busy');
    if (typeof review !== 'function') throw TypeError('Requires current-frame stage evidence');
    busy = true;
    try {
      // Load before the capture. A cold model may outlive a one-use ticket.
      if (guardUi === true && (await game.prepareUiDetector()).status !== 'ready') {
        return handoff('本次要求复核数字，界面模型未就绪。');
      }
      const frame = await observe({ preferredWidth: 1200 });
      const { observation: meta, jpeg } = frame;
      if (frame.mode === 'stop') return frame;
      if (!jpeg || meta?.sessionId !== sessionId || meta.cycleId !== cycleId || meta.auth !== 'ready' ||
          meta.blocker !== 'none' || meta.screenVerified !== true) return handoff('请重新核对账号、周期与遮挡。');
      const view = await game.inspect(jpeg, { scope: 'stage', screenAssist: false });
      const team = view.kind === 'party';
      if (view.assist || (!team && view.kind !== 'stageSetup')) return handoff('未确认副本设置或队伍页。');
      const { width, height } = await decodeTrainingJpeg(jpeg);
      const evidence = await review({ jpeg: Buffer.from(jpeg), width, height, view: structuredClone(view) });
      const { daily, action, at, params } = evidence ?? {};
      if (!daily || !(team ? party : setup).includes(action) ||
          !Array.isArray(at) || at.length !== 2 || !at.every(Number.isSafeInteger) ||
          at[0] < 0 || at[0] >= width || at[1] < 0 || at[1] >= height) {
        return handoff('当前帧缺少已核实的操作。');
      }
      const selected = Array.isArray(daily.stages) && daily.stages.find(row => row?.id === daily.selectedStageId);
      if (!selected || (!team && view.stageKind !== selected.kind)) return handoff('副本类型与当前计划不符。');
      if (!team && (guardUi === true || (guardUi !== false && game.uiModel?.status === 'ready'))) {
        let ui;
        try { ui = await game.inspectUiObjects(jpeg); }
        catch { return handoff('本次界面复核失败，请重新检查设置。'); }
        const conflict = stageConflict(ui,daily,selected);
        if (conflict) return handoff(conflict);
      }
      const capture = { width, height, left: 0, top: 0, sourceWidth: meta.width, sourceHeight: meta.height };
      const stateKey = JSON.stringify([view.kind, daily.selectedStageId, daily.selectedRuns, daily.quotedCost,
        daily.quickRefill, daily.ordinaryPower, daily.selectedPresetId]);
      const { plan: ignored, ...conditions } = daily;
      return await step({ ...frame, observation: { ...meta, stateKey },
        screen: team ? 'daily.party' : 'daily.staminaSetup', daily: { ...conditions, visibleActions: [action] },
        controls: [{ action, params, at, capture, enabled: true }] });
    } finally { busy = false; }
  };
}
