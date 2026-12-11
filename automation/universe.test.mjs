import assert from 'node:assert/strict';
import test from 'node:test';

import { decideUniverse, universeActions } from './universe.mjs';

const simulated = Object.freeze({
  family: 'simulated',
  mode: 'unknowable_domain',
  goal: 'finish_run',
  targetStage: 'chaotic_ripples_00',
  targetDomains: 18,
});

const divergent = Object.freeze({
  family: 'divergent',
  mode: 'cyclical_extrapolation',
  expansion: 'arcadian_chronicles',
  goal: 'weekly_points',
  targetStage: 'cyclical_v',
  targetPoints: 18_000,
});

const planar = Object.freeze({
  family: 'planar',
  mode: 'planar_ornament_extraction',
  goal: 'planar_extract',
  planar: Object.freeze({
    stage: 'within_the_west_wind',
    difficulty: 'v',
    teamId: 'team_3',
    runs: 6,
    allowTrailblazePower: true,
    requireDouble: true,
  }),
});

const freeContinuation = Object.freeze({ id: 'next', kind: 'continue', enterable: true, free: true });

function runView(task, screen, evidence = {}) {
  return {
    family: task.family,
    mode: task.mode,
    expansion: task.expansion,
    screen,
    run: { id: 'saved-run', stage: task.targetStage, status: 'active' },
    ...evidence,
  };
}

function planarView(screen, evidence = {}) {
  return {
    family: planar.family,
    mode: planar.mode,
    screen,
    planar: {
      stage: planar.planar.stage,
      difficulty: planar.planar.difficulty,
      teamId: planar.planar.teamId,
      ...evidence,
    },
  };
}

function expectAction(result, action, params) {
  assert.equal(result.mode, 'action');
  assert.equal(result.action, action);
  assert.ok(universeActions.includes(result.action));
  assert.ok(result.reason.length > 0);
  assert.deepEqual(result.params, params);
}

test('resumes the matching existing Unknowable Domain save and gates mode, stage and save ID', () => {
  const view = runView(simulated, 'hub', { canResume: true });
  expectAction(decideUniverse({ task: simulated, view }), 'universe.resume_run',
    { mode: simulated.mode, runId: 'saved-run' });
  for (const [task, observed] of [
    [{ ...simulated, mode: 'standard' }, view],
    [{ ...simulated, goal: 'weekly_points', targetPoints: 18_000 }, view],
    [{ ...simulated, targetStage: 'ordinary_unknowable_domain_00' }, view],
    [{ ...simulated, runId: 'other-save' }, view],
    [simulated, { ...view, mode: divergent.mode }],
    [simulated, { ...view, run: undefined }],
    [simulated, { ...view, canResume: false }],
    [simulated, { ...view, interruption: 'login_expired' }],
  ]) {
    assert.equal(decideUniverse({ task, view: observed }).mode, 'agent');
  }
  assert.equal(decideUniverse().mode, 'agent');
});

test('uses verified automatic combat and limits waiting per observation', () => {
  const view = runView(simulated, 'combat', {
    combatId: 'domain-encounter', autoBattle: 'off', autoBattleControl: true, autoBattleSafe: true,
  });
  const battle = { mode: simulated.mode, runId: 'saved-run', combatId: 'domain-encounter' };
  expectAction(decideUniverse({ task: simulated, view }), 'universe.enable_auto_battle', battle);
  expectAction(decideUniverse({ task: simulated, view: { ...view, autoBattle: 'on' } }), 'universe.wait',
    { ...battle, maxWaitMs: 15_000 });
  expectAction(decideUniverse({ task: simulated, view: runView(simulated, 'loading') }), 'universe.wait',
    { mode: simulated.mode, runId: 'saved-run', maxWaitMs: 15_000 });
  for (const observed of [
    { ...view, combatId: undefined },
    { ...view, autoBattleSafe: undefined },
    { ...view, autoBattle: 'on', autoBattleSafe: false },
    { ...view, manualRequired: true },
    { ...view, autoBattle: 'on', stalled: true },
  ]) {
    assert.equal(decideUniverse({ task: simulated, view: observed }).mode, 'agent');
  }
});

