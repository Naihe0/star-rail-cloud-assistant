import assert from 'node:assert/strict';
import test from 'node:test';
import { assistUnknown, allowBattlePoll, screenHint } from './screen-assist.mjs';
import { scanScreen } from './screen-scan.mjs';
import { openGameSession } from '../session.mjs';
import { summarizeScans } from '../vision/replay-assist.mjs';

const rgba = { width: 1200, height: 675, data: new Uint8Array(1200 * 675 * 4) };
const guess = (kind, score = .9, margin = .8) => () => ({ top: kind, suggestion: kind, score, margin });
const identity = { sessionId: 'test', cycleId: 'one' };
const profileFile = new URL('../config/profile.example.json', import.meta.url);

test('classifier disabled by default and missing private model leaves a usable rules session', async () => {
  const game = await openGameSession({}, { profileFile });
  assert.equal(game.screenModel.status, 'off');
  const fallback = await openGameSession({}, { profileFile, screenAssist: true,
    screenModelFile: new URL('./missing-test.bin', import.meta.url) });
  assert.deepEqual(fallback.screenModel, { status: 'unavailable', reason: 'missing' });
  const r = await fallback.scan({ ...identity, observe: () => ({ observation: { auth: 'expired' } }) });
  assert.equal(r.mode, 'stop');
  await assert.rejects(openGameSession({}, { profileFile, screenAssist: 1 }), /screenAssist/);
});

test('consensus requires confidence, compatible destination and independent rules', async () => {
  const stats = {};
  const options = { expect: 'training', predictScreen: guess('training') };
  const training = { kind: 'training', activity: 200, tiers: ['claimed','claimed','locked','locked','locked'],
    cards: [{ id: 'login', status: 'claimed', at: [10, 10] }], targets: [{ at: [22, 33] }], cardsComplete: true };
  const scanned = [];
  const view = await assistUnknown(rgba, options, stats, (image, o) => {
    assert.equal(o.scope, 'all');
    scanned.push(image.width);
    return scanned.length === 1 ? { kind: 'unknown' } : training;
  });
  assert.equal(view.activity, 200);
  assert.deepEqual(scanned, [1000, 1080]);
  assert.equal(view.assist.readOnly, true);
  assert.deepEqual(view.cards, [{ id: 'login', status: 'claimed' }]);
  assert.equal(view.targets, undefined);
  assert.deepEqual(stats.assist, { calls: 1, suggestions: 1, confirmed: 1, errors: 0 });
  for (const prediction of [guess('training', .44), guess('training', 1, .24), guess('field'),
    guess('training', NaN), guess('training', .8, Infinity), () => { throw Error('bad frame'); }]) {
    assert.equal(await assistUnknown(rgba, { ...options, predictScreen: prediction }, {}, assert.fail), null);
  }
  assert.equal(await assistUnknown(rgba, options, {}, () => ({ kind: 'field' })), null);
  assert.equal(await assistUnknown(rgba, options, {}, () => ({ kind: 'unknown' })), null);
});

test('never resample receipts, notices or combat decisions, or discard field details', async () => {
  for (const kind of ['activityGuide', 'itemsObtained', 'battle', 'challengeResult', 'supply',
    'strategy', 'dialogue', 'assignments', 'stageSetup', 'weeklyRewards', 'party']) {
    assert.equal(await assistUnknown(rgba, { predictScreen: guess(kind) }, {}, assert.fail), null);
  }
  for (const scope of ['story', 'battle', 'strategy', 'weekly', 'activity', 'duResult']) {
    assert.equal(await assistUnknown(rgba, { scope, predictScreen: assert.fail }, {}, assert.fail), null);
  }
  for (const flag of [{ story: {} }, { family: 'universe' }, { reviewRegions: [{}] }]) {
    assert.equal(await assistUnknown(rgba, { predictScreen: guess('field') }, {},
      () => ({ kind: 'field', ...flag })), null);
  }
});

test('the battle fallback buys a single extra poll only after known auto battle', () => {
  const stats = { autoBattle: 0 };
  assert.equal(allowBattlePoll(rgba, guess('battle'), stats), false);
  stats.autoBattle++;
  assert.equal(allowBattlePoll(rgba, guess('challengeResult'), stats), false);
  assert.equal(allowBattlePoll(rgba, guess('battle'), stats), true);
  assert.equal(allowBattlePoll(rgba, guess('battle'), stats), false);
  assert.equal(stats.assist.extraPolls, 1);
  assert.equal(screenHint(rgba, () => { throw Error(); }, stats), null);
  assert.equal(stats.assist.errors, 1);
});

test('invalid auth, account, expiration and overlays preempt model, review and recording', async () => {
  for (const change of [{ auth: 'expired' }, { auth: 'remoteLogin' }, { auth: 'captcha' },
    { blocker: 'popup' }, { sessionId: 'other' }, { cycleId: 'other' }, { capturedAt: 0 }]) {
    let calls = 0;
    const count = () => { calls++; };
    const r = await scanScreen({ ...identity, maxFrames: 1, predictScreen: count, record: count, onReview: count,
      observe: () => ({ observation: { ...identity, blocker: 'none', auth: 'ready', screenVerified: true,
        coordinateSpace: 'tab-click', width: 1200, height: 675, capturedAt: Date.now(), ...change } }) });
    assert.equal(calls, 0);
    assert.equal(r.mode, change.auth ? 'stop' : 'agent');
  }
});

test('benchmark counts image requests and review routes separately without double counting', () => {
  const row = { mode: 'agent', view: { kind: 'unknown' }, next: 'review', bytes: 50, cropped: false, calls: 1, ms: 2 };
  const result = summarizeScans([row, { ...row, cropped: true, next: 'stage', ms: 4 },
    { ...row, next: 'daily', bytes: 0, ms: 6 }]);
  assert.equal(result.either, 2);
  assert.equal(result.modeAgent, 3);
  assert.equal(result.review, 1);
  assert.equal(result.imageRequests, 2);
  assert.equal(result.fullImages, 1);
  assert.equal(result.meanMs, 4);
});
