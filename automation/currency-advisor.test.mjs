import test from 'node:test';
import assert from 'node:assert/strict';
import { adviseCurrency } from './currency-advisor.mjs';
import { adviseGameChoice } from './game-choices.mjs';
import { compareStrategyFrame } from './strategy-vision.mjs';

const scope = { family: 'currency', version: '4.7', season: 'Voyage Into the Canvas', runMode: 'overclock' };
const options = names => names.map((name, i) => ({ id: String(i + 1), name }));
const invest = (names, investmentGoal) => compareStrategyFrame({
  kind: 'strategy', choiceKind: 'investment', complete: true, candidates: options(names),
}, { ...scope, state: { investmentGoal } });

test('a guaranteed coin comparison ignores refresh triggers, discounts and offered items', () => {
  const cards = ['Combine Like Terms', 'The Joy of Growth', 'Small Copy+'];
  const advice = invest(cards, 'guaranteed-coins');
  assert.deepEqual(advice.preferredIds, ['3']);
  assert.deepEqual(advice.candidates.map(c => c.priority), [0, 0, 13]);
  assert.match(advice.candidates[0].reasons[0], /两个相同角色/);
  assert.match(advice.candidates[1].reasons[0], /8 级/);
  assert.deepEqual(invest(cards, 'free-refreshes').preferredIds, ['1']);
  assert.deepEqual(invest(cards, 'experience').preferredIds, ['2']);
  assert.deepEqual(invest(cards, 'staff-projectors').preferredIds, ['3']);
  const byGold = invest(['Expert Recruitment+', 'Obstinate', 'Small Copy+'], 'guaranteed-coins');
  assert.deepEqual(byGold.candidates.map(c => c.priority), [12, 6, 13]);
  assert.match(byGold.candidates[1].reasons[0], /战败.*5 点伤害/);
  assert.equal(Object.hasOwn(byGold, 'action'), false);
});

test('reads all four recorded investment offers with explicit scoped objectives', () => {
  for (const [cards, criteria] of [
    [['Combine Like Terms', 'Economies of Scale', 'The Joy of Growth'], ['free-refreshes', null, 'experience']],
    [['Role Model: Gold', 'Gift of Twin Stars', 'Expert Recruitment+'], ['role-model', 'random-emblems', 'cost-5-contracts']],
    [['Hit Where It Hurts: Gold', 'Small Copy+', 'Eidolon Ascension'], ['lucky-strike', 'guaranteed-coins', 'on-field-eidolons']],
    [['Obstinate', 'Trauma Team', 'Market Vitality'], ['immediate-coins', 'damage', 'low-cost-upgrades']],
  ]) {
    const review = invest(cards);
    assert.deepEqual(review.preferredIds, []);
    assert.ok(review.missing.length);
    assert.ok(review.candidates.every(c => c.reasons.length && c.evidence.length));
    criteria.forEach((goal, i) => {
      if (goal) assert.deepEqual(invest(cards, goal).preferredIds, [String(i + 1)]);
    });
  }
});

test('incomplete, duplicated and unknown investment cards suppress preference', () => {
  const frame = { ...scope, kind: 'investment', state: { investmentGoal: 'guaranteed-coins' } };
  for (const cards of [['Unknown', 'Small Copy+', 'Obstinate'], ['Small Copy+', 'small-copy-plus', 'Obstinate'],
    ['Small Copy+', 'Obstinate']]) {
    const advice = adviseGameChoice({ ...frame, candidates: options(cards) });
    assert.deepEqual(advice.preferredIds, []);
    assert.ok(advice.missing.length);
  }
});

test('supply screens distinguish a tie, a double fit and a conflicting character observation', () => {
  const candidates = options(['Luocha', 'Trailblazer', 'Evanescia', 'Sparxie', 'Sparkle']);
  const choose = supportingBonds => adviseGameChoice({ ...scope, kind: 'supply', candidates,
    state: { preferredBond: 'Phantasmoon Games', supportingBonds } });
  assert.deepEqual(choose().preferredIds, ['3', '4']);
  assert.deepEqual(choose(['Energy']).preferredIds, ['3']);
  assert.deepEqual(choose(['Elation']).preferredIds, ['4']);
  assert.deepEqual(choose(['Elation']).candidates.map(c => c.priority), [0, 0, 1, 2, 0]);
  assert.ok(choose(['Elation', 'Elation']).missing.length);
  candidates[0].bonds = ['Elation'];
  assert.deepEqual(choose(['Energy']).preferredIds, []);
  assert.ok(choose(['Energy']).missing[0].includes('羁绊'));
});

