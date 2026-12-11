// Read-only choice comparison. Every candidate ID belongs to the current options
// screen. The caller identifies candidates and owns the final choice.
import { lookupContent } from './content/catalog.mjs';

const du = { mode: 'arcadian_chronicles', version: '4.7' };
const cw = { mode: 'currency_overclock_voyage', version: '4.7' };
const windowRecord = lookupContent('window-of-fortune', du);
const fortuneWindow = windowRecord.en;
const snowRecord = lookupContent('10274', du);
const snowGlobe = snowRecord.en;
const cog = lookupContent('9967', du);
const collab = lookupContent('9049', du);
const wealth = lookupContent('wealth', du);
const equationRecord = lookupContent('9405', du);
const equation = { name: equationRecord.en, ...equationRecord.fields.requiredPaths };
const names = { hunt: '巡猎', elation: '欢愉' };
const fortuneDomains = windowRecord.fields.triggerDomains;
const domains = new Set([...fortuneDomains, 'blank', 'combat', 'elite', 'wealth', 'store', 'adventure', 'forge', 'boss', 'respite']);
const investmentGoals = ['obstinate', 'trauma-team', 'market-vitality'].map(id => lookupContent(id, cw).fields.goal);
const counter = lookupContent('counter', cw);
const counterTiers = counter.fields.thresholds;
const count = value => Number.isSafeInteger(value) && value >= 0;

function assess(id, reasons, evidence, priority = 0, missing = []) {
  return { id, reasons, evidence, priority, missing };
}

function route(candidate, state) {
  const domain = candidate.domain;
  if (!domains.has(domain)) return assess(candidate.id, [], [], 0, ['核对这张路牌上的区域类型。']);
  const reasons = [], evidence = [];
  let priority = 0;
  if (state.mask === 'Camera Mask' && candidate.highlighted === true) {
    reasons.push('相机面具已装备，当前路牌有推荐标记。');
    evidence.push(...lookupContent('camera-mask', du).fieldSources.recommendedWaypointsHighlighted);
    priority = 1;
  }
  if (Array.isArray(state.curios) && state.curios.includes(fortuneWindow) && fortuneDomains.includes(domain)) {
    reasons.push('Window of Fortune 在进入事件、奖励或异常域时生效，获得并失去各一件奇物，并累计暴伤。');
    evidence.push(...windowRecord.fieldSources.triggerDomains);
    priority = 2;
  }
  if (state.preferredDomain === domain) {
    reasons.push('符合本次指定的区域偏好。');
    priority = 3;
  }
  if (domain === 'wealth' && candidate.level === wealth.fields.documentedLevel) {
    reasons.push('一级财富域的路牌说明列有宇宙碎片宝箱和游乐设施。');
    evidence.push(...wealth.fieldSources.chestsContain);
  }
  if (Array.isArray(state.curios) && state.curios.includes(cog.en) && count(state.fragments)) {
    const onEntry = state.fragments + cog.fields.fragmentsPerDomain;
    if (onEntry > cog.fields.destructionAbove) {
      const forecast = state.fragments > cog.fields.destructionAbove
        ? `当前余额 ${state.fragments} 已超过`
        : `若进域获得 ${cog.fields.fragmentsPerDomain} 碎片，预计余额 ${onEntry}，超过`;
      reasons.push(`${forecast}齿轮卡面的 ${cog.fields.destructionAbove} 阈值。卡面写明触发损毁时扣 ${cog.fields.fragmentLoss} 碎片，结算时机须按实机回执确认。`);
      evidence.push(...cog.fieldSources.fragmentLoss);
    }
  }
  if (!reasons.length) reasons.push('当前已知条件没有给这张路牌额外优先级。');
  return assess(candidate.id, reasons, evidence, priority);
}

function blessing(candidate, state) {
  const record = lookupContent(candidate.name, { ...du, kind: 'blessing' });
  const recordedPath = record?.fields.path.toLowerCase();
  if (recordedPath && candidate.path && recordedPath !== candidate.path) {
    return assess(candidate.id, [], record.fieldSources.path, 0, ['候选名称和命途不对应，请复核本帧。']);
  }
  const path = candidate.path || recordedPath;
  if (!path) return assess(candidate.id, [], [], 0, ['从本帧读取该祝福的命途。']);
  const evidence = [...equationRecord.fieldSources.requiredPaths];
  if (recordedPath) evidence.push(...record.fieldSources.path);
  if (state.equation !== equation.name || !count(state.paths?.hunt) || !count(state.paths?.elation)) {
    return assess(candidate.id, [], evidence, 0, ['核对当前方程及巡猎、欢愉的已有祝福数。']);
  }
  const before = state.paths;
  if (before.hunt >= equation.hunt && before.elation >= equation.elation) {
    return assess(candidate.id, ['Comet Handler 已展开，比较祝福自身效果。'], evidence);
  }
  if (!Object.hasOwn(names, path) || before[path] >= equation[path]) {
    return assess(candidate.id, ['这张祝福不能补足当前方程缺口。'], evidence);
  }
  const other = path === 'hunt' ? 'elation' : 'hunt';
  const after = before[path] + 1;
  const expands = after >= equation[path] && before[other] >= equation[other];
  const reasons = [`${names[path]}由 ${before[path]} 增至 ${after}/${equation[path]}。`];
  if (expands) reasons.push('选择后可立即展开 Comet Handler。');
  return assess(candidate.id, reasons, evidence, expands ? 2 : 1);
}

