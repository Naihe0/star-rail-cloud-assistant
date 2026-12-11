/**
 * Decide one action from a fresh, normalized game observation. Identifiers in
 * task and view are exact values assigned by the caller. Read them from the
 * current view or from a verified, uninterrupted run. Leave uncertain fields
 * absent. The module has no access to the game and performs no inputs.
 *
 * task.family / task.mode:
 *   simulated / unknowable_domain
 *   divergent / cyclical_extrapolation requires task.expansion and
 *     view.expansion to identify Arcadian Chronicles ("arcadian_chronicles").
 *   planar / planar_ornament_extraction
 *
 * Goals:
 *   finish_run: task.runId or task.targetStage; optional task.targetDomains.
 *   weekly_points: Divergent Universe and task.targetPoints. An active run
 *     also requires task.runId or task.targetStage.
 *   planar_extract: task.planar {stage, difficulty, teamId, runs (1–6),
 *     allowTrailblazePower, requireDouble?, attemptId?}. One authorized batch.
 *   Optional task.rewardIds lists the exact free rewards this task may claim.
 *
 * view.family and view.mode must both match the task. view.screen names:
 *   hub/loading/combat/stage/stage_results/results:
 *     view.run {id, stage, status: "active"|"cleared", domains?}.
 *     view.canResume confirms the matching save's Resume control.
 *     view.autoBattle is "on" or "off"; view.combatId must identify the battle.
 *     view.autoBattleControl and view.autoBattleSafe must both be true to
 *     enable auto. view.manualRequired requests direct supervision.
 *     view.routes contains visible destinations {id, kind:"continue",
 *     enterable, free}; view.routeChoiceRequired must explicitly be false.
 *   weekly_rewards (also results or hub): view.weekly {points, canOpenRewards}.
 *     Read the current shared periodic point total. Version 4.2 consolidated
 *     the Currency Wars and Simulated Universe tracks
 *     (https://www.hoyolab.com/article/44548609).
 *   results/weekly_rewards: view.rewards [{id, state:"claimable"|"claimed"}].
 *     view.claim {controlId, rewardIds, free} lists everything the button claims.
 *   planar_setup/planar_approach/planar_results/loading/combat:
 *     view.planar {stage, difficulty, teamId?, attemptId?, completedRuns?,
 *       selectedRuns?, runChoices?, autoRefill?, autoRefillControl?, canBegin?,
 *       regularPower?, cost?:{kind, amount}, doubleRemaining?, target?,
 *       status?: "cleared"}.
 *     target {id, ready, controlVisible, free} describes the verified boss.
 *     An active batch requires view.planar.attemptId. Result scope is verified
 *     by that ID or by a trusted handoff from the exact batch selection.
 *   Any view.interruption, view.stalled, or view.decisionRequired hands back
 *   control. Unknown screens, changed selections, and unseen choices do too.
 *
 * Execute one action, then obtain new evidence. A wait is a single bounded
 * observation. Mark the view stalled if the same wait reaches its deadline.
 */

export const universeActions = Object.freeze([
  'universe.resume_run',
  'universe.enable_auto_battle',
  'universe.wait',
  'universe.advance_stage',
  'universe.open_weekly_rewards',
  'universe.claim_rewards',
  'universe.disable_quick_refill',
  'universe.select_planar_runs',
  'universe.begin_planar_extraction',
  'universe.start_planar_combat',
]);

const modes = {
  simulated: { mode: 'unknowable_domain', goals: ['finish_run'] },
  divergent: {
    mode: 'cyclical_extrapolation',
    expansion: 'arcadian_chronicles',
    goals: ['finish_run', 'weekly_points'],
  },
  planar: { mode: 'planar_ornament_extraction', goals: ['planar_extract'] },
};

const waitMillis = 15_000;
const planarRunCost = 40;

const hasId = (value) => typeof value === 'string' && value.trim().length > 0;
const nonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;
const positiveInteger = (value) => nonnegativeInteger(value) && value > 0;
const validIds = (value) => Array.isArray(value) && [...value].every(hasId) &&
  new Set(value).size === value.length;
const agent = (reason) => ({ mode: 'agent', reason });
const done = (reason) => ({ mode: 'done', reason });
const action = (name, params, reason) => ({ mode: 'action', action: `universe.${name}`, params, reason });

function runMatches(task, run) {
  return hasId(run?.id) &&
    (task.runId === undefined || task.runId === run.id) &&
    (task.targetStage === undefined || task.targetStage === run.stage);
}

