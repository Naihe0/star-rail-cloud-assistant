// Read-only comparison for one observed decision. No input coordinates or actions.
import { lookupContent } from './content/catalog.mjs';

import { supportsCurrencySeason } from './currency.mjs';

// The catalog retains the version of the original observations.
const scope = { version: '4.7', mode: 'currency_overclock_voyage' };
const lookup = (name, kind) => lookupContent(name, { ...scope, kind });
const count = n => Number.isSafeInteger(n) && n >= 0;
const named = s => typeof s === 'string' && s.trim().length > 0;
const names = list => Array.isArray(list) && [...list].every(named) && new Set(list).size === list.length;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const result = id => ({ id, priority: 0, reasons: [], missing: [], evidence: [] });

// Scores use the units of one explicit objective. Conditional coins, discounts,
// experience, and items are never converted into an estimated gold equivalent.
const legacyGoals = ['immediate-coins', 'damage', 'low-cost-upgrades'];
const metrics = new Map([
  ['guaranteed-coins', '立即获得的金币'],
  ['experience', '立即获得的经验'],
  ['free-refreshes', '免费刷新次数'],
  ['random-emblems', '随机纹章数量'],
  ['cost-5-contracts', '五费招募合同数量'],
  ['staff-projectors', 'Staff Projector 数量'],
  ['lucky-strike', '幸运一击率提升百分点'],
  ['on-field-eidolons', '场内角色星魂提升级数'],
  ['role-model', '最高伤害角色的场内外强度提升百分点'],
]);

function investmentFacts(id, f) {
  switch (id) {
    case 'obstinate':
      return [f.effect, { 'guaranteed-coins': Number(String(f.effect).match(/获得 (\d+) 枚金币/)?.[1]) }];
    case 'trauma-team':
    case 'market-vitality':
      return [f.effect, {}];
    case 'combine-like-terms':
      return [`免费刷新 ${f.freeRefreshesGranted} 次。刷新商店出现两个相同角色才获得 ${f.goldCoinsGained} 枚金币。`,
        { 'free-refreshes': f.freeRefreshesGranted }];
    case 'economies-of-scale':
      return [`首次获得 ${f.identicalCharacters} 个相同角色时获得 ${f.quantity} 个 ${f.item}。`, {}];
    case 'the-joy-of-growth':
      return [`立即获得 ${f.immediateExperience} 经验。达到 ${f.levelRequiredForDiscount} 级后，购买经验少花 ${f.purchaseExperienceGoldDiscount} 枚金币。`,
        { experience: f.immediateExperience }];
    case 'role-model-gold':
      return [`战斗中伤害最高者的场内外强度提升 ${f.roleModelOnOffFieldStrengthPercent}%，其余成员提升 ${f.otherMembersOnOffFieldStrengthPercent}%。`,
        { 'role-model': f.roleModelOnOffFieldStrengthPercent }];
    case 'gift-of-twin-stars':
      return [`获得 ${f.randomEmblems} 个随机纹章，无法保证补齐指定羁绊。`, { 'random-emblems': f.randomEmblems }];
    case 'expert-recruitment-plus':
    case 'small-copy-plus':
      return [`获得 ${f.goldCoinsGained} 枚金币和 ${f.quantity} 个 ${f.item}。`,
        { 'guaranteed-coins': f.goldCoinsGained, [id === 'small-copy-plus' ? 'staff-projectors' : 'cost-5-contracts']: f.quantity }];
    case 'hit-where-it-hurts-gold':
      return [`幸运一击率提升 ${f.allyLuckyStrikeRateIncreasePercent}%。触发后目标受到的伤害提高 ${f.targetDamageTakenIncreasePercent}%，持续 ${f.durationTurns} 回合。`,
        { 'lucky-strike': f.allyLuckyStrikeRateIncreasePercent }];
    case 'eidolon-ascension':
      return [`本局场内角色星魂等级提升 ${f.eidolonLevelIncrease} 级。`, { 'on-field-eidolons': f.eidolonLevelIncrease }];
  }
}

