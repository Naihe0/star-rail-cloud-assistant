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

test('a local preference chooses between two authorized stages through the tab driver', async t => {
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
  assert.equal((await override(frame)).params.stageId, 'flowers');
});

test('the host must observe the account scope and auth status independently', async t => {
  const profileFile = await makeProfile(t, {});
  const game = await openGameSession({ click() { assert.fail('unexpected input'); } }, { profileFile });
  const start = () => game.start({ flow: 'daily', sessionId: 'demo', cycleId: 'cycle' });
  const frame = { screen: 'daily.assignments', daily: { readyCount: 1, visibleActions: ['daily.collectAssignments'] } };
  assert.equal((await start()({ ...frame, observation: { ...observation(), sessionId: 'elsewhere' } })).mode, 'agent');
  assert.equal((await start()({ ...frame, observation: { auth: 'captcha' } })).mode, 'stop');
});

test('reject mistyped settings and invalid time zones before opening a session', async t => {
  for (const input of [{ captureTraining: 'yes' }, { stageKind: ['relic'] }, { timeZone: 'invalid-zone' }]) {
    await assert.rejects(readProfile(await makeProfile(t, input)));
  }
});