function resolveClaim(view, requestedIds) {
  if (requestedIds.length === 0) {
    return done('The authorized objective is verified.');
  }

  if (!Array.isArray(view.rewards)) {
    return agent('Verify the state of the requested rewards on this screen.');
  }

  const rewardRows = requestedIds.map((id) => view.rewards.filter((reward) => reward?.id === id));
  if (rewardRows.some((rows) => rows.length !== 1)) {
    return agent('The requested rewards are missing or ambiguous on the current screen.');
  }

  const remaining = requestedIds.filter((_, index) => rewardRows[index][0].state !== 'claimed');
  if (remaining.length === 0) {
    return done('The objective and all requested rewards are verified.');
  }

  const claim = view.claim;
  const claimable = new Set(rewardRows.flat().filter((row) => row.state === 'claimable').map((row) => row.id));
  if (claim?.free !== true || !hasId(claim.controlId) || !validIds(claim.rewardIds) ||
      claim.rewardIds.length === 0 || !claim.rewardIds.every((id) => claimable.has(id))) {
    return agent('Verify a free claim control whose full scope contains only requested claimable rewards.');
  }

  return action('claim_rewards', { controlId: claim.controlId, rewardIds: [...claim.rewardIds] },
    'Claim only the verified rewards on the authorized list.');
}

function combatOrLoad(view, context) {
  if (view.screen === 'loading') {
    return action('wait', { ...context, maxWaitMs: waitMillis }, 'Observe the recognized loading screen once.');
  }

  if (view.manualRequired || view.autoBattleSafe === false || !hasId(view.combatId)) {
    return agent('Verify whether the current battle can safely use automatic combat.');
  }

  const battle = { ...context, combatId: view.combatId };
  if (view.autoBattle === 'on') {
    return action('wait', { ...battle, maxWaitMs: waitMillis }, 'Observe the confirmed auto-battle once.');
  }
  if (view.autoBattle === 'off' && view.autoBattleControl === true && view.autoBattleSafe === true) {
    return action('enable_auto_battle', battle, 'Use the available auto-battle control for the verified encounter.');
  }

  return agent('The automatic combat state or control is not verified.');
}

function weeklyOutcome(task, view, rewardIds) {
  if (!nonnegativeInteger(view.weekly?.points)) {
    return agent('Read the current weekly point total.');
  }
  if (view.weekly.points < task.targetPoints) {
    return agent('The weekly target still needs points. Review the next run and its scope.');
  }
  if (rewardIds.length === 0 || view.screen === 'weekly_rewards') {
    return resolveClaim(view, rewardIds);
  }
  if (view.weekly.canOpenRewards === true) {
    return action('open_weekly_rewards', { mode: task.mode }, 'Open the verified weekly reward screen for the requested awards.');
  }

  return agent('Find the weekly reward screen before claiming the requested rewards.');
}

function decideRun(task, view, rewardIds) {
  if (task.goal === 'weekly_points' &&
      (view.screen === 'weekly_rewards' ||
        (view.screen === 'hub' && nonnegativeInteger(view.weekly?.points) && view.weekly.points >= task.targetPoints))) {
    return weeklyOutcome(task, view, rewardIds);
  }

  if ((task.runId === undefined && task.targetStage === undefined) || !runMatches(task, view.run)) {
    return agent('Verify the requested stage and existing run before issuing a run action.');
  }

  const run = view.run;
  const context = { mode: task.mode, runId: run.id };
  if (view.screen === 'results') {
    if (task.goal === 'weekly_points') {
      return weeklyOutcome(task, view, rewardIds);
    }
    if (run.status !== 'cleared' ||
        (task.targetDomains !== undefined && (!nonnegativeInteger(run.domains) || run.domains < task.targetDomains))) {
      return agent('The result does not verify the requested run completion.');
    }
    return resolveClaim(view, rewardIds);
  }

  if (run.status !== 'active') {
    return agent('Verify that the identified save or run is still active.');
  }

  switch (view.screen) {
    case 'hub':
      return view.canResume === true
        ? action('resume_run', context, 'Resume the verified existing save.')
        : agent('The matching save has no verified Resume control.');
    case 'loading':
    case 'combat':
      return combatOrLoad(view, context);
    case 'stage':
    case 'stage_results': {
      const next = Array.isArray(view.routes) && view.routes.length === 1 ? view.routes[0] : undefined;
      return view.routeChoiceRequired === false && hasId(next?.id) && next.kind === 'continue' &&
        next.enterable === true && next.free === true
        ? action('advance_stage', { ...context, targetId: next.id }, 'Advance along the sole verified continuation.')
        : agent('Review the next domain, route, event, or resource choice.');
    }
    default:
      return agent('Review the current universe screen before continuing the run.');
  }
}