function investment(candidate, state) {
  const record = lookupContent(candidate.name, { ...cw, kind: 'investment' });
  if (!record?.fields.effect) return assess(candidate.id, [], [], 0, ['读取这张投资卡的当期效果。']);
  return assess(candidate.id, [record.fields.effect], record.fieldSources.effect, record.fields.goal === state.investmentGoal ? 1 : 0);
}

function curio(candidate, state) {
  const evidence = [...new Set([...snowRecord.fieldSources.obtainCost, ...snowRecord.fieldSources.discardGain])];
  if (candidate.name !== snowGlobe) return assess(candidate.id, ['该候选没有已验证的雪景球碎片收益。'], evidence);
  if (!Array.isArray(state.curios) || !state.curios.includes(fortuneWindow) ||
      !['obtain-then-discard', 'discard'].includes(state.windowStep)) {
    return assess(candidate.id, [], evidence, 0, ['核对已持有 Window of Fortune，且本次效果明确要求丢弃一件奇物。']);
  }
  if (!count(state.fragments) || candidate.obtainCost !== snowRecord.fields.obtainCost ||
      candidate.discardGain !== snowRecord.fields.discardGain) {
    return assess(candidate.id, [], evidence, 0, ['核对当前碎片余额，以及卡面获取扣 200、失去返 500 的说明。']);
  }
  const preferred = state.preferFragments === true ? 1 : 0;
  if (state.windowStep === 'discard') {
    return assess(candidate.id, [`当前丢弃列表中有雪景球。丢弃后预计从 ${state.fragments} 增至 ${state.fragments + candidate.discardGain} 碎片。`],
      evidence, preferred);
  }
  if (state.fragments < candidate.obtainCost) {
    return assess(candidate.id, [`当前有 ${state.fragments} 碎片，距离获取报价还差 ${candidate.obtainCost - state.fragments}。`], evidence);
  }
  const afterObtain = state.fragments - candidate.obtainCost;
  const net = candidate.discardGain - candidate.obtainCost;
  return assess(candidate.id, [`获取后剩 ${afterObtain} 碎片。若下一页可丢弃雪景球，预计变为 ${afterObtain + candidate.discardGain}，两步合计增加 ${net}。`,
    '出现丢弃页时重新读取候选。'], evidence, preferred);
}

function eventOption(candidate, state) {
  const event = lookupContent(state.eventName, { ...du, kind: 'event' });
  if (event?.id === '9049') {
    const offer = event.fields.offersSeen.find(item => item.name === candidate.name);
    const evidence = [event.wikiSource, ...event.fieldSources.offersSeen];
    if (!offer || candidate.cost !== offer.cost || candidate.pulls !== offer.pulls) {
      return assess(candidate.id, [], evidence, 0, ['核对联名产品本页的选项、宇宙碎片报价和抽取次数。']);
    }
    if (offer.pulls) return assess(candidate.id, [`此项消耗 ${offer.cost} 宇宙碎片，含 ${offer.pulls} 次抽取。`], evidence);
    return assess(candidate.id, ['免费离开，保留本局碎片。'], evidence, state.avoidPulls === true ? 1 : 0);
  }
  if (event?.id !== '10001') {
    return assess(candidate.id, [], [], 0, ['读取当前事件名称和选项效果。']);
  }
  const evidence = event.fieldSources.offersSeen;
  const name = typeof candidate.name === 'string' ? candidate.name.trim().replace(/\.$/, '') : '';
  if (!count(state.fragments) || !count(candidate.cost)) {
    return assess(candidate.id, [], evidence, 0, ['从当前事件页核实碎片余额和此选项的消耗。']);
  }
  if (name === 'Refuse invitation' && candidate.cost === 0) {
    return assess(candidate.id, [`拒绝邀请，保留 ${state.fragments} 宇宙碎片。`], evidence,
      state.preferKeepFragments === true ? 1 : 0);
  }
  if (name !== 'Tell fortune' || !Number.isFinite(candidate.chance) || candidate.chance < 0 || candidate.chance > 1) {
    return assess(candidate.id, [], evidence, 0, ['核对此选项的效果、报价和当帧概率。']);
  }
  const remaining = state.fragments - candidate.cost;
  const reasons = [`本次占卜报价 ${candidate.cost} 碎片，抽到 Destiny's Revelation 的概率为 ${Number((candidate.chance * 100).toFixed(6))}%。`];
  reasons.push(remaining >= 0 ? `支付后剩余 ${remaining} 碎片。` : `当前还差 ${-remaining} 碎片。`);
  return assess(candidate.id, reasons, evidence);
}

