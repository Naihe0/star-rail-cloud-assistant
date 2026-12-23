import test from 'node:test';
import assert from 'node:assert/strict';
import { adviseGameChoice } from './game-choices.mjs';

const divergent = { version: '4.7', family: 'divergent', expansion: 'arcadian_chronicles' };
const overclock = { version: '4.7', family: 'currency', season: 'Voyage Into the Canvas', runMode: 'overclock' };

const routes = [
  { id: 'left', domain: 'occurrence', highlighted: true },
  { id: 'middle', domain: 'reward', highlighted: true },
  { id: 'right', domain: 'blank', highlighted: false },
];
const blessings = [
  { id: 'left', name: 'Long Day’s Journey into Day' },
  { id: 'middle', name: 'Arrows Leap Like Meteors' },
  { id: 'right', name: 'Serene Storm' },
];
const investments = [
  { id: 'left', name: 'Obstinate' },
  { id: 'middle', name: 'Trauma Team' },
  { id: 'right', name: 'Market Vitality' },
];

test('replays the camera-mask fork, preserves a tie and honors an explicit Reward objective', () => {
  const state = { mask: 'Camera Mask', curios: ['Window of Fortune'] };
  const fork = { ...divergent, kind: 'route', state, candidates: routes };
  const comparison = adviseGameChoice(fork);
  assert.deepEqual(comparison.preferredIds, ['left', 'middle']);
  assert.ok(comparison.candidates[0].reasons.some(x => x.includes('推荐标记')));
  assert.ok(comparison.candidates[1].reasons.some(x => x.includes('获得并失去')));
  assert.deepEqual(adviseGameChoice({ ...fork, state: { ...state, preferredDomain: 'reward' } }).preferredIds, ['middle']);
  assert.deepEqual(adviseGameChoice({ ...fork, state: {} }).preferredIds, []);
});

test('Comet Handler compares both paths on real blessing names and distinguishes a deficit from expansion', () => {
  const select = paths => adviseGameChoice({
    ...divergent, kind: 'blessing', state: { equation: 'Comet Handler', paths }, candidates: blessings,
  });
  assert.deepEqual(select({ hunt: 2, elation: 1 }).preferredIds, ['left', 'middle']);
  const completes = select({ hunt: 3, elation: 2 });
  assert.deepEqual(completes.preferredIds, ['middle']);
  assert.ok(completes.candidates[1].reasons.some(x => x.includes('立即展开')));
  assert.deepEqual(select({ hunt: 4, elation: 3 }).preferredIds, []);
  assert.ok(select({ hunt: 3 }).missing.length > 0);
});

test('compares three investment descriptions and leaves an unset objective for the agent', () => {
  const frame = { ...overclock, kind: 'investment', candidates: investments };
  const observed = adviseGameChoice(frame);
  assert.deepEqual(observed.preferredIds, []);
  assert.match(observed.candidates[0].reasons.join(''), /6 枚金币/);
  assert.match(observed.candidates[1].reasons.join(''), /生命上限下降 30%/);
  assert.match(observed.candidates[2].reasons.join(''), /1 费或 2 费/);
  assert.ok(observed.missing.length > 0);
  assert.deepEqual(adviseGameChoice({ ...frame, state: { investmentGoal: 'low-cost-upgrades' } }).preferredIds, ['right']);
});

test('investment facts remain readable without promoting the only mapped goal', () => {
  const candidates = [investments[0], { id: 'middle', name: 'Small Copy+' }, { id: 'right', name: 'Expert Recruitment+' }];
  const advice = adviseGameChoice({ ...overclock, kind: 'investment', candidates,
    state: { investmentGoal: 'immediate-coins' } });
  assert.deepEqual(advice.preferredIds, []);
  assert.match(advice.missing.join(''), /effects/);
  assert.equal(advice.candidates[1].effects.goldCoinsGained, 13);
  assert.equal(advice.candidates[2].effects.goldCoinsGained, 12);
  assert.ok(advice.candidates.every(c => c.evidence.length && !c.missing.length));
});

test('Counter advice uses net formation changes and identifies gains as well as losses at real thresholds', () => {
  const frame = { ...overclock, kind: 'lineup', state: { counter: 2, preferredBond: 'Counter' },
    candidates: [{ id: 'lose', counterDelta: -1 }, { id: 'keep', counterDelta: 0 }, { id: 'gain', counterDelta: 2 }] };
  const result = adviseGameChoice(frame);
  assert.match(result.candidates[0].reasons.join(''), /失去 2 人档/);
  assert.match(result.candidates[2].reasons.join(''), /达到 4 人档/);
  assert.deepEqual(result.preferredIds, ['gain']);
});

test('the known technique is scoped to Silver Wolf Lv.999 and ordinary enemies', () => {
  const frame = { ...divergent, kind: 'character', candidates: [{ id: 'sw', name: 'Silver Wolf Lv.999' }] };
  assert.deepEqual(adviseGameChoice({ ...frame, state: { encounterType: 'normal' } }).preferredIds, ['sw']);
  assert.deepEqual(adviseGameChoice({ ...frame, state: { encounterType: 'boss' } }).preferredIds, []);
});