function decidePlanar(task, view, rewardIds) {
  const plan = task.planar;
  const observed = view.planar;
  if (observed?.stage !== plan.stage || observed?.difficulty !== plan.difficulty ||
      (plan.attemptId !== undefined && plan.attemptId !== observed.attemptId) ||
      (observed.teamId !== undefined && observed.teamId !== plan.teamId)) {
    return agent('Verify the authorized planar stage, difficulty, team, and attempt.');
  }

  const context = { stage: plan.stage, difficulty: plan.difficulty };
  if (view.screen === 'planar_setup') {
    if (observed.attemptId !== undefined || (observed.completedRuns !== undefined && observed.completedRuns !== 0)) {
      return agent('Reconcile the existing planar attempt before attempting a new extraction.');
    }
    if (plan.allowTrailblazePower !== true || observed.teamId !== plan.teamId) {
      return agent('Verify the authorized preset and regular Trailblaze Power before setting up extraction.');
    }
    if (observed.autoRefill === true && observed.autoRefillControl === true) {
      return action('disable_quick_refill', context, 'Turn off the verified Quick Trailblaze Power Refill toggle.');
    }
    if (observed.autoRefill !== false) {
      return agent('Confirm that Quick Trailblaze Power Refill is off.');
    }
    if (plan.requireDouble === true &&
        (!nonnegativeInteger(observed.doubleRemaining) || observed.doubleRemaining < plan.runs)) {
      return agent('The full requested batch is not covered by verified double rewards.');
    }
    const plannedCost = plan.runs * planarRunCost;
    if (!nonnegativeInteger(observed.regularPower) || observed.regularPower < plannedCost) {
      return agent('The verified regular Trailblaze Power does not cover the batch.');
    }
    if (observed.selectedRuns !== plan.runs) {
      return Array.isArray(observed.runChoices) && observed.runChoices.includes(plan.runs)
        ? action('select_planar_runs', { ...context, runs: plan.runs }, 'Select the explicitly authorized batch size.')
        : agent('Verify the requested extraction count in the current menu.');
    }
    if (observed.canBegin === true && observed.cost?.kind === 'trailblaze_power' &&
        observed.cost.amount === plannedCost) {
      return action('begin_planar_extraction', {
        ...context, teamId: plan.teamId, runs: plan.runs, trailblazePower: plannedCost,
      }, 'Enter the verified batch using only the authorized regular Trailblaze Power.');
    }

    return agent('Review the attached cost and the planar entry control.');
  }

  if (!hasId(observed.attemptId) || observed.selectedRuns !== plan.runs ||
      (plan.attemptId === undefined && observed.teamId !== plan.teamId)) {
    return agent('Verify that the attempt belongs to the exact authorized batch.');
  }

  const attempt = { ...context, attemptId: observed.attemptId };
  switch (view.screen) {
    case 'loading':
    case 'combat':
      return combatOrLoad(view, attempt);
    case 'planar_approach': {
      const target = observed.target;
      return hasId(target?.id) && target.ready === true && target.controlVisible === true && target.free === true
        ? action('start_planar_combat', { ...attempt, targetId: target.id }, 'Start the verified planar boss encounter.')
        : agent('Review the movement, technique, or interaction needed to reach the planar boss.');
    }
    case 'planar_results':
      return observed.completedRuns === plan.runs && observed.status === 'cleared'
        ? resolveClaim(view, rewardIds)
        : agent('The verified planar result does not cover the authorized extraction batch.');
    default:
      return agent('Review the current planar screen before continuing.');
  }
}

export function decideUniverse(frame) {
  const task = frame?.task;
  const view = frame?.view;
  const supported = hasId(task?.family) && Object.hasOwn(modes, task.family) ? modes[task.family] : undefined;
  if (!supported || task.mode !== supported.mode || !supported.goals.includes(task.goal)) {
    return agent('Verify the intended universe expansion, mode, and goal.');
  }
  if (!view || view.family !== task.family || view.mode !== task.mode) {
    return agent('The visible universe family and mode must match the authorized task.');
  }
  if (supported.expansion && (task.expansion !== supported.expansion || view.expansion !== supported.expansion)) {
    return agent('Verify Arcadian Chronicles in both the task and the observed Cyclical Extrapolation view.');
  }
  if (view.interruption || view.stalled || view.decisionRequired) {
    return agent('Review the interruption, stalled transition, or choice before issuing another action.');
  }

  const rewardIds = task.rewardIds === undefined ? [] : task.rewardIds;
  if (!validIds(rewardIds)) {
    return agent('Specify the exact authorized reward identifiers.');
  }
  if (task.family === 'planar') {
    const plan = task.planar;
    if (!hasId(plan?.stage) || !hasId(plan.difficulty) || !hasId(plan.teamId) ||
        !positiveInteger(plan.runs) || plan.runs > 6 ||
        (plan.attemptId !== undefined && !hasId(plan.attemptId))) {
      return agent('Specify the planar stage, difficulty, preset, and one batch of up to six runs.');
    }
    return decidePlanar(task, view, rewardIds);
  }
  if ((task.goal === 'finish_run' && !hasId(task.runId) && !hasId(task.targetStage)) ||
      (task.runId !== undefined && !hasId(task.runId)) ||
      (task.targetStage !== undefined && !hasId(task.targetStage)) ||
      (task.targetDomains !== undefined && !positiveInteger(task.targetDomains)) ||
      (task.goal === 'weekly_points' && !positiveInteger(task.targetPoints))) {
    return agent('Specify the existing run or stage and the exact requested completion target.');
  }

  return decideRun(task, view, rewardIds);
}
