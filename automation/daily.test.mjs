import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyActions, decideDaily } from './daily.mjs';

const west = 'example-ornament';
const bud = 'example-calyx';
const plan = { stageIds: [bud, west], preferredStageKinds: ['relic', 'ornament'], drainAfterCap: true, teamPresetId: 'team-3' };
const locked = Array(5).fill('locked');
const claimed = Array(5).fill('claimed');
const capped = { activity: 500, tiers: claimed };

function stages(doubleRemaining) {
  return [
    { id: bud, kind: 'calyx', cost: 10, maxRuns: 6, doubleRemaining: 0 },
    { id: west, kind: 'ornament', cost: 40, maxRuns: 6, doubleRemaining },
  ];
}

function frame(screen, daily = {}, visibleActions = []) {
  return { flow: 'daily', screen: 'daily.' + screen, daily: { visibleActions, ...daily } };
}

function expectAction(screen, daily, name, params) {
  const action = 'daily.' + name;
  const observation = frame(screen, daily, [action]);
  const before = structuredClone(observation);
  const result = decideDaily(observation);
  assert.equal(result.mode, 'action', result.reason);
  assert.equal(result.action, action);
  assert.deepEqual(result.params, params);
  assert.ok(dailyActions.includes(result.action));
  assert.deepEqual(observation, before, 'the decision must not mutate its input');
  return result;
}

test('new cycle, free Express Supply, assignment, and reordered training cards', () => {
  expectAction('supply', { supplyStatus: 'claimable', rewardJade: 90, freeClaim: true }, 'claimSupply');
  expectAction('reward', { rewardSource: 'expressSupply', itemsVerified: true }, 'dismissReward');
  expectAction('hud', {}, 'openGuide');
  expectAction('guide', {}, 'openTraining');
  const login = { id: 'login', status: 'claimable' };
  const assignment = { id: 'assignment', status: 'incomplete' };
  const fresh = { training: { activity: 0, tiers: locked }, cards: [login, assignment] };
  expectAction('training', fresh, 'claimCard', { cardId: 'login' });
  const at100 = { activity: 100, tiers: ['claimable', ...locked.slice(1)] };
  expectAction('training', { training: at100 }, 'claimTier', { threshold: 100 });
  const next = { training: { activity: 100, tiers: ['claimed', ...locked.slice(1)] },
    cards: [assignment, { ...login, status: 'claimed' }], assignmentReady: true };
  expectAction('training', next, 'openAssignments');
  expectAction('assignments', { readyCount: 2 }, 'collectAssignments');
  expectAction('reward', { rewardSource: 'assignment', itemsVerified: true }, 'dismissReward');
  expectAction('assignments', { readyCount: 0 }, 'returnToHud');
  expectAction('training', { ...next, cards: [{ ...assignment, status: 'claimable' }] },
    'claimCard', { cardId: 'assignment' });
  expectAction('training', { ...next, cards: [{ id: 'spendPower', status: 'incomplete' }],
    ordinaryPower: 300, plan }, 'openStaminaGuide');
});

test('ordinary power 300 → 60 → 20 → 0, seven double ornaments and two approved calyx waves', () => {
  for (const [ordinaryPower, doubleRemaining, stageId, runs, cost] of [
    [300, 9, west, 6, 240], [60, 3, west, 1, 40], [20, 2, bud, 2, 20],
  ]) {
    const context = { ordinaryPower, plan, stages: stages(doubleRemaining) };
    expectAction('staminaGuide', context, 'openStage', { stageId });
    const stage = { ...context, selectedStageId: stageId, quickRefill: false, selectedRuns: runs };
    if (ordinaryPower === 300) {
      expectAction('staminaSetup', { ...stage, quickRefill: true }, 'disableQuickRefill');
    }
    expectAction('staminaSetup', { ...stage, selectedRuns: runs === 1 ? 2 : 1 },
      'setRuns', { stageId, runs });
    const quoted = { ...stage, powerSource: 'ordinary', quotedCost: cost };
    expectAction('staminaSetup', quoted, 'startStage', { stageId, runs, cost });
    if (stageId === west) {
      expectAction('party', { ...quoted, selectedPresetId: 'other', visiblePresetIds: ['team-3'] },
        'selectTeamPreset', { presetId: 'team-3' });
      expectAction('party', { ...quoted, selectedPresetId: 'team-3', teamVerified: true },
        'enterStage', { stageId, runs, cost });
      expectAction('encounter', { selectedStageId: stageId, plan, enemyVerified: true }, 'engageEnemy');
    }
    expectAction('battle', { selectedStageId: stageId, plan, autoBattle: false }, 'enableAutoBattle');
    expectAction('battle', { selectedStageId: stageId, plan, autoBattle: true }, 'waitForBattle');
    expectAction('staminaResult', { selectedStageId: stageId, plan, victory: true, resultVerified: true }, 'leaveResult');
  }
  expectAction('staminaGuide', { plan, ordinaryPower: 0 }, 'openTraining');
  expectAction('staminaGuide', { plan, ordinaryPower: 0 }, 'returnToHud');
  const result = decideDaily(frame('training', {
    training: capped, supplyStatus: 'claimed', ordinaryPower: 0, plan,
  }));
  assert.equal(result.mode, 'done');
});