test('replays the Dancer screen without spending or promoting a chance to a guaranteed outcome', () => {
  const frame = { ...divergent, kind: 'event',
    state: { eventName: 'Insights from the Universal Dancer', fragments: 210, preferKeepFragments: true },
    candidates: [{ id: 'fortune', name: 'Tell fortune.', cost: 50, chance: 0.30 },
      { id: 'leave', name: 'Refuse invitation.', cost: 0 }] };
  const actual = adviseGameChoice(frame);
  assert.deepEqual(actual.preferredIds, ['leave']);
  assert.match(actual.candidates[0].reasons.join(''), /50 碎片.*30%.*160/);
  assert.match(actual.candidates[1].reasons.join(''), /保留 210/);
  assert.match(actual.candidates[0].evidence[0], /gameplay-rules\.json#/);
  assert.equal(Object.hasOwn(actual, 'action'), false);
  const update = first => ({ ...frame, candidates: [{ ...frame.candidates[0], ...first }, frame.candidates[1]] });
  const changed = adviseGameChoice(update({ cost: 225, chance: 0.55 }));
  assert.match(changed.candidates[0].reasons.join(''), /225.*55%.*还差 15/);
  assert.deepEqual(adviseGameChoice(update({ chance: null })).preferredIds, []);
  assert.deepEqual(adviseGameChoice(update({ name: 'Unknown offer' })).preferredIds, []);
  assert.deepEqual(adviseGameChoice({ ...frame, state: { ...frame.state, eventName: 'Another Dancer' } }).preferredIds, []);
  assert.deepEqual(adviseGameChoice({ ...frame, state: { ...frame.state, preferKeepFragments: false } }).preferredIds, []);
});

test('unknown rules, partial candidates, conflicting paths, duplicate IDs and wrong season do not rank options', () => {
  const fork = { ...divergent, kind: 'route', state: { preferredDomain: 'reward' }, candidates: routes };
  const checks = [
    null, { ...fork, version: '4.9' }, { ...fork, expansion: 'unknown' }, { ...fork, candidates: [] },
    { ...fork, candidates: [routes[0], routes[0]] }, { ...fork, candidates: [routes[1], { id: 'unknown' }] },
    { ...overclock, runMode: 'standard', kind: 'investment', candidates: investments },
    { ...fork, kind: 'blessing', candidates: [{ id: 'A', name: 'Serene Storm', path: 'hunt' }] },
  ];
  for (const input of checks) {
    const result = adviseGameChoice(input);
    assert.deepEqual(result.preferredIds, []);
    assert.ok(result.missing.length > 0);
    assert.equal(Object.hasOwn(result, 'action'), false);
  }
});

test('Window of Fortune resolves snow-globe acquisition and discard using current balance and item rules', () => {
  const snow = { id: 'snow', name: 'Unmelting Snow in Memory', obtainCost: 200, discardGain: 500 };
  const window = { id: 'window', name: 'Window of Fortune' };
  const wax = { id: 'wax', name: 'Sealing Wax of The Hunt' };
  const choose = (state, candidates, version = '4.7') => adviseGameChoice({
    ...divergent, version, kind: 'curio', state, candidates,
  });
  const acquire = { curios: ['Window of Fortune'], windowStep: 'obtain-then-discard', fragments: 260, preferFragments: true };
  const before = choose(acquire, [snow]);
  assert.deepEqual(before.preferredIds, ['snow']);
  assert.match(before.candidates[0].reasons.join(''), /剩 60.*若下一页.*560.*增加 300/);

  const discard = { ...acquire, windowStep: 'discard', fragments: 60 };
  const after = choose(discard, [wax, snow, window]);
  assert.deepEqual(after.preferredIds, ['snow']);
  assert.match(after.candidates[1].reasons.join(''), /从 60 增至 560/);
  assert.ok(after.candidates[1].evidence.some(source => source.includes('10274?lang=')));
  assert.ok(after.candidates[1].evidence.some(source => source.includes('gameplay-rules.json#')));
  assert.equal(Object.hasOwn(after, 'action'), false);

  for (const state of [{ ...acquire, fragments: 199 }, { ...acquire, preferFragments: false },
    { ...acquire, windowStep: 'obtain' }, { ...acquire, curios: [] }]) {
    assert.deepEqual(choose(state, [snow]).preferredIds, []);
  }
  assert.deepEqual(choose(acquire, [snow], '4.8').preferredIds, []);
  assert.deepEqual(choose(acquire, [{ ...snow, obtainCost: undefined }]).preferredIds, []);
  assert.deepEqual(choose(discard, [{ ...snow, discardGain: 450 }]).preferredIds, []);
  const missing = choose(discard, [wax, window]);
  assert.deepEqual(missing.preferredIds, []);
  assert.ok(missing.missing.length);
  assert.ok(choose(discard, [snow, { ...snow, id: 'other' }]).missing.length);
});

test('4.8 Arcadian routes rank only in the supported expansion', () => {
  const f = { ...divergent, version: '4.8', kind: 'route', state: { preferredDomain: 'reward' }, candidates: routes };
  assert.deepEqual(adviseGameChoice(f).preferredIds, ['middle']);
  assert.deepEqual(adviseGameChoice({ ...f, expansion: 'unknown' }).preferredIds, []);
});