// Only the names and effects reviewed in Standard Gambit. Never transfer
// overclock priorities, or rank effects with incomparable trigger conditions.
const standardOffers = new Map([
  ['Sucker Punch', ['每波开始对生命上限最高的敌人造成 1000% 基础伤害，并使其受到的伤害提高 30%。', 'wave-vulnerability']],
  ['Grassroots Contribution', ['每个上阵一费角色提供 6% 速度增幅与 4% 减伤，三星一费角色提供三倍效果。', 'one-cost-defense']],
  ['Complimentary Upgrade', ['本局遭遇奖励提升一级，四级遭遇也有额外奖励。', 'encounter-rewards']],
  ['All-Out Arms', ['获得一件武器大师，额外提供 5% 幸运一击率、幸运一击伤害与速度增幅。', 'weapon-master']],
  ['Renegotiation: Gold', ['获得一个基础武器箱，进入五个新节点后再选一次不可刷新的金色投资。', 'later-investment']],
  ['Role Model: Gold', ['最高伤害角色场内外强度提高 40%，其余队员提高 10%。', 'role-model']],
  ['4-Cost Promotion', ['下一名购买的四费角色直接升至二星，另获得 12 枚金币。', 'four-cost-upgrade']],
  ['Lucky Star Blessing', ['获得一颗幸运星，全队幸运一击率提高 15%，速度增幅提高 5%。', 'lucky-strike']],
  ['Delayed Returns', ['战斗经过 60 行动值后，全队伤害增幅提高 40%。', 'delayed-damage']],
]);

function standardInvestment(options, state) {
  const candidates = options.map(option => {
    const row = result(option.id);
    const fact = standardOffers.get(option.name);
    if (!fact) row.missing.push('请核对标准博弈新卡牌。');
    else {
      row.reasons.push(fact[0]);
      row.priority = Number(fact[1] === state.investmentGoal);
    }
    return row;
  });
  const missing = candidates.flatMap(c => c.missing);
  if (options.length !== 3 || !names(options.map(o => o.name))) missing.push('需要三张不同的投资卡。');
  const chosen = candidates.filter(c => c.priority > 0);
  if (chosen.length !== 1) missing.push('请对照卡面指定本轮目标。');
  return { candidates, preferredIds: missing.length ? [] : [chosen[0].id], missing };
}

function investment(option, state, record) {
  const row = result(option.id);
  const facts = record && investmentFacts(record.id, record.fields);
  if (!facts?.[0] || !Object.values(facts[1]).every(count)) {
    row.missing.push('核对这张投资卡的名称、数值和触发条件。');
    return row;
  }
  const [description, scores] = facts;
  row.reasons.push(description);
  row.evidence = [...new Set(Object.values(record.fieldSources).flat())];
  if (!record.fields.effect) row.effects = { ...record.fields };
  const goal = state.investmentGoal;
  if (metrics.has(goal)) {
    row.priority = scores[goal] ?? 0;
    row.reasons.push(`按${metrics.get(goal)}计分，本项为 ${row.priority}。`);
  } else if (legacyGoals.includes(goal) && goal === record.fields.goal) {
    row.priority = 1;
  }
  return row;
}

// A supply offer shows potential bonds, not how many the next deployment activates.
function supply(option, state, record) {
  const row = result(option.id);
  const bonds = record?.fields.bonds;
  if (!bonds || (option.bonds !== undefined && (!names(option.bonds) ||
      bonds.length !== option.bonds.length || !bonds.every(b => option.bonds.includes(b))))) {
    row.missing.push('补给角色或羁绊与当季资料不符，核对本页角色和羁绊。');
    return row;
  }
  row.evidence = record.fieldSources.bonds;
  row.reasons.push(`${record.en} 可提供 ${bonds.join('、')}。上阵后再核对实际档位。`);
  const supporting = state.supportingBonds ?? [];
  if (!named(state.preferredBond) || !names(supporting) || supporting.includes(state.preferredBond)) {
    row.missing.push('指定一个目标羁绊，次要羁绊不能重复。');
  } else if (bonds.includes(state.preferredBond)) {
    const also = supporting.filter(b => bonds.includes(b));
    row.priority = 1 + also.length;
    row.reasons.push(`符合目标 ${state.preferredBond}${also.length ? '，兼顾 ' + also.join('、') : ''}。`);
  }
  return row;
}