test('relic and ornament stages share first priority, with double rewards and plan order breaking ties', () => {
  const cavern = 'approved-cavern';
  const [calyx, ornament] = stages(0);
  const relic = { ...ornament, id: cavern, kind: 'relic' };
  const rows = [{ ...calyx, doubleRemaining: 6 }, relic, ornament];
  const context = { stages: rows, ordinaryPower: 40, plan: { ...plan, stageIds: [bud, cavern, west] } };
  expectAction('staminaGuide', context, 'openStage', { stageId: cavern });
  expectAction('staminaGuide', { ...context, plan: { ...plan, stageIds: [bud, west, cavern] } },
    'openStage', { stageId: west });
  expectAction('staminaGuide', { ...context, stages: [rows[0], relic, { ...ornament, doubleRemaining: 1 }] },
    'openStage', { stageId: west });
  expectAction('staminaGuide', { ...context, plan: { ...plan, stageIds: [bud] } },
    'openStage', { stageId: bud });
  expectAction('staminaGuide', { ...context, ordinaryPower: 30 }, 'openStage', { stageId: bud });
});

test('unconfigured and custom farming preferences work across supported stage kinds', () => {
  const context = { stages: stages(0), ordinaryPower: 80 };
  const plain = { stageIds: [west, bud], drainAfterCap: true };
  const doubledCalyx = [{ ...context.stages[0], doubleRemaining: 1 }, context.stages[1]];
  expectAction('staminaGuide', { ...context, plan: plain }, 'openStage', { stageId: west });
  expectAction('staminaGuide', { ...context, stages: doubledCalyx, plan: plain }, 'openStage', { stageId: bud });
  expectAction('staminaGuide', { ...context, plan: { ...plain, preferredStageKinds: ['calyx'] } }, 'openStage', { stageId: bud });
  for (const preferredStageKinds of ['calyx', ['unknown'], null]) {
    assert.equal(decideDaily(frame('staminaGuide', { ...context, plan: { ...plain, preferredStageKinds } }, dailyActions)).mode, 'agent');
  }
});

test('at cap only unclaimed tiers are collected and old claimed status yields zero actions', () => {
  const allReady = { activity: 500, tiers: Array(5).fill('claimable') };
  expectAction('training', { training: allReady }, 'claimTier', { threshold: 100 });
  const partial = { activity: 500, tiers: [...claimed.slice(0, 3), 'claimable', 'claimable'] };
  expectAction('training', { training: partial }, 'claimTier', { threshold: 400 });
  expectAction('reward', { rewardSource: 'activityTier', itemsVerified: true }, 'dismissReward');
  for (const status of ['claimed', 'notEntitled']) {
    for (const screen of ['hud', 'guide', 'training']) {
      assert.equal(decideDaily(frame(screen, { training: capped, supplyStatus: status })).mode, 'done');
    }
    expectAction('supply', { supplyStatus: status }, 'returnToHud');
  }
  expectAction('training', { training: capped }, 'returnToHud');
  expectAction('hud', { training: capped }, 'openSupplyStatus');
  assert.equal(decideDaily(frame('staminaGuide', {
    ordinaryPower: 100, training: capped, supplyStatus: 'claimed', plan: { stageIds: [west] },
  }, dailyActions)).mode, 'done');
  assert.equal(decideDaily(frame('training', { training: allReady, supplyStatus: 'claimed' })).mode, 'agent');
});

test('login 100 + assignment 100 + spending 200 + enemies 100 unlock all five tiers together', () => {
  const cards = [
    { id: 'login', status: 'claimable' }, { id: 'assignment', status: 'claimable' },
    { id: 'spendPower', status: 'claimable' }, { id: 'defeatEnemies', status: 'claimable' },
  ];
  for (const [i, activity] of [0, 100, 200, 400].entries()) {
    const tiers = [100, 200, 300, 400, 500].map(n => n <= activity ? 'claimable' : 'locked');
    // The just-claimed cards moved behind the remaining actionable cards.
    const reordered = [...cards.slice(i), ...cards.slice(0, i).map(c => ({ ...c, status: 'claimed' }))];
    expectAction('training', { training: { activity, tiers }, cards: reordered }, 'claimCard', { cardId: cards[i].id });
  }
  expectAction('training', { training: { activity: 500, tiers: Array(5).fill('claimable') } },
    'claimTier', { threshold: 100 });
  assert.equal(decideDaily(frame('training', { training: capped, supplyStatus: 'claimed' })).mode, 'done');
});