test('net lineup deltas gain tiers only when all other tracked active tiers survive', () => {
  const state = { preferredBond: 'AoE ATK', bondCounts: { 'AoE ATK': 2, 'Galactic Voyager': 2, 'Phantasmoon Games: Roll-Call': 3 } };
  const change = (id, aoe, voyager, moon) => ({
    id, bondDeltas: { 'AoE ATK': aoe, 'Galactic Voyager': voyager, 'Phantasmoon Games: Roll-Call': moon },
  });
  const candidates = [change('stay', 0, 0, 0), change('gain', 2, 0, 0), change('costly', 4, -1, -1)];
  const actual = adviseCurrency({ ...scope, kind: 'lineup', state, candidates });
  assert.deepEqual(actual.preferredIds, ['gain']);
  assert.deepEqual(actual.candidates.map(c => c.priority), [2, 3, 0]);
  assert.match(actual.candidates[1].reasons.join(''), /达到 4 人档.*距 6 人档还差 2 人/);
  assert.match(actual.candidates[2].reasons.join(''), /失去 2 人档.*失去 3 人档/);
  assert.ok(actual.candidates.every(c => c.evidence.length >= 3));
  assert.deepEqual(adviseCurrency({ ...scope, kind: 'lineup', state, candidates: [candidates[2]] }).preferredIds, []);
});

test('sidebars without thresholds, invalid totals and incomplete swaps require review', () => {
  const state = { preferredBond: 'Counter', bondCounts: { Counter: 3, 'Galactic Voyager': 2 } };
  for (const delta of [{ Counter: 2 }, { Counter: 1, 'Galactic Voyager': -3 },
    { Counter: 1.5, 'Galactic Voyager': 0 }, { Counter: 0, 'Galactic Voyager': 0, Combo: -1 }]) {
    const candidates = [{ id: 'stay', bondDeltas: { Counter: 0, 'Galactic Voyager': 0 } }, { id: 'unknown', bondDeltas: delta }];
    const advice = adviseCurrency({ ...scope, kind: 'lineup', state, candidates });
    assert.deepEqual(advice.preferredIds, []);
    assert.ok(advice.missing.length);
  }
  const unknown = adviseCurrency({ ...scope, kind: 'lineup', state: { preferredBond: 'Combo', bondCounts: { Combo: 1 } },
    candidates: [{ id: 'unknown', bondDeltas: { Combo: 1 } }] });
  assert.deepEqual(unknown.preferredIds, []);
  assert.match(unknown.missing[0], /缺少当季完整档位/);
});

test('4.8 overclock advice stays within the verified season and known offers', () => {
  const frame = { ...scope, version: '4.8', kind: 'investment', state: { investmentGoal: 'damage' },
    candidates: options(['Obstinate', 'Trauma Team', 'Market Vitality']) };
  assert.deepEqual(adviseGameChoice(frame).preferredIds, ['2']);
  for (const change of [{ season: 'unknown' }, { runMode: 'standard' },
    { candidates: options(['unknown', 'Trauma Team', 'Market Vitality']) }]) {
    assert.deepEqual(adviseGameChoice({ ...frame, ...change }).preferredIds, []);
  }
});

test('wrong versions, modes, repeated IDs and malformed data never produce an input', () => {
  const frame = { ...scope, kind: 'supply', candidates: options(['Sparkle', 'Sparxie']), state: { preferredBond: 'Elation' } };
  for (const item of [null, { ...frame, version: '4.9' }, { ...frame, runMode: 'standard' },
    { ...frame, family: 'divergent' }, { ...frame, season: undefined }, { ...frame, candidates: [null] },
    { ...frame, candidates: [frame.candidates[0], frame.candidates[0]] }]) {
    const advice = adviseCurrency(item);
    assert.deepEqual(advice.preferredIds, []);
    assert.ok(advice.missing.length);
    assert.equal(Object.hasOwn(advice, 'action'), false);
  }
});

test('4.8 standard investments use verified names and explicit objectives only', () => {
  const request = { ...scope, version: '4.8', runMode: 'standard', kind: 'investment',
    candidates: options(['All-Out Arms', 'Renegotiation: Gold', 'Delayed Returns']),
    state: { investmentGoal: 'delayed-damage' } };
  assert.deepEqual(adviseGameChoice(request).preferredIds, ['3']);
  for (const change of [{ version: '4.7' }, { season: 'unknown' }, { state: {} },
    { candidates: options(['unknown', 'All-Out Arms', 'Delayed Returns']) },
    { candidates: options(['All-Out Arms', 'All-Out Arms', 'Delayed Returns']) }]) {
    assert.deepEqual(adviseGameChoice({ ...request, ...change }).preferredIds, []);
  }
});

test('standard rank investment offers are identified by name independently of card position', () => {
  for (const [cards, investmentGoal, preferred] of [
    [['Complimentary Upgrade', 'Sucker Punch', 'Grassroots Contribution'], 'wave-vulnerability', '2'],
    [['Role Model: Gold', '4-Cost Promotion', 'Lucky Star Blessing'], 'role-model', '1'],
  ]) {
    const advice = adviseCurrency({ ...scope, version: '4.8', runMode: 'standard', kind: 'investment',
      candidates: options(cards), state: { investmentGoal } });
    assert.deepEqual(advice.preferredIds, [preferred]);
    assert.equal(Object.hasOwn(advice, 'action'), false);
  }
});
