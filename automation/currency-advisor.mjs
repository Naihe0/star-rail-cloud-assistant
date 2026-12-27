// Read-only comparison for one observed decision. No input coordinates or actions.
import { lookupContent } from './content/catalog.mjs';

import { supportsCurrencySeason } from './currency.mjs';
import { standardCard } from './currency-standard.mjs';

// Keep the version of the reviewed catalog distinct from the current game version.
const scope = { version: '4.7', mode: 'currency_overclock_voyage' };
const supplements = Symbol('verified-shared-index');
function lookup(name, kind, runMode = 'overclock', extra = []) {
  if (!named(name)) return null;
  const local = lookupContent(name, {
    ...scope, kind, ...(runMode === 'standard' ? {mode:'currency_standard_voyage'} : {}),
  });
  const index = lookupContent(local?.zh ?? name, {version:scope.version, mode:'currency_index_voyage',kind});
  const delta = extra.find(r => r.kind === kind && formKey(r.name) === formKey(index?.zh ?? local?.zh ?? name));
  if (!index && !delta) return local;
  const base = local ?? index ?? {zh:name,en:name,id:'local-'+name};
  const fields = {...index?.fields,...local?.fields,...delta?.fields};
  const fieldSources = {...index?.fieldSources,...local?.fieldSources};
  if (delta) for (const k of Object.keys(delta.fields)) fieldSources[k]=['currency-index/'+delta.source];
  return {...base,fields,fieldSources};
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

function standardInvestment(options, state, resolve) {
  const candidates = options.map(option => {
    const row = result(option.id);
    const local = resolve(option.name);
    const fact = local ? [local.effect,local.goal] : standardOffers.get(option.name);
    if (!fact) row.missing.push('请核对标准博弈新卡牌。');
    else {
      row.reasons.push(fact[0]);
      row.priority = Number(named(fact[1]) && fact[1] === state.investmentGoal);
    }
    return row;
  });
  const missing = candidates.flatMap(c => c.missing);
  if (options.length !== 3 || !names(options.map(o => o.name))) missing.push('需要三张不同的投资卡。');
  const chosen = candidates.filter(c => c.priority > 0);
  if (chosen.length !== 1) missing.push('请对照卡面指定本轮目标。');
  return { candidates, preferredIds: missing.length ? [] : [chosen[0].id], missing };
}

const count = n => Number.isSafeInteger(n) && n >= 0;
const named = s => typeof s === 'string' && s.trim().length > 0;
const formKey = name => name.normalize('NFKC').replaceAll('•','·').replace(/\s+/gu, '').toLowerCase();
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
  ['off-field-strength', '全队后台强度提升百分点'],
  ['target-emblem', '可用的指定羁绊星徽数量'],
  ['loot-per-kill', '每次击杀获得战利品晶矿的概率百分点'],
  ['basic-equipment', '立即获取的简易装备件数'],
  ['recruit-value', '直接发放的角色面值'],
  ['encounter-tier', '遭遇奖励提升等级'],
  ['next-four-star-level', '下一次购买四费角色的直接星级'],
  ['front-one-damage', '前台一号位伤害增幅百分点'],
  ['immediate-hp', '立即恢复的小队生命值'],
]);

