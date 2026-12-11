import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCuaDriver } from './cua-driver.mjs';
import { createWorkflow, runWorkflow } from './workflow.mjs';

const capturedAt = 1000;
const now = () => capturedAt;
const intent = {
  flow: 'daily',
  sessionId: 'local-account',
  cycleId: 'server-cycle',
  plan: { drainAfterCap: true },
};
const observation = (sequence, extra) => ({
  sessionId: intent.sessionId, cycleId: intent.cycleId, capturedAt,
  sequence, auth: 'ready', screenVerified: true, stateKey: 'five claimable',
  blocker: 'none', ...extra,
});
const training = (sequence, extra) => ({
  flow: 'daily', screen: 'daily.training', observation: observation(sequence, extra),
  daily: {
    visibleActions: ['daily.claimTier'],
    training: { activity: 500, tiers: Array(5).fill('claimable') },
  },
});

test('one-batch scope verifies exit and prevents spending again through a second entry', () => {
  const scoped = { ...intent, plan: { stageIds: ['west'], drainAfterCap: true, stopAfterBatch: true,
    maxRunsPerBatch: 1, maxPowerPerBatch: 40, teamPresetId: 'team-3' } };
  const decide = createWorkflow(scoped, { now });
  const stage = { ordinaryPower: 280, selectedStageId: 'west', quickRefill: false,
    selectedRuns: 1, powerSource: 'ordinary', quotedCost: 40, selectedPresetId: 'team-3', teamVerified: true,
    stages: [{ id: 'west', kind: 'ornament', cost: 40, maxRuns: 6, doubleRemaining: 2 }] };
  const frame = (sequence, screen, actions, data = stage) => ({ flow: 'daily', screen: 'daily.' + screen,
    observation: observation(sequence, { stateKey: screen + sequence }), daily: { ...data, visibleActions: actions } });
  assert.equal(decide(frame(1, 'staminaSetup', ['daily.startStage'])).action, 'daily.startStage');
  assert.equal(decide(frame(2, 'party', ['daily.enterStage'])).action, 'daily.enterStage');
  const result = frame(3, 'staminaResult', ['daily.leaveResult'], { selectedStageId: 'west', victory: true, resultVerified: true });
  assert.equal(decide(result).action, 'daily.leaveResult');
  assert.equal(decide(frame(4, 'staminaGuide', ['daily.openStage'])).mode, 'done');

  const bounced = createWorkflow(scoped, { now });
  bounced(frame(1, 'party', ['daily.enterStage']));
  assert.equal(bounced(frame(2, 'staminaSetup', ['daily.startStage'])).mode, 'agent');
  const staleExit = createWorkflow(scoped, { now });
  staleExit(result);
  assert.equal(staleExit({ ...result, observation: observation(4) }).mode, 'agent');
});

test('account, cycle, stale captures and game blockers hand off before any action', () => {
  for (const delta of [
    { sessionId: 'another' }, { cycleId: 'after-reset' }, { screenVerified: false },
    { auth: 'unknown' }, { blocker: 'powerRefillOffer' }, { capturedAt: now() - 15_001 },
  ]) {
    const decide = createWorkflow(intent, { now });
    assert.equal(decide(training(1, delta)).mode, 'agent');
    assert.equal(decide(training(2)).mode, 'agent');
  }
  for (const auth of ['expired', 'captcha', 'remoteLogin']) {
    const decide = createWorkflow(intent, { now });
    assert.equal(decide(training(1, { auth })).mode, 'stop');
    assert.equal(decide(training(2)).mode, 'stop');
  }
});

test('one click per unchanged state and old sequence cannot authorize another click', () => {
  const decide = createWorkflow(intent, { now });
  assert.equal(decide(training(1)).action, 'daily.claimTier');
  assert.match(decide(training(2)).reason, /重复点击/);
  const consecutive = createWorkflow(intent, { now });
  consecutive(training(1));
  assert.match(consecutive(training(1, { stateKey: 'changed' })).reason, /曾经使用/);
});

test('screenshot data cannot override the authorized plan', () => {
  const decide = createWorkflow({ ...intent, plan: { drainAfterCap: false } }, { now });
  const frame = training(1);
  frame.daily.training.tiers.fill('claimed');
  frame.daily.plan = { drainAfterCap: true, stageIds: ['different-stage'] };
  frame.daily.supplyStatus = 'claimed';
  frame.daily.ordinaryPower = 300;
  frame.daily.visibleActions = ['daily.openStaminaGuide'];
  assert.equal(decide(frame).mode, 'done');
});