// The caller supplies *net* changes after placement, including the outgoing
// unit and explicit zeroes. Preserve active tiers of the other tracked bonds.
function lineup(option, state) {
  const row = result(option.id);
  const before = state.bondCounts ?? { Counter: state.counter };
  const delta = option.bondDeltas ?? { Counter: option.counterDelta };
  if (!object(before) || !object(delta) || !named(state.preferredBond) ||
      !Object.hasOwn(before, state.preferredBond) || Object.keys(delta).some(b => !Object.hasOwn(before, b))) {
    row.missing.push('核对目标羁绊、当前人数和各羁绊换人后的净变化。');
    return row;
  }
  let drop = false;
  for (const [bond, n] of Object.entries(before)) {
    const record = lookup(bond, 'bond');
    const tiers = record?.fields.thresholds;
    if (!tiers?.length) {
      row.missing.push(`${bond} 缺少当季完整档位，不能从侧栏人数推算。`);
      continue;
    }
    row.evidence.push(...record.fieldSources.thresholds);
    if (!count(n) || !Object.hasOwn(delta, bond) || !Number.isSafeInteger(delta[bond]) || !count(n + delta[bond])) {
      row.missing.push(`核对 ${bond} 的当前人数和净变化，人数不变填 0。`);
      continue;
    }
    const after = n + delta[bond];
    const gained = tiers.filter(t => n < t && after >= t);
    const lost = tiers.filter(t => n >= t && after < t);
    const next = tiers.find(t => t > after);
    row.reasons.push(`${record.en} 人数由 ${n} 变为 ${after}。` +
      (gained.length ? `达到 ${gained.join('、')} 人档。` : '') +
      (lost.length ? `失去 ${lost.join('、')} 人档。` : '') +
      (next ? `距 ${next} 人档还差 ${next - after} 人。` : ''));
    if (bond === state.preferredBond) row.priority = 1 + tiers.filter(t => t <= after).length;
    else if (lost.length) drop = true;
  }
  if (drop) row.reasons.push('会降低其他已跟踪羁绊的档位，暂不推荐。');
  if (drop || row.missing.length) row.priority = 0;
  return row;
}

/**
 * adviseCurrency({family:'currency',version:'4.7',season:'Voyage Into the Canvas',
 *   runMode:'overclock',kind,state,candidates})
 * investment: state.investmentGoal, candidates [{id,name}].
 * supply: state {preferredBond, supportingBonds?}, candidates [{id,name,bonds?}].
 * lineup: state {preferredBond,bondCounts}, candidates [{id,bondDeltas}].
 * Each bondCounts/bondDeltas key is the same observed bond name.
 */
export function adviseCurrency(frame) {
  const empty = reason => ({ candidates: [], preferredIds: [], missing: [reason] });
  const evaluate = new Map([['investment', investment], ['supply', supply], ['lineup', lineup]]).get(frame?.kind);
  const standard = frame?.version === '4.8' && frame.runMode === 'standard' && frame.kind === 'investment';
  if (!evaluate || frame.family !== 'currency' || !supportsCurrencySeason(frame) || (!standard && frame.runMode !== 'overclock')) {
    return empty('当前版本、赛季、玩法模式或选项类型还缺少对应规则。');
  }
  const options = frame.candidates;
  if (!Array.isArray(options) || !options.length || !names(options.map(c => c?.id))) {
    return empty('需要本帧完整候选及互不重复的标识。');
  }
  const state = frame.state ?? {};
  if (standard) return standardInvestment(options, state);
  const records = frame.kind === 'lineup' ? [] : options.map(c =>
    lookup(c.name, frame.kind === 'supply' ? 'lineup-character' : 'investment'));
  const candidates = options.map((c, i) => evaluate(c, state, records[i]));
  const missing = candidates.flatMap(c => c.missing.map(m => `${c.id}：${m}`));
  const known = records.filter(Boolean).map(r => r.id);
  if (new Set(known).size !== known.length) missing.push('重复识别到同一候选，核对本页各项。');
  if (frame.kind === 'investment') {
    if (candidates.length !== 3) missing.push('核对投资页的三张候选。');
    const goal = state.investmentGoal;
    if (!metrics.has(goal) && !legacyGoals.includes(goal)) {
      missing.push(`指定投资目标 investmentGoal，可选 ${[...legacyGoals, ...metrics.keys()].join('、')}。`);
    }
    if (!metrics.has(goal) && candidates.some(c => c.effects)) {
      missing.push('请结合候选的 effects 指定可比较的指标，如 guaranteed-coins 或 experience。');
    }
  }
  const best = Math.max(...candidates.map(c => c.priority));
  const preferredIds = !missing.length && best > 0 ? candidates.filter(c => c.priority === best).map(c => c.id) : [];
  return { candidates, preferredIds, missing };
}