function lineup(candidate, state) {
  // Delta must include the observed outgoing unit and its placement effects.
  if (!count(state.counter) || !Number.isSafeInteger(candidate.counterDelta) || !count(state.counter + candidate.counterDelta)) {
    return assess(candidate.id, [], counter.fieldSources.thresholds, 0, ['核对当前反击羁绊人数及这次换人带来的净变化。']);
  }
  const after = state.counter + candidate.counterDelta;
  const reached = counterTiers.filter(n => state.counter < n && after >= n);
  const lost = counterTiers.filter(n => state.counter >= n && after < n);
  const reasons = [`反击羁绊人数由 ${state.counter} 变为 ${after}。`];
  if (reached.length) reasons.push(`达到 ${reached.join('、')} 人档。`);
  if (lost.length) reasons.push(`失去 ${lost.join('、')} 人档。`);
  // Only rank by Counter thresholds when Counter is the stated objective.
  const priority = state.preferredBond === 'Counter' ? counterTiers.filter(n => n <= after).length + 1 : 0;
  return assess(candidate.id, reasons, counter.fieldSources.thresholds, priority);
}

function character(candidate, state) {
  const record = lookupContent(candidate.name, { ...du, kind: 'character' });
  if (!record?.fields.normalEnemyTechniqueConfirmed) return assess(candidate.id, [], [], 0, ['读取该角色在当前场景的秘技和攻击方式。']);
  const evidence = [record.wikiSource, ...record.fieldSources.normalEnemyTechniqueConfirmed];
  if (state.encounterType !== 'normal') return assess(candidate.id, [], evidence, 0, ['仅验证过普通敌群，先判断当前目标类型。']);
  return assess(candidate.id, [`召唤物击败普通敌群时消耗 ${record.fields.normalEnemyDefeatCost} 点秘技。使用前核对 Summon、秘技点和敌人位置。`], evidence, 1);
}

/**
 * adviseGameChoice({family, version, expansion|season, kind, state, candidates})
 * divergent: arcadian_chronicles; kinds route, blessing, character, event, curio.
 * currency: Voyage Into the Canvas, runMode overclock; kinds investment, lineup.
 * Uses observations from this decision only. preferredIds can be empty or tied.
 */
export function adviseGameChoice(frame = {}) {
  const missing = [];
  let evaluate;
  if (frame?.version === '4.7' && frame.family === 'divergent' && frame.expansion === 'arcadian_chronicles') {
    evaluate = new Map([['route', route], ['blessing', blessing], ['character', character], ['event', eventOption], ['curio', curio]]).get(frame.kind);
  } else if (frame?.version === '4.7' && frame.family === 'currency' && frame.season === 'Voyage Into the Canvas' &&
    frame.runMode === 'overclock') {
    evaluate = new Map([['investment', investment], ['lineup', lineup]]).get(frame.kind);
  }
  if (!evaluate) missing.push('当前版本、玩法模式或选项类型还缺少对应规则。');
  const options = frame?.candidates;
  if (!Array.isArray(options) || !options.length ||
    !options.every(x => typeof x?.id === 'string' && x.id.trim()) || new Set(options.map(x => x.id)).size !== options.length) {
    missing.push('需要本帧完整候选及互不重复的标识。');
  }
  if (missing.length) return { candidates: [], preferredIds: [], missing };
  const state = frame.state ?? {};
  const candidates = options.map(option => evaluate(option, state));
  for (const candidate of candidates) {
    for (const detail of candidate.missing) missing.push(`${candidate.id}：${detail}`);
  }
  if (frame.kind === 'investment' && !investmentGoals.includes(state.investmentGoal)) {
    missing.push('先确定本局要即时金币、增伤还是低费升星。');
  }
  if (frame.kind === 'curio' && options.filter(option => option.name === snowGlobe).length !== 1) {
    missing.push('当前列表中无法唯一确认雪景球，请重新核实候选并由 Agent 决定。');
  }
  if (frame.kind === 'event' && lookupContent(state.eventName, { ...du, kind: 'event' })?.id === '9049') {
    if (collab.fields.offersSeen.some(offer => options.filter(item => item.name === offer.name).length !== 1)) {
      missing.push('对照本页三项报价与离开选项，确认完整且各不重复。');
    }
  }
  const best = Math.max(...candidates.map(option => option.priority));
  const preferredIds = best > 0 && !missing.length ? candidates.filter(c => c.priority === best).map(c => c.id) : [];
  return { candidates, preferredIds, missing };
}