function investmentFacts(id, f) {
  switch (id) {
    case 'bank-i-08': return investmentFacts('4546', f);
    case 'bank-i-07': return investmentFacts('4544', f);
    case 'bank-i-10': return investmentFacts('standard-talent-pack', f);
    case 'bank-i-11': return investmentFacts('combo-emblem-offer', f);
    case 'bank-i-12': return investmentFacts('4472', f);
    case 'bank-i-13': return investmentFacts('role-model-gold', f);
    case 'bank-i-14': return investmentFacts('hit-where-it-hurts-gold', f);
    case 'bank-i-15': return investmentFacts('eidolon-ascension', f);
    case 'bank-i-16': return investmentFacts('std-team-hope', f);
    case 'bank-i-17': return investmentFacts('the-joy-of-growth', f);
    case 'bank-i-19': return investmentFacts('4540', f);
    case 'bank-i-06': return [`立即获得 ${f.immediateCoins} 金币，随后 ${f.rewardNodes} 个新节点分别获得 ${f.coinsPerNewNode} 金币。`,
      {'guaranteed-coins':f.immediateCoins}];
    case 'bank-i-09': return investmentFacts('gift-of-twin-stars', f);
    case '4445':
      return [`战斗开始时随机一名 ${f.targetCost} 费角色变为 ${f.stars} 星，无法指定目标。`, {}];
    case '4641':
      return [`现在获得${f.immediateItem}，进入 ${f.nodesUntilReward} 个节点后获得${f.delayedItem}。`, {}];
    case '4546':
      return [`获得 ${f.immediateCoins} 枚金币，下一个购买的 ${f.nextPurchaseCost} 费角色直接升到 ${f.purchasedStars} 星。买后先核对上阵卡和装备。`,
        { 'guaranteed-coins':f.immediateCoins, 'next-four-star-level':f.purchasedStars }];
    case '4441':
      return [`每 ${f.refreshInterval} 次刷新出现 ${f.sameCostOffers} 张与${f.costSource}同费用的卡。`, {}];
    case 'std-free-upgrade':
      return [`遭遇奖励提高 ${f.encounterRewardLevelBonus} 级，遭遇 ${f.extraAtLevel} 也有额外奖励。`,
        { 'encounter-tier':f.encounterRewardLevelBonus }];
    case '4520':
      return [`获得 ${f.immediateCoins} 枚金币。每次遭遇战后再获得 ${f.boxesPerEncounter} 个${f.afterEncounterItem}。`,
        { 'guaranteed-coins':f.immediateCoins }];
    case '4648':
      return [`进入 ${f.nodesUntilReward} 个节点后才获得${f.delayedItem}。`, {}];
    case '4529':
      return [`增加 ${f.immediateHp} 点小队生命和 ${f.maxHpIncrease} 点生命上限。`, { 'immediate-hp':f.immediateHp }];
    case 'std-team-hope':
      return [`前台 ${f.frontSlot} 号位获得 ${f.damageBonusPercent}% 伤害增幅和 ${f.hpBonusPercent}% 生命增幅，换位后重新核对受益者。`,
        { 'front-one-damage':f.damageBonusPercent }];
    case '4544':
      return [`每次击杀有 ${f.lootOreChancePercent}% 概率获得战利品晶矿，收益取决于剩余战斗。`,
        { 'loot-per-kill':f.lootOreChancePercent }];
    case '4554':
      return [`先拿${f.immediateItems.join('、')}。首次有队员在战斗中前台或后台强度达到 ${f.strengthRequired} 才再获得 ${f.conditionalCoins} 金币。`,
        { 'basic-equipment':f.immediateItems.length }];
    case 'std-tier-three':
    case 'standard-talent-pack':
      return [`发放面值 ${f.characterValue} 金币的角色，其中包含 ${f.guaranteedCharacterCount} 名 ${f.guaranteedCharacterCost} 费角色。`,
        { 'recruit-value':f.characterValue }];
    case '4448':
      return [`现在和每个位面开始时获得 ${f.immediateExperience} 点经验和 ${f.freeRefreshesGranted} 次免费刷新。`,
        { experience: f.immediateExperience, 'free-refreshes': f.freeRefreshesGranted }];
    case '4553':
      return [`立即获得 ${f.goldCoinsGained} 金币、${f.immediateHp} 生命和 ${f.maxHpIncrease} 生命上限。战后每剩 ${f.remainingActionValuePerHp} 行动值回 1 点，最多 ${f.maxHpRegainedPerBattle} 点。`,
        { 'guaranteed-coins': f.goldCoinsGained }];
    case '4472':
      return [`获得${f.grantItem}，全队后台强度提升 ${f.teamOffFieldStrengthPercent}%，初始能量增加 ${f.teamInitialEnergy}。`,
        { 'off-field-strength': f.teamOffFieldStrengthPercent }];
    case '4558':
      return [`获得 ${f.randomBasicEquipment} 件随机简易装备。每个新节点会替换物品栏中未穿戴的装备，品质不变。`, {}];
    case 'std-summon-emblem':
    case 'combo-emblem-offer':
      return [`获得${f.grantItem}和${f.grantCharacter}。核对可佩戴角色和新增羁绊人数。`, {}];
    case '4525':
      return [`获得 ${f.contracts} 张 ${f.contractCostTier} 费聘用书和 ${f.goldCoinsGained} 金币。`,
        { 'guaranteed-coins': f.goldCoinsGained }];
    case '4540':
      return [`最高伤害角色的前后台强度提升 ${f.roleModelOnOffFieldStrengthPercent}%。`,
        { 'role-model': f.roleModelOnOffFieldStrengthPercent }];
    case 'deposit-returns':
      return [`上一节点未花金币时，下个节点才获得 ${f.freeRefreshesIfNoSpendOnPreviousNode} 次免费刷新。`, {}];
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
    case '4626':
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

function investment(option, state, record, runMode) {
  const row = result(option.id);
  let facts = record && investmentFacts(record.id, record.fields);
  if (!facts && record) {
    const { immediateCoins, immediateExperience } = record.fields;
    const scores = {};
    if (count(immediateCoins)) scores['guaranteed-coins'] = immediateCoins;
    if (count(immediateExperience)) scores.experience = immediateExperience;
    if (Object.hasOwn(scores, state.investmentGoal)) facts = ['按已复核的直接收益比较。', scores];
  }
  if (!facts?.[0] || !Object.values(facts[1]).every(count)) {
    row.missing.push('核对这张投资卡的名称、数值和触发条件。');
    return row;
  }
  const [description, scores] = facts;
  row.reasons.push(description);
  row.evidence = [...new Set(Object.values(record.fieldSources).flat())];
  if (!record.fields.effect) row.effects = { ...record.fields };
  const goal = state.investmentGoal;
  if (goal === 'target-emblem' && record.fields.grantsBond) {
    const bond = lookup(state.preferredBond, 'bond', runMode, state[supplements]);
    if (!bond || typeof state.canEquipEmblem !== 'boolean') row.missing.push('核对目标羁绊和能否给未持有该羁绊的角色装备星徽。');
    else if (bond.en === record.fields.grantsBond && state.canEquipEmblem) scores[goal] = record.fields.quantity;
  }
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
  const labels = [record?.fields.bonds, record?.fields.bondsZh].filter(Boolean);
  const bonds = labels.find(list => list.includes(state.preferredBond)) ?? labels[0];
  if (!bonds || (option.bonds !== undefined && (!names(option.bonds) ||
      !labels.some(list => list.length === option.bonds.length && list.every(b => option.bonds.includes(b)))))) {
    row.missing.push('补给角色或羁绊与当季资料不符，核对本页角色和羁绊。');
    return row;
  }
  row.evidence = record.fieldSources.bonds ?? record.fieldSources.bondsZh;
  row.reasons.push(`${record.zh ?? record.en} 可提供 ${bonds.join('、')}。上阵后再核对实际档位。`);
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
function lineup(option, state, _record, runMode) {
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
    const record = lookup(bond, 'bond', runMode, state[supplements]);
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
    const exact = record.fields.exactCounts === true;
    const active = size => exact ? tiers.indexOf(size) + 1 : tiers.filter(t => t <= size).length;
    const gained = exact ? tiers.filter(t => after === t && active(after) > active(n)) :
      tiers.filter(t => n < t && after >= t);
    const lost = exact ? tiers.filter(t => n === t && active(after) < active(n)) :
      tiers.filter(t => n >= t && after < t);
    const next = tiers.find(t => t > after);
    row.reasons.push(`${record.en} 人数由 ${n} 变为 ${after}。` +
      (gained.length ? `达到 ${gained.join('、')} 人档。` : '') +
      (lost.length ? `失去 ${lost.join('、')} 人档。` : '') +
      (next ? `距 ${next} 人档还差 ${next - after} 人。` : ''));
    if (bond === state.preferredBond) row.priority = exact && active(after) < active(n) ? 0 : 1 + active(after);
    else if (lost.length) drop = true;
  }
  if (drop) row.reasons.push('会降低其他已跟踪羁绊的档位，暂不推荐。');
  if (drop || row.missing.length) row.priority = 0;
  return row;
}

// A live guide is the primary plan. Scores break ties using facts visible in
// this run. They are ordinal preferences, not probabilities or input tickets.
const guideValid = guide => object(guide) && names(guide.core) && guide.core.length > 0 &&
  names(guide.front) && names(guide.back) && names([...guide.front, ...guide.back]) &&
  guide.core.every(name => guide.front.includes(name) || guide.back.includes(name));

function add(row, points, reason) {
  row.priority += points;
  row.reasons.push(reason);
}

// A raw roster is useful for finding candidates. A bonus requires a confirmed
// breakpoint for this version, form and position, checked in the active run.
// Never use investment stars or mere ownership as a proxy for a stronger build.
function buildEdge(state, name, position) {
  const { builds } = state;
  if (!named(name) || !Array.isArray(builds)) return 0;
  const matches = builds.filter(b => named(b?.name) && formKey(b.name) === formKey(name));
  if (matches.length !== 1) return 0;
  const b = matches[0];
  if (b.verified !== true || !['owned','mapped'].includes(b.source) ||
      !['front','back'].includes(position) || b.position !== position) return 0;
  const { eidolon, requiredEidolon, traceLevel, trialTraceLevel } = b;
  const synergy = count(eidolon) && eidolon <= 6 && count(requiredEidolon) &&
    requiredEidolon > 0 && eidolon >= requiredEidolon;
  const trace = count(traceLevel) && traceLevel <= 15 && count(trialTraceLevel) &&
    trialTraceLevel > 0 && traceLevel > trialTraceLevel;
  return synergy || trace ? 2 : 0;
}

// The Mac project stores JSON under its private receipts. Work on an
// explicitly supplied object and project only requested forms. No filesystem
// discovery, account IDs, links, screenshots, advice or relic text are needed.
const statKeys = ['hp','atk','def','spd','cr','cd'];
const observedStats = entry => Object.fromEntries(statKeys
  .filter(key => Number.isFinite(entry?.[key]) && entry[key] >= 0)
  .map(key => [key,entry[key]]));

export function inspectCurrencyRoster(roster, options = {}) {
  const out = {readOnly:true, characters:[], builds:[], missing:[]};
  const {accountVerified, version, names:requested, current = []} = options ?? {};
  const validNames = list => names(list) && names(list.map(formKey));
  if (accountVerified !== true || version !== scope.version || roster?.version !== version ||
      !Array.isArray(roster.characters) || !validNames(requested) || !requested.length ||
      !Array.isArray(current) || !validNames(current.map(c => c?.name))) {
    out.missing.push('先核实同一账号、玩法版本、档案和当前角色形态。');
    return out;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(roster.observed)) out.observed = roster.observed;
  for (const name of requested) {
    const same = c => named(c?.name) && formKey(c.name) === formKey(name);
    const rows = roster.characters.filter(same);
    const live = current.find(same);
    if (live?.source === 'trial') {
      out.characters.push({name, source:'trial'});
      continue;
    }
    if (rows.length !== 1) {
      out.missing.push(`${name} 未找到唯一同形态档案。`);
      continue;
    }
    const [c] = rows;
    const entry = {name, source:'archive', ...observedStats(c)};
    if (count(c.level) && c.level >= 1 && c.level <= 80) entry.level = c.level;
    if (count(c.eidolon) && c.eidolon <= 6) entry.eidolon = c.eidolon;
    if (named(c.cone?.name) && count(c.cone.level) && c.cone.level >= 1 && c.cone.level <= 80 &&
        count(c.cone.rank) && c.cone.rank >= 1 && c.cone.rank <= 5) {
      entry.cone = {name:c.cone.name, level:c.cone.level, rank:c.cone.rank};
    }
    if (Array.isArray(c.gear) && c.gear.length <= 6 && [...c.gear].every(object)) entry.gearCount = c.gear.length;
    out.characters.push(entry);
    if (!live) continue;
    const base = observedStats(live.base);
    if (live.verified !== true || !['owned','mapped'].includes(live.source) ||
        !['front','back'].includes(live.position) || !count(entry.eidolon) ||
        live.eidolon !== entry.eidolon || statKeys.some(k => base[k] !== entry[k] || base[k] === undefined)) {
      out.missing.push(`${name} 养成面板待复核，优先使用本局实际生效的数值。`);
      continue;
    }
    const {position,source,eidolon,requiredEidolon,traceLevel,trialTraceLevel} = live;
    const candidate = {name,position,source,eidolon,verified:true};
    // Only current, effective trace levels count. A trace description from the
    // historical file may refer to unmapped stats, another skill or an old build.
    if (count(requiredEidolon)) candidate.requiredEidolon = requiredEidolon;
    if (count(traceLevel) && count(trialTraceLevel)) Object.assign(candidate,{traceLevel,trialTraceLevel});
    if (buildEdge({builds:[candidate]}, name, position)) out.builds.push(candidate);
  }
  return out;
}

function addBuild(row, state, name, position) {
  const boost = buildEdge(state, name, position);
  if (boost) {
    row.buildBonus = (row.buildBonus ?? 0) + boost;
    add(row, boost, `${name}在该站位有已核实的关键星魂或行迹优势。`);
  }
}

function guideMatch(option, state, row) {
  if (!guideValid(option) || !names(state.roster) || !state.roster.length) {
    row.missing.push('先核对本局已持有角色和攻略中的核心及前后台名单。');
    return;
  }
  const core = option.core.filter(name => state.roster.includes(name));
  const rest = [...option.front, ...option.back].filter(name => state.roster.includes(name) && !option.core.includes(name));
  if (core.length) {
    add(row, 8 * core.length, '已有核心 ' + core.join('、'));
    add(row, Math.min(rest.length, 5), `另有 ${rest.length} 位阵容成员。`);
    for (const name of core) addBuild(row, state, name, option.front.includes(name) ? 'front' : 'back');
  } else row.reasons.push('尚未持有该阵容的核心。');
}

// Optional last-life / boss advice. This is evidence about the current turn,
// not a fixed HP threshold, a commitment to spend, or an automatic click.
function helpsThisBattle(option,state,row,offers) {
  const p=state.powerNow;
  if(p===undefined)return true;
  const {name,id,cost,owned,upgrades}=option;
  const active=p.field.includes(name);
  if(active && !owned || p.twoAway?.includes(name) && upgrades) {
    row.missing.push('上场名单、持有状态与升星提示冲突。');
    return false;
  }
  if(active && upgrades) {
    row.impact='upgrade';
    return true;
  }
  if(!active && p.deploy?.includes(name)) {
    row.impact='deploy';
    add(row,4,'已核实本轮可以直接上场或替换。');
    return true;
  }
  row.impact='bench';
  if(!p.twoAway?.includes(name)) {
    row.reasons.push('暂未核实本战能上场或升星，先作为后续候选。');
    return false;
  }
  const other=offers.find(c=>c.id!==id && c.name===name && c.cost===cost && c.owned && !c.upgrades);
  const budget=state.gold-state.reserve;
  if(other && name!=='星神★阿哈' && 2*cost<=budget) {
    row.impact='pair';
    row.pair={otherId:other.id,cost:2*cost};
    add(row,6,'需要同货架两张一起买才升星，先核实两格和总价。');
    return true;
  }
  row.reasons.push('只买这一张还不能升星。');
  if(!other && count(state.refreshCost) && name!=='星神★阿哈') {
    const need=state.refreshCost+cost;
    row.reasons.push(`按当前报价，买后可用 ${budget-cost} 金，再刷新一次并买同价卡至少要 ${need} 金。`);
  }
  return false;
}

function shopMatch(option, state, row, offers) {
  const { guide, gold, reserve, freeBench, openSlots, oneShort } = state;
  const { name, cost, upgrades, owned } = option;
  const playsNow=n=>state.powerNow?.field.includes(n) || state.powerNow?.deploy?.includes(n);
  if (!guideValid(guide) || ![gold,reserve,freeBench,cost].every(count) || cost < 1 ||
      !named(name) || typeof upgrades !== 'boolean' || typeof owned !== 'boolean' || (upgrades && !owned)) {
    row.missing.push('核对攻略、局内金币、保留金额、备战席空位、价格和升星提示。');
    return;
  }
  if (state.finished !== undefined && (!names(state.finished) ||
      state.finished.includes(name) && (!owned || upgrades))) {
    row.missing.push('核对已完成升星或停止追卡的名单，与本次持有和升星提示一致后再比较。');
    return;
  }
  if (state.chasing !== undefined && (!names(state.chasing) ||
      state.chasing.some(n => state.finished?.includes(n) || !guide.core.includes(n) &&
        !guide.front.includes(n) && !guide.back.includes(n) && !playsNow(n)))) {
    row.missing.push('核对本轮追卡目标，排除已完成或不在当前阵容中的角色。');
    return;
  }
  if (state.finished?.includes(name)) {
    row.reasons.push('该角色已经达到本局目标星级，保留金币。');
    return;
  }
  if (cost > gold - reserve || (!freeBench && !upgrades)) {
    row.reasons.push('超出本轮可用金币或缺少空位。');
    return;
  }
  const inGuide=guide.front.includes(name) || guide.back.includes(name);
  if (!inGuide && !playsNow(name)) {
    row.reasons.push('不在已选攻略的阵容内。');
    return;
  }
  if(!inGuide)row.reasons.push('攻略外的临场调整，按本轮实际阵容判断。');
  if ((openSlots !== undefined || oneShort !== undefined) &&
      (!count(openSlots) || !names(oneShort) ||
       (!owned && openSlots && oneShort.length && (!names(option.bonds) || !option.bonds.length)))) {
    row.missing.push('核对可上阵空位、差一人的羁绊和可补位角色的本局羁绊。');
    return;
  }
  if(!helpsThisBattle(option,state,row,offers))return;
  if (guide.core.includes(name)) add(row, 8, '攻略核心。');
  if (state.chasing?.includes(name)) add(row, 5, '在本轮明确追卡名单中。');
  if (upgrades) add(row, 7, '本次购买能直接升星。');
  if (!owned) add(row, 4, '补齐攻略中尚缺的成员。');
  if (row.priority && inGuide) addBuild(row, state, name, guide.front.includes(name) ? 'front' : 'back');
  if (!owned && openSlots > 0 && oneShort.length) {
    const activates = option.bonds.filter(b => oneShort.includes(b));
    if (activates.length) add(row, 4 * activates.length, '补入空位可激活下一档 ' + activates.join('、'));
  }
}

function loadoutMatch(option, state, row, kind, mode) {
  const { name, position, freeSlots, damageRank } = option;
  let { recommended } = option;
  if (kind==='plot-armor') {
    // A valid drop, a guide entry and a recommended carrier are different
    // observations. A cropped list cannot settle a recommendation.
    const list=state.compatibleCharacters;
    if (state.compatibleVerified!==true || !names(list) || !list.length || !named(name) ||
        new Set(list.map(formKey)).size!==list.length) {
      row.missing.push('查看完整光环卡及 Compatible Character 头像，核对全部匹配角色。');
      return;
    }
    const listed=list.some(label=>formKey(label)===formKey(name));
    if (recommended!==undefined && recommended!==listed) {
      row.missing.push('角色描述与本张光环的匹配名单冲突，复核头像和角色形态。');
      return;
    }
    if (!listed) {
      row.reasons.push('未列入当前光环匹配名单，留给 Agent 比较实际收益。');
      return;
    }
    recommended=true;
  }
  const item = lookup(state.item, kind === 'equipment' ? 'currency-equipment' : 'plot-armor', mode, state[supplements]);
  const unit = lookup(name, 'lineup-character', mode, state[supplements]);
  const role = option.role ?? (unit?.fields.roles?.length === 1 ? unit.fields.roles[0] : undefined);
  const target = state.purpose ?? item?.fields.purpose;
  if (!named(name) || !named(state.item) || !['front','back'].includes(position) ||
      !['damage','support','sustain'].includes(role) || !['damage','tempo','support','sustain','defense'].includes(target) ||
      (kind === 'equipment' && !count(freeSlots)) ||
      (damageRank !== undefined && (!count(damageRank) || !damageRank)) ||
      (recommended !== undefined && typeof recommended !== 'boolean')) {
    row.missing.push('核对装备或光环效果、当前站位、职责、空槽和战报。');
    return;
  }
  if (unit?.fields.roles && !unit.fields.roles.includes(role) ||
      unit?.fields.positions && !unit.fields.positions.includes(position) ||
      item?.fields.purpose && item.fields.purpose !== target) {
    row.missing.push('本次观察与当季资料冲突，先核对角色和道具详情。');
    return;
  }
  const positions = state.positions ?? item?.fields.positions;
  if ((positions !== undefined && (!names(positions) || !positions.every(p => ['front','back'].includes(p)))) ||
      (!item?.fields.purpose && (!positions?.length || state.effectVerified !== true)) ||
      (mode === 'standard' && (!state.positions?.length || !state.purpose || state.effectVerified !== true))) {
    row.missing.push('需要本局适用的前后台范围和已确认的道具效果。');
    return;
  }
  row.evidence = [...new Set([item, unit].flatMap(entry => Object.values(entry?.fieldSources ?? {}).flat()))];
  if ((kind === 'equipment' && !freeSlots) || positions && !positions.includes(position) ||
      item?.fields.positions && !item.fields.positions.includes(position)) {
    row.reasons.push('当前无空槽或站位不生效。');
    return;
  }
  const status = item?.fields.appliesStatus;
  if (status) {
    if (!names(state.activeStatuses)) {
      row.missing.push('核实本局已经施加的状态，注意区分脆弱与虚弱。');
      return;
    }
    if (state.activeStatuses.includes(status) && state.statusStacksVerified !== true) {
      row.missing.push(`队内已能施加「${status}」，叠加规则待核实，暂不累计同名增益。`);
      return;
    }
  }
  if (item?.fields.preventsEnergyRecovery && option.needsEnergy !== false) {
    if (option.needsEnergy !== true) row.missing.push('核实角色是否依赖能量恢复。');
    else row.reasons.push('这件道具阻止回能，排除依赖回能的角色。');
    return;
  }
  if (target === 'damage' && role !== 'damage') {
    row.reasons.push('输出增益优先留给本局输出角色。');
    return;
  }
  if (target === 'support' && role === 'damage') {
    row.reasons.push('本件增益需要给队友施加，优先核对辅助或生存角色。');
    return;
  }
  if (item?.fields.requiresAllyTarget) {
    const canTarget = option.targetsAlly ?? unit?.fields.targetsAlly;
    if (typeof canTarget !== 'boolean') {
      row.missing.push('先核对当前站位的技能能否对队友施放。');
      return;
    }
    if (!canTarget) {
      row.reasons.push('无法对队友施放技能，不能触发本件装备。');
      return;
    }
    add(row, 2, '当前站位能对我方目标施放技能。');
  }
  if (target === 'sustain' && role === 'sustain') add(row, 3, '本局承担队伍续航。');
  if (state.guideTarget === name) add(row, 6, '当前攻略指定。');
  if (recommended === true) add(row, 4, '本局适配名单包含该角色。');
  if (target === 'damage' && damageRank <= 3) add(row, [0,6,3,1][damageRank], `本次战报伤害第 ${damageRank}。`);
  if (target === 'damage' && damageRank <= 2 && [1,2].includes(option.previousDamageRank)) {
    add(row, 2, '连续两场战报伤害均在前二。');
  }
  if (row.priority) addBuild(row, state, name, position);
  if (!row.priority) row.reasons.push('缺少攻略、适配名单或战报支持。');
}

// The newly observed shop supplies names and prices. The caller supplies
// explicitly verified holdings and upgrade indicators, never cached slots.
export function compareCurrencyShop(view, scope, extra) {
  const review = reason => ({ candidates: [], preferredIds: [], missing: [reason] });
  const { owned, starReady, finished = [] } = scope?.state ?? {};
  const { offers, soldOut = [], unresolved } = view?.shop ?? {};
  const slots = ['s1','s2','s3','s4','s5'];
  const active = names(soldOut) ? slots.filter(id => !soldOut.includes(id)) : null;
  if (view?.kind !== 'preparation' || view.family !== 'currency' || view.shopOpen !== true ||
      view.shop?.complete !== true || !active || !Array.isArray(offers) || !Array.isArray(unresolved) ||
      active.length + soldOut.length !== 5 || offers.length !== active.length || unresolved.length ||
      !active.every((id, i) => offers[i]?.id === id && named(offers[i].name) &&
        count(offers[i].cost) && offers[i].cost >= 1 && offers[i].cost <= 5)) {
    return review('先核对未读清的商店槽位。');
  }
  if (!names(owned) || !names(starReady) || starReady.some(n => !owned.includes(n)) ||
      !names(finished) || finished.some(n => !owned.includes(n) || starReady.includes(n))) {
    return review('核对上阵和备战席的角色，以及本次购买能直接升星的角色。');
  }
  if (view.shop.coins !== undefined && (!count(view.shop.coins) ||
      (scope.state.gold !== undefined && scope.state.gold !== view.shop.coins))) {
    return review('商店当前金币与已核对金额不一致，请检查是否已经扣款。');
  }
  if (!offers.length) {
    if (!['standard','overclock'].includes(scope?.runMode) || scope.family !== 'currency' ||
        !supportsCurrencySeason(scope)) return review('核对本局赛季和模式。');
    return {candidates:[],preferredIds:[],missing:[],noPurchase:true};
  }
  const candidates = offers.map(({ id, name, cost }) => ({
    id, name, cost, owned:owned.includes(name), upgrades:starReady.includes(name),
    bonds:lookup(name, 'lineup-character', scope.runMode, extra)?.fields.bondsZh,
  }));
  const state = { ...scope.state, gold: scope.state.gold ?? view.shop.coins };
  if(state.powerNow!==undefined)state.refreshCost=view.shop.freeRefresh===true?0:view.shop.refreshCost;
  return adviseCurrency({ ...scope, state, kind:'shop', candidates }, extra);
}

function guideAdvice(frame) {
  const { kind, state = {}, runMode } = frame;
  if(kind==='shop' && state.powerNow!==undefined) {
    const p=state.powerNow;
    if(!object(p) || !names(p.field) || p.deploy!==undefined && !names(p.deploy) ||
        p.twoAway!==undefined && !names(p.twoAway) ||
        state.starReady!==undefined && !names(state.starReady) || state.finished!==undefined && !names(state.finished) ||
        p.deploy?.some(n=>p.field.includes(n)) || p.twoAway?.some(n=>!p.field.includes(n)) ||
        state.owned!==undefined && (!names(state.owned) || p.field.some(n=>!state.owned.includes(n))) ||
        p.twoAway?.some(n=>state.starReady?.includes(n) || state.finished?.includes(n)))
      return {candidates:[],preferredIds:[],missing:['核对上场、可直接换入和还差两张升星的名单。']};
  }
  const candidates = frame.candidates.map(option => {
    const row = result(option.id);
    if (kind === 'guide') guideMatch(option, state, row);
    else if (kind === 'shop') shopMatch(option, state, row, frame.candidates);
    else loadoutMatch(option, state, row, kind, runMode);
    return row;
  });
  const missing = candidates.flatMap(c => c.missing.map(m => `${c.id}：${m}`));
  const ranked = [...candidates].sort((a, b) => b.priority - a.priority);
  const [best] = ranked;
  // A shop may offer two interchangeable copies. Recommend one slot only,
  // then require new prices, bench space and star indicators on the next call.
  const offer = row => frame.candidates.find(o => o.id === row.id);
  const first = offer(best);
  const second = ranked.slice(1).find(row => {
    const other = offer(row);
    if (kind !== 'shop' || first.name !== other.name || first.cost !== other.cost) return true;
    if (first.owned !== other.owned || first.upgrades !== other.upgrades ||
        JSON.stringify(first.bonds) !== JSON.stringify(other.bonds)) {
      missing.push('同名同价的商店卡信息冲突，重新核对槽位。');
      return true;
    }
    return false;
  });
  const margin = best.priority - (second?.priority ?? 0);
  const buildBreaksTie = kind === 'guide' && second && margin === 2 &&
    best.priority - (best.buildBonus ?? 0) === second.priority - (second.buildBonus ?? 0);
  const preferredIds = !missing.length && best.priority >= 4 && (margin >= 3 || buildBreaksTie) ? [best.id] : [];
  if (kind === 'shop' && !missing.length && best.priority === 0) {
    return { candidates, preferredIds, missing, margin, noPurchase: true };
  }
  if (!missing.length && !preferredIds.length) missing.push('没有明确优先项，保留当前选择并核对局内攻略。');
  return { candidates, preferredIds, missing, margin };
}

/**
 * adviseCurrency({family:'currency',version:'4.7',season:'Voyage Into the Canvas',
 *   runMode:'overclock',kind,state,candidates})
 * investment: state.investmentGoal, candidates [{id,name}].
 * supply: state {preferredBond, supportingBonds?}, candidates [{id,name,bonds?}].
 * lineup: state {preferredBond,bondCounts}, candidates [{id,bondDeltas}].
 * Each bondCounts/bondDeltas key is the same observed bond name.
 */
export function adviseCurrency(frame, extra) {
  const empty = reason => ({ candidates: [], preferredIds: [], missing: [reason] });
  const evaluate = new Map([['investment', investment], ['supply', supply], ['lineup', lineup]]).get(frame?.kind);
  const guided = ['guide','shop','equipment','plot-armor'].includes(frame?.kind);
  if ((!guided && !evaluate) || frame.family !== 'currency' || !supportsCurrencySeason(frame) ||
      !(frame.runMode === 'overclock' || ((guided || ['investment','lineup','supply'].includes(frame.kind)) && frame.runMode === 'standard'))) {
    return empty('当前版本、赛季、玩法模式或选项类型还缺少对应规则。');
  }
  const options = frame.candidates;
  if (!Array.isArray(options) || !options.length || !names(options.map(c => c?.id)) ||
      frame.state !== undefined && !object(frame.state)) {
    return empty('需要本帧完整候选及互不重复的标识。');
  }
  const state = { ...frame.state, [supplements]:extra };
  if (frame.version === '4.8' && frame.runMode === 'standard' && frame.kind === 'investment') {
    const resolve=name=>standardCard(frame,'investment',name) ?? (named(name)?
      extra?.find(r=>r.kind==='investment' && formKey(r.name)===formKey(name))?.standard:undefined);
    if(options.some(c=>standardOffers.has(c.name) || resolve(c.name)))
      return standardInvestment(options,state,resolve);
  }
  if (guided) return guideAdvice({...frame,state});
  const records = frame.kind === 'lineup' ? [] : options.map(c =>
    lookup(c.name, frame.kind === 'supply' ? 'lineup-character' : 'investment', frame.runMode, extra));
  const candidates = options.map((c, i) => evaluate(c, state, records[i], frame.runMode));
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
  // On equal tiers only, prefer a verified advantage that applies to the
  // proposed slot. Never compensate for losing another tracked bond.
  let winners = !missing.length && best > 0 ? candidates.filter(c => c.priority === best) : [];
  if (frame.kind === 'lineup' && winners.length > 1) {
    const stronger = winners.filter(row => {
      const { name, position } = options.find(c => c.id === row.id);
      if (!buildEdge(state, name, position)) return false;
      const allowed = lookup(name, 'lineup-character', frame.runMode, extra)?.fields.positions;
      if (allowed && !allowed.includes(position)) return false;
      row.reasons.push('羁绊档位相同，该站位有本局已核实的养成优势。');
      return true;
    });
    if (stronger.length) winners = stronger;
  }
  const preferredIds = winners.map(c => c.id);
  return { candidates, preferredIds, missing };
}