test('a counted wait ends on an unchanged loading screen', () => {
  const decide = createWorkflow({
    ...intent, flow: 'universe',
    plan: { family: 'simulated', mode: 'unknowable_domain', goal: 'finish_run', runId: 'r1' },
  }, { now });
  const frame = sequence => ({
    flow: 'universe', observation: observation(sequence, { stateKey: 'loading' }),
    view: { family: 'simulated', mode: 'unknowable_domain', screen: 'loading',
      run: { id: 'r1', status: 'active' } },
  });
  for (let i = 1; i <= 8; i++) assert.equal(decide(frame(i)).milliseconds, 15_000);
  assert.match(decide(frame(9)).reason, /观察上限/);
});

test('CUA binds the semantic target and arguments to the latest screen', async () => {
  const inputs = [];
  const tab = {
    async click(at) { inputs.push(at); },
    async getAXState() {},
  };
  const frame = training(1, { width: 100, height: 100, coordinateSpace: 'tab-click' });
  frame.controls = [
    { sequence: 0, enabled: true, action: 'daily.claimTier', params: { threshold: 100 }, at: [80, 80] },
    { sequence: 1, enabled: true, action: 'daily.claimTier', params: { threshold: 200 }, at: [50, 75] },
    { sequence: 1, enabled: true, action: 'daily.claimTier', params: { threshold: 100 }, at: [25, 75],
      capture: { width: 50, height: 100, left: 20, top: 10, sourceWidth: 60, sourceHeight: 80 } },
  ];
  const driver = createCuaDriver(tab, async () => frame, { now });
  await driver.observe();
  const decision = createWorkflow(intent, { now })(frame);
  await driver.execute(decision, frame);
  assert.deepEqual(inputs, [[50, 70]]);
  await assert.rejects(driver.execute(decision, frame), /单次操作/);
});

test('no input when an action lacks a unique binding, including duplicate targets', async () => {
  const frame = training(1, { width: 100, height: 100, coordinateSpace: 'tab-click' });
  const control = { sequence: 1, enabled: true, action: 'daily.claimTier', params: { threshold: 100 }, at: [25, 75] };
  frame.controls = [control, { ...control, at: [30, 75] }];
  let inputCount = 0;
  const driver = createCuaDriver({ async click() { inputCount++; } }, async () => frame, { now });
  const result = await runWorkflow(intent, driver, { now });
  assert.equal(result.result.mode, 'agent');
  assert.match(result.result.reason, /唯一/);
  assert.equal(inputCount, 0);
});

test('CUA sends the existing verified JPEG to the optional recorder and can still execute if storage fails', async t => {
  const jpeg = Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9]);
  const frame = { ...training(1, { width: 100, height: 100, coordinateSpace: 'tab-click' }), jpeg };
  frame.controls = [{ sequence: 1, enabled: true, action: 'daily.claimTier',
    params: { threshold: 100 }, at: [25, 75] }];
  const inputs = [];
  const tab = { async click(at) { inputs.push(at); }, async getAXState() {} };
  let reads = 0;
  const samples = [];
  const warning = t.mock.method(console, 'warn', () => {});
  const driver = createCuaDriver(tab, async () => { reads++; return frame; }, {
    now,
    async trainingCapture(sample) {
      samples.push(sample);
      throw new Error('storage unavailable');
    },
  });
  const observed = await driver.observe();
  assert.equal(reads, 1);
  assert.equal(samples.length, 1);
  assert.equal(samples[0].jpeg, jpeg);
  assert.equal(samples[0].reason, 'screen-change');
  assert.equal(warning.mock.callCount(), 1);
  await driver.execute(createWorkflow(intent, { now })(observed), observed);
  assert.deepEqual(inputs, [[25, 75]]);
});

test('the batch limit still observes the result of the last action', async () => {
  let sequence = 0;
  let inputs = 0;
  const result = await runWorkflow(intent, {
    async observe() {
      sequence++;
      return training(sequence, { stateKey: `state ${sequence}`,
        auth: sequence === 41 ? 'remoteLogin' : 'ready' });
    },
    async execute() { inputs++; },
  }, { now });
  assert.equal(inputs, 40);
  assert.equal(result.result.mode, 'stop');
});

test('click failure pauses without retries; a successful click checks the new observation', async () => {
  const current = training(1);
  const resolved = training(2, { stateKey: 'fully claimed' });
  resolved.daily.training.tiers.fill('claimed');
  resolved.daily.supplyStatus = 'claimed';
  resolved.daily.ordinaryPower = 0;
  const frames = [current, resolved];
  const performed = [];
  const result = await runWorkflow(intent, {
    async observe() { return frames.shift(); },
    async execute(decision) { performed.push(decision.action); },
  }, { now });
  assert.deepEqual(performed, ['daily.claimTier']);
  assert.equal(result.result.mode, 'done');

  const interrupted = await runWorkflow(intent, {
    async observe() { return current; },
    async execute() { throw new Error('连接中断'); },
  }, { now });
  assert.equal(interrupted.steps.length, 1);
  assert.match(interrupted.result.reason, /连接中断/);
});