test('advances a confirmed sole free route and leaves choices and fees for review', () => {
  const routeEvidence = { routeChoiceRequired: false, routes: [freeContinuation] };
  for (const screen of ['stage', 'stage_results']) {
    expectAction(decideUniverse({ task: simulated, view: runView(simulated, screen, routeEvidence) }),
      'universe.advance_stage', { mode: simulated.mode, runId: 'saved-run', targetId: 'next' });
  }
  for (const screen of ['blessing', 'scepter', 'equation', 'curio', 'event', 'route_choice', 'resource_offer']) {
    assert.equal(decideUniverse({ task: simulated, view: runView(simulated, screen, routeEvidence) }).mode, 'agent');
  }
  for (const evidence of [
    { ...routeEvidence, routeChoiceRequired: true },
    { ...routeEvidence, decisionRequired: true },
    { ...routeEvidence, routes: [freeContinuation, { ...freeContinuation, id: 'alternate' }] },
    { ...routeEvidence, routes: [{ ...freeContinuation, free: false }] },
    { ...routeEvidence, routes: [{ ...freeContinuation, kind: 'new-route' }] },
  ]) {
    assert.equal(decideUniverse({ task: simulated, view: runView(simulated, 'stage', evidence) }).mode, 'agent');
  }
});

test('Unknowable Domain requires the authorized clear and only claims specified free rewards', () => {
  const view = runView(simulated, 'results', {
    run: { id: 'saved-run', stage: simulated.targetStage, status: 'cleared', domains: 18 },
    rewards: [
      { id: 'chaotic-ripples-clear', state: 'claimable' },
      { id: 'unrequested-reward', state: 'claimable' },
    ],
    claim: { controlId: 'claim-clear', rewardIds: ['chaotic-ripples-clear'], free: true },
  });
  assert.equal(decideUniverse({ task: simulated, view }).mode, 'done');
  assert.equal(decideUniverse({ task: simulated, view: { ...view, run: { ...view.run, domains: 17 } } }).mode, 'agent');

  const task = { ...simulated, rewardIds: ['chaotic-ripples-clear'] };
  expectAction(decideUniverse({ task, view }), 'universe.claim_rewards',
    { controlId: 'claim-clear', rewardIds: ['chaotic-ripples-clear'] });

  const rewards = [{ id: 'chaotic-ripples-clear', state: 'claimed' }];
  assert.equal(decideUniverse({ task, view: { ...view, rewards } }).mode, 'done');
  for (const changes of [
    { claim: { ...view.claim, free: false } },
    { claim: { ...view.claim, rewardIds: ['chaotic-ripples-clear', 'unrequested-reward'] } },
    { rewards: [{ id: 'chaotic-ripples-clear', state: 'locked' }] },
    { rewards: [view.rewards[0], view.rewards[0]] },
  ]) {
    assert.equal(decideUniverse({ task, view: { ...view, ...changes } }).mode, 'agent');
  }
});

test('Divergent Universe verifies weekly points before opening or claiming weekly rewards', () => {
  const outcome = runView(divergent, 'results', {
    run: { id: 'saved-run', stage: divergent.targetStage, status: 'cleared' },
    weekly: { points: 18_000, canOpenRewards: true },
  });
  assert.equal(decideUniverse({ task: divergent, view: outcome }).mode, 'done');
  assert.equal(decideUniverse({
    task: divergent, view: { ...outcome, weekly: { points: 16_000, canOpenRewards: true } },
  }).mode, 'agent');
  assert.equal(decideUniverse({
    task: divergent, view: { ...outcome, run: { ...outcome.run, status: 'ended' } },
  }).mode, 'done');
  const pointsOnly = { ...divergent, targetStage: undefined };
  assert.equal(decideUniverse({
    task: pointsOnly,
    view: runView(divergent, 'hub', { run: undefined, weekly: { points: 18_000 } }),
  }).mode, 'done');
  assert.equal(decideUniverse({ task: pointsOnly, view: runView(divergent, 'hub', { canResume: true }) }).mode, 'agent');

  const task = { ...divergent, rewardIds: ['weekly_16000', 'weekly_18000'] };
  expectAction(decideUniverse({ task, view: outcome }), 'universe.open_weekly_rewards', { mode: divergent.mode });

  const weeklyView = runView(divergent, 'weekly_rewards', {
    run: undefined,
    weekly: { points: 18_000 },
    rewards: task.rewardIds.map((id) => ({ id, state: 'claimable' })),
    claim: { controlId: 'weekly-claim', rewardIds: task.rewardIds, free: true },
  });
  expectAction(decideUniverse({ task, view: weeklyView }), 'universe.claim_rewards',
    { controlId: 'weekly-claim', rewardIds: task.rewardIds });
  assert.equal(decideUniverse({
    task, view: { ...weeklyView, rewards: weeklyView.rewards.map((row) => ({ ...row, state: 'claimed' })) },
  }).mode, 'done');
});