test('partial card recognition can claim a confirmed button or fall back to independently verified tiers', () => {
  const training = { activity: 100, tiers: ['claimable', ...locked.slice(1)] };
  const context = { training, cardsComplete: false, assignmentReady: true };
  const ready = { id: 'login', status: 'claimable' };
  const pending = { id: 'assignment', status: 'incomplete' };
  expectAction('training', { ...context, cards: [pending, ready] }, 'claimCard', { cardId: 'login' });
  expectAction('training', { ...context, cards: [pending] }, 'claimTier', { threshold: 100 });
  expectAction('training', { ...context, cards: [ready] }, 'claimTier', { threshold: 100 });
  const atZero = frame('training', { ...context, training: { activity: 0, tiers: locked }, cards: [pending] },
    ['daily.openAssignments', 'daily.claimCard']);
  assert.equal(decideDaily(atZero).mode, 'agent');
});

test('honors the remaining bonus, re-reads the quote, and checks affordability after the balance changes', () => {
  const context = { plan, ordinaryPower: 70, stages: stages(1), selectedStageId: west,
    selectedRuns: 1, quickRefill: false, powerSource: 'ordinary', quotedCost: 40 };
  expectAction('staminaSetup', context, 'startStage', { stageId: west, runs: 1, cost: 40 });
  const approved = { ...context, ordinaryPower: 300 };
  expectAction('staminaSetup', approved, 'startStage', { stageId: west, runs: 1, cost: 40 });
  for (const changes of [
    { ordinaryPower: 20 }, { quickRefill: undefined }, { selectedStageId: bud },
    { powerSource: 'reserve' }, { powerSource: 'jade' }, { quotedCost: 80 },
    { quotedCost: 0 }, { plan: { ...plan, stageIds: [bud] } },
    { stages: [stages(1)[0]] }, { stages: stages(1).map(s => ({ ...s, doubleRemaining: undefined })) },
    { stages: stages(1).map(s => ({ ...s, cost: 1 })) }, { ordinaryPower: -1 },
    { plan: { ...plan, drainAfterCap: false }, training: capped },
  ]) {
    assert.equal(decideDaily(frame('staminaSetup', { ...context, ...changes }, dailyActions)).mode, 'agent');
  }
  assert.equal(decideDaily(frame('party', { ...context, selectedPresetId: 'team-3' }, dailyActions)).mode, 'agent');
});

test('free pending evidence, recognized screen, and coherent training state are required', () => {
  for (const unsafe of [
    frame('supply', { supplyStatus: 'claimable', rewardJade: 90 }, dailyActions),
    frame('supply', { supplyStatus: 'claimable', rewardJade: 300, freeClaim: true }, dailyActions),
    frame('supply', { supplyStatus: 'purchase', rewardJade: 90, freeClaim: true }, dailyActions),
    frame('supply', { supplyStatus: 'claimable', rewardJade: 90, freeClaim: true }),
    frame('training', { training: { activity: 500, tiers: locked } }, dailyActions),
    frame('training', { training: { activity: 0, tiers: locked }, cards: Array(2) }, dailyActions),
    frame('training', { training: { activity: 500, tiers: Array(5) } }, dailyActions),
    frame('assignments', {}, dailyActions), frame('battle', { autoBattle: true }, dailyActions),
    frame('reward', { rewardSource: 'unknown', itemsVerified: true }, dailyActions),
    frame('staminaResult', { plan, selectedStageId: west, victory: false, resultVerified: true }, dailyActions),
    frame('refillConfirmation', {}, dailyActions), frame('purchase', {}, dailyActions),
    { ...frame('hud', {}, dailyActions), flow: 'other' }, {}, null,
  ]) {
    assert.equal(decideDaily(unsafe).mode, 'agent');
  }
});

test('live batch limits constrain count, stage selection, quote and party entry', () => {
  const context = { plan: { ...plan, maxRunsPerBatch: 2, maxPowerPerBatch: 40 },
    ordinaryPower: 300, stages: stages(9), selectedStageId: west,
    quickRefill: false, selectedRuns: 6, powerSource: 'ordinary', quotedCost: 240 };
  expectAction('staminaSetup', context, 'setRuns', { stageId: west, runs: 1 });
  const quoted = { ...context, selectedRuns: 1, quotedCost: 40 };
  expectAction('staminaSetup', quoted, 'startStage', { stageId: west, runs: 1, cost: 40 });
  expectAction('party', { ...quoted, selectedPresetId: 'team-3', teamVerified: true },
    'enterStage', { stageId: west, runs: 1, cost: 40 });
  assert.equal(decideDaily(frame('party', { ...context, selectedPresetId: 'team-3', teamVerified: true }, dailyActions)).mode, 'agent');
  expectAction('staminaSetup', { ...context, plan: { ...plan, maxRunsPerBatch: 2 } },
    'setRuns', { stageId: west, runs: 2 });
  expectAction('staminaGuide', { ...context, plan: { ...plan, maxPowerPerBatch: 20 } },
    'openStage', { stageId: bud });
  for (const key of ['maxRunsPerBatch', 'maxPowerPerBatch']) {
    for (const value of [0, -1, 1.5, '1', null, NaN, Infinity]) {
      assert.equal(decideDaily(frame('staminaSetup', { ...quoted, plan: { ...plan, [key]: value } }, dailyActions)).mode, 'agent');
    }
  }
});
