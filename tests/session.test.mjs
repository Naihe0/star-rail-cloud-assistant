import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openGameSession, readProfile } from '../session.mjs';

async function makeProfile(t, values) {
  const dir = await mkdtemp(path.join(tmpdir(), 'star-rail-profile-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'profile.json');
  await writeFile(file, JSON.stringify(values));
  return file;
}

function observation() {
  return { sessionId: 'demo', cycleId: 'cycle', capturedAt: Date.now(), width: 100, height: 100,
    coordinateSpace: 'tab-click', auth: 'ready', blocker: 'none', screenVerified: true, stateKey: 'guide' };
}

const dailyIntent = { flow: 'daily', sessionId: 'demo', cycleId: 'cycle' };

test('a private benchmark can disable collection for one session without editing the profile', async t => {
  const profileFile = await makeProfile(t, { captureTraining: true });
  const quiet = await openGameSession({}, { profileFile, captureTraining: false });
  assert.equal(quiet.profile.captureTraining, false);
  assert.equal(quiet.record, undefined);
  const regular = await openGameSession({}, { profileFile });
  assert.equal(regular.profile.captureTraining, true);
  assert.equal(typeof regular.record, 'function');
  for (const captureTraining of ['false', null, 0]) {
    await assert.rejects(openGameSession({}, { profileFile, captureTraining }), /captureTraining/);
  }
});

test('old profiles default to hybrid and reject unrecognized strategy modes', async t => {
  assert.equal((await readProfile(await makeProfile(t, {}))).duStrategyMode, 'hybrid');
  for (const duStrategyMode of ['agent', 'default', 'hybrid']) {
    assert.equal((await readProfile(await makeProfile(t, { duStrategyMode }))).duStrategyMode, duStrategyMode);
  }
  await assert.rejects(readProfile(await makeProfile(t, { duStrategyMode: 'auto' })), /duStrategyMode/);
});

test('a session can compare observed Currency Wars swaps without issuing an input', async t => {
  const profileFile = await makeProfile(t, {});
  const game = await openGameSession({ click: assert.fail, pressKey: assert.fail }, { profileFile });
  const advice = await game.adviseChoice({ family: 'currency', version: '4.7',
    season: 'Voyage Into the Canvas', runMode: 'overclock', kind: 'lineup',
    state: { preferredBond: 'AoE ATK', bondCounts: { 'AoE ATK': 2, 'Galactic Voyager': 2 } },
    candidates: [
      { id: 'keep', bondDeltas: { 'AoE ATK': 0, 'Galactic Voyager': 0 } },
      { id: 'gain', bondDeltas: { 'AoE ATK': 2, 'Galactic Voyager': 0 } },
      { id: 'lose', bondDeltas: { 'AoE ATK': 2, 'Galactic Voyager': -1 } },
    ] });
  assert.deepEqual(advice.preferredIds, ['gain']);
});

function readyAssignments() {
  const action = 'daily.collectAssignments';
  return { screen: 'daily.assignments', observation: observation(),
    daily: { readyCount: 1, visibleActions: [action] },
    controls: [{ action, at: [30, 40], enabled: true }] };
}

test('a local preference chooses between two authorized stages through the tab driver', async t => {
  let time = 10_000;
  t.mock.method(Date, 'now', () => time);
  const profileFile = await makeProfile(t, { preferredStageKinds: ['ornament'] });
  const clicks = [];
  const tab = { click: point => clicks.push(point), getAXState() {} };
  const game = await openGameSession(tab, { profileFile });
  assert.equal(game.record, undefined);
  const next = game.start({ flow: 'daily', sessionId: 'demo', cycleId: 'cycle',
    plan: { drainAfterCap: true, stageIds: ['flowers', 'gear'] } });
  const action = 'daily.openStage';
  const frame = {
    screen: 'daily.staminaGuide', observation: observation(),
    daily: { ordinaryPower: 80, visibleActions: [action], stages: [
      { id: 'flowers', kind: 'calyx', cost: 10, maxRuns: 6, doubleRemaining: 1 },
      { id: 'gear', kind: 'ornament', cost: 40, maxRuns: 6, doubleRemaining: 0 },
    ] },
    controls: [
      { action, at: [10, 10], params: { stageId: 'flowers' }, enabled: true },
      { action, at: [50, 60], params: { stageId: 'gear' }, enabled: true },
    ],
  };
  assert.equal((await next(frame)).params.stageId, 'gear');
  assert.deepEqual(clicks, [[50, 60]]);
  const override = game.start({ flow: 'daily', sessionId: 'demo', cycleId: 'cycle',
    plan: { drainAfterCap: true, stageIds: ['flowers', 'gear'], preferredStageKinds: [] } });
  assert.equal((await override(frame)).mode, 'agent');
  assert.deepEqual(clicks, [[50, 60]]);
  time++;
  assert.equal((await override({ ...frame, observation: observation() })).params.stageId, 'flowers');
  assert.deepEqual(clicks, [[50, 60], [10, 10]]);
});

test('the host must observe the account scope and auth status independently', async t => {
  const profileFile = await makeProfile(t, {});
  const game = await openGameSession({ click() { assert.fail('unexpected input'); } }, { profileFile });
  const start = () => game.start({ flow: 'daily', sessionId: 'demo', cycleId: 'cycle' });
  const frame = { screen: 'daily.assignments', daily: { readyCount: 1, visibleActions: ['daily.collectAssignments'] } };
  assert.equal((await start()({ ...frame, observation: { ...observation(), sessionId: 'elsewhere' } })).mode, 'agent');
  assert.equal((await start()({ ...frame, observation: { auth: 'captcha' } })).mode, 'stop');
  assert.equal((await start()(readyAssignments())).mode, 'stop');
});

test('an unacknowledged input invalidates buffered frames even after restarting the workflow', async t => {
  const profileFile = await makeProfile(t, {});
  let time = 10_000;
  t.mock.method(Date, 'now', () => time);
  for (const failure of ['click', 'getAXState']) {
    let clicks = 0;
    const tab = {
      click() {
        clicks++;
        time += 100;
        if (failure === 'click') throw new Error('disconnected');
      },
      getAXState() { throw new Error('disconnected'); },
    };
    const game = await openGameSession(tab, { profileFile });
    const before = readyAssignments();
    await assert.rejects(game.start(dailyIntent)(before), /disconnected/);
    for (const capturedAt of [before.observation.capturedAt, time - 1, time]) {
      const frame = readyAssignments();
      frame.observation.capturedAt = capturedAt;
      assert.equal((await game.start(dailyIntent)(frame)).mode, 'agent');
    }
    assert.equal(clicks, 1);
    before.observation.auth = 'remoteLogin';
    assert.equal((await game.start(dailyIntent)(before)).mode, 'stop');
  }
});

test('a manual shortcut invalidates cached frames across scans, claims and subsequent steps', async t => {
  const profileFile = await makeProfile(t, {});
  const game = await openGameSession({ click: assert.fail }, { profileFile });
  const stale = readyAssignments();
  const opts = { ...dailyIntent, observe: () => stale };
  await assert.rejects(game.scan({ ...opts, afterInputAt: NaN }), /时间戳/);
  const cutoff = stale.observation.capturedAt;
  assert.match((await game.scan({ ...opts, afterInputAt: cutoff })).reason, /截图过期/);
  assert.match((await game.watchBattle({ ...opts, afterInputAt: cutoff - 1 })).reason, /截图过期/);
  assert.match((await game.runDailyClaims(opts)).reason, /截图过期/);
  assert.match((await game.start(dailyIntent)(stale)).reason, /新截图/);
});

test('an authentication stop from the bound observer ends all workflows in that session', async t => {
  const profileFile = await makeProfile(t, {});
  let reads = 0;
  const tab = {
    getAXStateAndScreenshot() {
      reads++;
      return { state: { auth: 'expired' } };
    },
    click() { assert.fail('unexpected click'); },
  };
  const game = await openGameSession(tab, { profileFile });
  const step = game.start(dailyIntent);
  const observe = game.createObserver(state => state);
  assert.equal(typeof observe, 'function');
  const stopped = await game.runDailyClaims({ ...dailyIntent, observe });
  assert.equal(stopped.mode, 'stop');
  assert.deepEqual(stopped.receipts, []);
  const expected = { mode: 'stop', reason: stopped.reason };
  assert.deepEqual(await step(readyAssignments()), expected);
  assert.deepEqual(await game.scan({ ...dailyIntent, observe }), expected);
  assert.deepEqual(await game.runDuRooms({ ...dailyIntent, observe }), expected);
  assert.deepEqual(await game.watchBattle({ ...dailyIntent, observe }), expected);
  assert.deepEqual(await game.runDailyClaims({ ...dailyIntent, observe }), expected);
  assert.equal(reads, 1);
});

test('a standalone observation also latches the login stop before any step', async t => {
  const profileFile = await makeProfile(t, {});
  let reads = 0;
  const game = await openGameSession({
    getAXStateAndScreenshot() {
      reads++;
      return { state: { auth: 'remoteLogin' } };
    },
    click() { assert.fail('unexpected input'); },
  }, { profileFile });
  const observe = game.createObserver(state => state);
  const next = game.start(dailyIntent);
  assert.equal((await observe()).mode, 'stop');
  assert.equal((await next(readyAssignments())).mode, 'stop');
  assert.equal((await observe()).observation.auth, 'remoteLogin');
  assert.equal(reads, 1);
});

test('reject mistyped settings and invalid time zones before opening a session', async t => {
  for (const input of [{ captureTraining: 'yes' }, { stageKind: ['relic'] }, { timeZone: 'invalid-zone' }]) {
    await assert.rejects(readProfile(await makeProfile(t, input)));
  }
});