test('Cyclical Extrapolation requires confirmed Arcadian Chronicles before any completion, claim or resume', () => {
  const authorized = { ...divergent, rewardIds: ['weekly_18000'] };
  const resume = runView(authorized, 'hub', { canResume: true });
  const weekly = runView(authorized, 'weekly_rewards', {
    run: undefined,
    weekly: { points: 18_000 },
    rewards: [{ id: 'weekly_18000', state: 'claimable' }],
    claim: { controlId: 'weekly-claim', rewardIds: ['weekly_18000'], free: true },
  });

  expectAction(decideUniverse({ task: authorized, view: resume }), 'universe.resume_run',
    { mode: authorized.mode, runId: 'saved-run' });
  expectAction(decideUniverse({ task: authorized, view: weekly }), 'universe.claim_rewards',
    { controlId: 'weekly-claim', rewardIds: ['weekly_18000'] });
  for (const view of [resume, weekly, { ...weekly, rewards: [{ id: 'weekly_18000', state: 'claimed' }] }]) {
    for (const [taskExpansion, viewExpansion] of [
      [undefined, 'arcadian_chronicles'],
      ['arcadian_chronicles', undefined],
      ['arcadian_chronicles', 'protean_hero'],
      ['protean_hero', 'arcadian_chronicles'],
      ['protean_hero', 'protean_hero'],
    ]) {
      const task = { ...authorized, expansion: taskExpansion };
      assert.equal(decideUniverse({ task, view: { ...view, expansion: viewExpansion } }).mode, 'agent');
    }
  }
});

test('planar setup requires the exact preset, regular power, batch, no refill and requested double coverage', () => {
  const configuration = {
    selectedRuns: 6,
    runChoices: [1, 2, 3, 4, 5, 6],
    regularPower: 240,
    autoRefill: false,
    doubleRemaining: 9,
    canBegin: true,
    cost: { kind: 'trailblaze_power', amount: 240 },
  };
  const stage = { stage: planar.planar.stage, difficulty: planar.planar.difficulty };
  const setup = (evidence, task = planar) => decideUniverse({
    task,
    view: planarView('planar_setup', { ...configuration, ...evidence }),
  });

  expectAction(setup({ autoRefill: true, autoRefillControl: true }), 'universe.disable_quick_refill', stage);
  expectAction(setup({ selectedRuns: 3 }), 'universe.select_planar_runs', { ...stage, runs: 6 });
  expectAction(setup({}), 'universe.begin_planar_extraction',
    { ...stage, teamId: 'team_3', runs: 6, trailblazePower: 240 });

  for (const changes of [
    { regularPower: 239 },
    { autoRefill: true },
    { doubleRemaining: 5 },
    { cost: { kind: 'stellar_jade', amount: 240 } },
    { cost: { kind: 'reserved_trailblaze_power', amount: 240 } },
    { cost: { kind: 'immersifier', amount: 6 } },
    { cost: { kind: 'trailblaze_power', amount: 120 } },
    { teamId: 'team_other' },
    { stage: 'other_stage' },
    { attemptId: 'existing-run' },
    { completedRuns: 1 },
  ]) {
    assert.equal(setup(changes).mode, 'agent');
  }
  assert.equal(setup({}, { ...planar, planar: { ...planar.planar, allowTrailblazePower: false } }).mode, 'agent');
});

test('planar boss interaction and completion stay bound to the known batch', () => {
  const batch = { attemptId: 'planar-run', selectedRuns: 6 };
  const view = planarView('planar_approach', {
    ...batch, target: { id: 'boss', ready: true, controlVisible: true, free: true },
  });
  expectAction(decideUniverse({ task: planar, view }), 'universe.start_planar_combat', {
    stage: planar.planar.stage, difficulty: planar.planar.difficulty, attemptId: 'planar-run', targetId: 'boss',
  });
  assert.equal(decideUniverse({
    task: planar, view: { ...view, planar: { ...view.planar, target: { ...view.planar.target, ready: false } } },
  }).mode, 'agent');
  assert.equal(decideUniverse({
    task: { ...planar, planar: { ...planar.planar, attemptId: 'different-run' } }, view,
  }).mode, 'agent');
  assert.equal(decideUniverse({
    task: planar, view: { ...view, planar: { ...view.planar, teamId: undefined } },
  }).mode, 'agent');
  for (const completedRuns of [0, 5, 7]) {
    assert.equal(decideUniverse({
      task: planar, view: planarView('planar_results', { ...batch, completedRuns, status: 'cleared' }),
    }).mode, 'agent');
  }
  assert.equal(decideUniverse({
    task: planar, view: planarView('planar_results', { ...batch, completedRuns: 6, status: 'cleared' }),
  }).mode, 'done');
});
