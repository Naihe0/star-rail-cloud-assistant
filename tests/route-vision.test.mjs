import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compressViewport } from '../automation/tab-observer.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { inspectUiSignals, blueDiamond, companionStar } from '../automation/ui-signals.mjs';
import { createLandmarkTracker } from '../automation/route-landmark.mjs';
import { trackMapPin, readMinimap, angularError } from '../automation/minimap-heading.mjs';
import { createReviewVerifier } from '../native/review.mjs';
import { createRouteObserver } from '../native/route-view.mjs';
import { blankRouteFrame, routePixels } from '../native/route-hud.mjs';
import { stepEvidence, passageHint } from '../native/lumine/terrain.mjs';

const cyan = [25, 180, 213];
const amber = [240, 175, 12];
const blank = () => ({ width: 1280, height: 720, data: new Uint8Array(1280 * 720 * 4).fill(52) });
function dot(im, x, y, rgb) {
  im.data.set([...rgb, 255], (1280 * y + x) * 4);
}
function diamond(im, x, y, r = 9) {
  for (let i = -r; i <= r; i++)
    for (let j = -r; j <= r; j++) {
      if (Math.abs(i) + Math.abs(j) <= r) dot(im, x + i, y + j, cyan);
    }
}
function pattern(im, x, y, w, h, seed = 1) {
  for (let i = 0; i < w; i++)
    for (let j = 0; j < h; j++) {
      const c = ((i >> 1) * 13 + (j >> 1) * 7 + seed) % 11 < 5 ? 248 : 29;
      dot(im, x + i, y + j, [c, c, c]);
    }
}
function scene() {
  const im = blank();
  for (const rect of [
    [20, 695, 81, 13],
    [52, 185, 113, 20],
    [51, 212, 151, 20],
    [964, 18, 250, 26],
    [720, 396, 22, 23],
    [765, 395, 42, 24],
    [810, 394, 116, 25],
  ])
    pattern(im, ...rect);
  diamond(im, 38, 197);
  diamond(im, 640, 288);
  return im;
}
const reviewId = 'a'.repeat(24);
const metadata = {
  session: 9,
  parent: 2,
  pid: 77,
  epoch: '123456789012345678',
  width: 1920,
  height: 1080,
  jpegWidth: 1280,
  jpegHeight: 720,
  replay: false,
  capturedAt: 100,
  reviewId,
};
const navigation = {
  kind: 'adventure',
  sceneId: 'survey',
  freeRoam: true,
  reversible: true,
  costFree: true,
  turnVerified: true,
  allowMovement: true,
  tone: 'blue',
};
const request = { flow: 'travel', sessionId: 'test', cycleId: 'today', reviewId, navigation };
const encoded = await compressViewport(scene());
const reference = await decodeTrainingJpeg(encoded);

test('only a completely dark mid-segment frame may wait, then two verified scenes must match',async()=>{
  const im=blank();
  im.data.fill(0);
  assert.equal(blankRouteFrame(im),true);
  const dark=await compressViewport(im);
  dot(im,1279,719,[255,255,255]);
  assert.equal(blankRouteFrame(im),false);
  const autonomous = {...request,navigation:{...navigation,controller:'lumine',inputMode:'continuous'}};
  const open = (req=autonomous)=>createReviewVerifier(metadata,reference,req,()=>200);
  assert.equal((await open()(metadata,dark)).blocker,'unverified-field');
  const rules = open(request);
  await rules(metadata,encoded);
  assert.equal((await rules(metadata,dark)).blocker,'unverified-field');
  const v = open();
  assert.equal((await v(metadata,encoded)).auth,'ready');
  for (const screen of [dark,dark,encoded]) {
    const state=await v(metadata,screen);
    assert.deepEqual([state.readOnly,state.blocker,state.navigation],[true,'dimmed',undefined]);
  }
  assert.equal((await v(metadata,encoded)).auth,'ready');
  await v(metadata,dark);
  assert.equal((await v(metadata,await compressViewport(blank()))).blocker,'unverified-field');
  await assert.rejects(v(metadata,encoded),/stale-or-different/);
  const changed = open();
  await changed(metadata,encoded);
  await assert.rejects(changed({...metadata,pid:88},dark),/stale-or-different/);
});

test('only a verified segment can merge a weak, nested task tracker',()=>{
  const im=scene();
  const strong={kind:'mission_tracker',score:.91,box:[.015,.25,.26,.36]};
  const nested={...strong,score:.54,box:[.016,.251,.185,.355]};
  const read=(second,segmentHeader=true)=>inspectUiSignals(im,[strong,second],{checkedBlue:true,segmentHeader});
  assert.equal(read(nested,false).trackerTone,undefined);
  assert.equal(read(nested).trackerTone,'blue');
  assert.equal(read({...nested,score:.87}).trackerTone,undefined);
  assert.equal(read({...nested,box:[.016,.292,.185,.39]}).trackerTone,undefined);
});

test('an isolated rail or a nearby objective does not qualify as a passage',()=>{
  const im=blank();
  const v={x:.36,y:.18,verified:true,prompt:false};
  function line(y) {
    for(let i=500;i<=780;i++)for(let j=y;j<y+3;j++)dot(im,i,j,[175,175,175]);
  }
  line(300);
  assert.equal(stepEvidence(im),undefined);
  for(let y=180;y<300;y+=15)line(y);
  const hint=passageHint(im,v);
  assert.ok(hint?.[0]<50 && hint[1]>50);
  for(const patch of [{prompt:true},{ambiguous:true},{meters:4},{y:.5},{verified:false}]){
    assert.equal(passageHint(im,{...v,...patch}),undefined);
  }
});

test('blue task verification excludes gold lights outside the diamond only on a reviewed frame', () => {
  const im = scene();
  for (let i = -10; i <= 10; i++)
    for (let j = -10; j <= 10; j++) {
      if (Math.abs(i) + Math.abs(j) > 7) dot(im, 38 + i, 197 + j, amber);
    }
  const rows = [{ kind: 'mission_tracker', score: 0.89, box: [0.015, 0.25, 0.225, 0.34] }];
  const tone = (checkedBlue) => inspectUiSignals(im, rows, { checkedBlue }).trackerTone;
  assert.equal(tone(false), 'gold');
  assert.equal(tone(true), 'blue');
  dot(im, 38, 197, amber);
  assert.equal(blueDiamond(im), false);
  assert.equal(tone(true), 'gold');
});

test('route preview is bound to the same live account, task, window and period', async () => {
  const verify = () => createReviewVerifier(metadata, reference, request, () => 200);
  for (const patch of [
    { kind: 'main' },
    { kind: 'other' },
    { freeRoam: false },
    { allowMovement: false },
    { costFree: false },
    { tone: 'gold' },
    { selectedMarker: [-1, 0.2] },
    { selectedMarker: [0.4] },
    { waypoints: [[0, 0]], pinCentre: [95, 103] },
  ]) {
    assert.throws(() =>
      createReviewVerifier(
        metadata,
        reference,
        { ...request, navigation: { ...navigation, ...patch } },
        () => 200
      )
    );
  }
  assert.throws(() => createReviewVerifier({ ...metadata, replay: true }, reference, request, () => 200));
  const good = verify();
  const first = await good(metadata, encoded);
  assert.equal(first.screenVerified, true);
  assert.equal(routePixels(first.navigation, encoded)?.width, 1280);
  assert.equal(routePixels(first.navigation, Buffer.from([1])), undefined);
  for (const rect of [
    [20, 695, 81, 13],
    [52, 185, 113, 20],
    [51, 212, 151, 20],
  ]) {
    const v = verify();
    await v(metadata, encoded);
    const im = scene();
    pattern(im, ...rect, 6);
    assert.equal((await v(metadata, await compressViewport(im))).screenVerified, false);
    await assert.rejects(v(metadata, encoded), /stale-or-different/);
  }
  await assert.rejects(verify()({ ...metadata, pid: 55 }, encoded), /stale-or-different/);
  await assert.rejects(
    createReviewVerifier(metadata, reference, request, () => 180101)(metadata, encoded),
    /stale-or-different/
  );
});
test('a changed conversation name disables the departure exception until a new review', async () => {
  const verify = createReviewVerifier(
    metadata,
    reference,
    { ...request, navigation: { ...navigation, leaveInitialPrompt: true } },
    () => 200
  );
  assert.equal((await verify(metadata, encoded)).navigation.initialPrompt, true);
  const im = scene();
  pattern(im, 810, 394, 116, 25, 6);
  assert.equal((await verify(metadata, await compressViewport(im))).navigation.initialPrompt, false);
  assert.equal((await verify(metadata, encoded)).navigation.initialPrompt, false);
});

test('map headings ignore an interior landmark and cannot follow an identical distant pin', () => {
  const im = blank();
  for (let y = -50; y <= 50; y++)
    for (let x = -50; x <= 50; x++) {
      const r = Math.hypot(x, y);
      if (r < 8) dot(im, 93 + x, 101 + y, cyan);
      else if (r < 49 && Math.abs(Math.atan2(y, x)) < Math.PI / 6) dot(im, 93 + x, 101 + y, [46, 81, 85]);
    }
  diamond(im, 63, 104);
  const locate = trackMapPin(im, [63, 104]);
  const pin = locate(im);
  assert.deepEqual([pin.x, pin.y], [-30, 3]);
  assert.ok(Math.abs(angularError(readMinimap(im, pin).heading, 0)) <= 6);
  assert.equal(trackMapPin(im, [32, 80]), undefined);
  const pair = blank();
  diamond(pair, 66, 104);
  diamond(pair, 127, 104);
  assert.equal(locate(pair), undefined);
  assert.equal(locate(pair, pin).x, -27);
  assert.equal(locate(pair, { x: -10, y: -31 }), undefined);
});

test('a landmark is local to the session and rejects two copies in the same field', () => {
  const find = createLandmarkTracker(scene(), { x: 0.5, y: 0.4 });
  assert.ok(find(scene()).correlation > 0.98);
  const two = scene();
  diamond(two, 690, 300);
  assert.equal(find(two), undefined);
  assert.equal(find(blank()), undefined);
  assert.equal(createLandmarkTracker(scene(), { x: 0.97, y: 0.5 }), undefined);
  assert.equal(createLandmarkTracker(blank(), { x: 0.5, y: 0.4 }), undefined);
});

async function observer(config = {}) {
  const verify = createReviewVerifier(
    metadata,
    reference,
    { ...request, navigation: { ...navigation, ...config } },
    () => 200
  );
  let now = 1000;
  const observe = createRouteObserver(() => now);
  return async (objects, age = 100) => {
    now += 600;
    const state = { ...metadata, evidence: await verify(metadata, encoded), capturedAt: now - age };
    const ui = {
      status: 'ready',
      readOnly: true,
      objects,
      covered: false,
      trackerTone: 'blue',
      markerCount: objects.length,
    };
    const result = await observe(state, encoded, {}, async () => ui);
    return result.view;
  };
}
function marker(x, score = 0.91, meters = 46) {
  return { kind: 'objective_marker', score, meters, box: [x - 0.01, 0.39, x + 0.01, 0.41] };
}
test('track only the chosen goal, and never update a tracking window from a stale image', async () => {
  const selected = await observer({ selectedMarker: [0.5, 0.4] });
  const first = await selected([marker(0.24, 0.98), marker(0.5, 0.8)]);
  assert.equal(first.x, 0.5);
  assert.equal(first.source, 'selected');
  await selected([marker(0.61)], 510);
  assert.equal((await selected([marker(0.7)])).ambiguous, true);
  assert.equal((await selected([marker(0.4), marker(0.55)])).ambiguous, true);
  const free = await observer();
  assert.equal((await free([marker(0.2), marker(0.5)])).ambiguous, true);
  assert.equal((await free([marker(0.5)])).source, 'detector');
  assert.equal((await free([])).source, 'template');
});
test('weak reviewed boxes require a matching template AND readable distance', async () => {
  const select = await observer({ selectedMarker: [0.5, 0.4] });
  assert.equal((await select([marker(0.5, 0.27, null)])).ambiguous, true);
  assert.equal((await select([marker(0.53, 0.27)])).ambiguous, true);
  assert.equal((await select([marker(0.5, 0.27)])).corroborated, true);
  const ordinary = await observer();
  assert.equal((await ordinary([marker(0.5, 0.27)])).x, undefined);
});

test('a projected icon outside the minimap is never accepted for metric navigation', () => {
  const im = blank();
  diamond(im, 44, 125);
  assert.equal(trackMapPin(im, [44, 125]), undefined);
  const locate = trackMapPin(im, [44, 125], { bearingOnly: true });
  assert.equal(locate(im).bearingOnly, true);
  assert.equal(trackMapPin(im, [19, 110], { bearingOnly: true }), undefined);
});
test('the chosen template can bridge an absent detector with no competing boxes', async () => {
  const selected = await observer({ selectedMarker: [0.5, 0.4] });
  const bridge = await selected([]);
  assert.equal(bridge.templateOnly, true);
  assert.equal(bridge.allowStride, false);
  assert.equal((await selected([marker(0.82)])).ambiguous, true);
  await selected([marker(0.5)]);
  const approved = await selected([marker(0.5, 0.3, null)]);
  assert.equal(approved.templateOnly, true);
});

test('pin refinement follows a fractional shift without promoting a remote icon', () => {
  const a = blank(),
    b = blank();
  diamond(a, 44, 125);
  for (let y = 111; y <= 139; y++)
    for (let x = 30; x <= 58; x++) {
      const i = 4 * (y * 1280 + x);
      for (let c = 0; c < 3; c++) {
        b.data[i + c] = Math.round(
          (a.data[i + c] + a.data[i + c + 4] + a.data[i + c + 5120] + a.data[i + c + 5124]) / 4
        );
      }
    }
  const track = trackMapPin(a, [44, 125], { bearingOnly: true });
  const pin = track(b, { x: -49, y: 24 });
  assert.ok(pin && pin.bearingOnly && pin.score >= 0.82);
  assert.ok(Math.abs(pin.x + 49) <= 1 && Math.abs(pin.y - 24) <= 1);
  assert.equal(track(b, { x: 24, y: 20 }), undefined);
});

test('a brief reviewed camera or bridge segment tolerates a missing tracker box only with its original header', async () => {
  const { routeView } = await import('../native/route-view.mjs');
  const v = createReviewVerifier(
    metadata,
    reference,
    { ...request, navigation: { ...navigation, corridorSteps: 6 } },
    () => 200
  );
  const e = await v(metadata, encoded);
  const observe = (patch = {}, uiPatch = {}, im = reference) =>
    routeView(
      { ...metadata, evidence: { ...e, navigation: { ...e.navigation, ...patch } } },
      encoded,
      im,
      {
        status: 'ready',
        readOnly: true,
        objects: [],
        covered: false,
        markerCount: 0,
        hasKey: false,
        ...uiPatch,
      },
      { corridor: true }
    );
  assert.equal(observe().corridorSteps, 6);
  for (const patch of [{ identityScore: 0.8 }, { titleScore: 0.81 }, { taskScore: 0.7 }]) {
    assert.equal(observe(patch).reason, 'unverified-corridor');
  }
  for (const ui of [
    { trackerTone: 'unknown' },
    { trackerTone: 'gold' },
    { objects: [{ kind: 'mission_tracker' }] },
  ]) {
    assert.equal(observe({}, ui).mode, 'agent');
  }
  const im = scene();
  dot(im, 38, 197, amber);
  assert.equal(observe({}, {}, im).mode, 'agent');
});

test('two nearby marker bearings require distinct readable distances and keep the selected target', async () => {
  const { routeView } = await import('../native/route-view.mjs');
  const v = createReviewVerifier(
    metadata,
    reference,
    { ...request, navigation: { ...navigation, selectedMarker: [0.62, 0.3] } },
    () => 200
  );
  const evidence = await v(metadata, encoded);
  const mark = (x, meters, score) => ({
    kind: 'objective_marker',
    score,
    meters,
    box: [x - 0.01, 0.29, x + 0.01, 0.31],
  });
  const pick = (opt, meters = 18) =>
    routeView(
      { ...metadata, evidence },
      encoded,
      reference,
      {
        status: 'ready',
        readOnly: true,
        covered: false,
        markerCount: 2,
        trackerTone: 'blue',
        hasKey: false,
        objects: [opt, mark(0.62, 17, 0.83)],
      },
      { lock: { x: 0.62, y: 0.3, dx: 0.14, dy: 0.11, meters } }
    );
  assert.equal(pick(mark(0.69, 106, 0.96)).meters, 17);
  assert.equal(pick(mark(0.69, 106, 0.96), 106).meters, 106);
  for (const other of [mark(0.69, 19, 0.95), mark(0.69, undefined, 0.9), mark(0.65, 106, 0.83)]) {
    assert.equal(pick(other).ambiguous, true);
  }
});

test('a missing tracker may recover a selected distant marker but never a weak or unreadable one', async () => {
  const { routeView } = await import('../native/route-view.mjs');
  const marker = { kind: 'objective_marker', score: 0.87, box: [0.492, 0.386, 0.508, 0.414] };
  const verify = createReviewVerifier(
    metadata,
    reference,
    { ...request, navigation: { ...navigation, selectedMarker: [0.5, 0.4] } },
    () => 200
  );
  const evidence = await verify(metadata, encoded);
  const options = { checkedBlue: true, matchedTaskHeader: true };
  assert.equal(inspectUiSignals(reference, [marker]).markerCount, 0);
  const ui = inspectUiSignals(reference, [marker], options);
  assert.equal(ui.matchedTaskHeader, true);
  assert.equal(ui.trackerTone, undefined);
  assert.equal(ui.markerCount, 1);
  const conflict = inspectUiSignals(
    reference,
    [marker, { kind: 'mission_tracker', score: 0.72, box: [0.31, 0.22, 0.39, 0.31] }],
    options
  );
  assert.equal(conflict.matchedTaskHeader, undefined);
  const run = (patch = {}, task = evidence) =>
    routeView(
      { ...metadata, evidence: task },
      encoded,
      reference,
      { ...ui, status: 'ready', objects: [{ ...marker, ...patch }] },
      { lock: { x: 0.5, y: 0.4, dx: 0.05, dy: 0.05 } }
    );
  assert.equal(run().ambiguous, true);
  assert.equal(run({ score: 0.55, meters: 20 }).ambiguous, true);
  assert.equal(run({ meters: 20 }).source, 'selected');
  assert.equal(
    run({ meters: 20 }, { ...evidence, navigation: { ...evidence.navigation, taskScore: 0.67 } }).ambiguous,
    true
  );
});

test('only the last verified live frame can seed a new review with its original age and geometry', async () => {
  const { travelPreview, runReviewed } = await import('../native/review.mjs');
  const id = 'b'.repeat(24);
  const meta = travelPreview(
    { ...metadata, evidence: { secret: true }, ticket: 'never copied' },
    encoded,
    request,
    id
  );
  assert.equal(meta.capturedAt, metadata.capturedAt);
  assert.equal(meta.ticket, undefined);
  assert.equal(meta.evidence, undefined);
  assert.equal(meta.reviewId, id);
  assert.equal(meta.sha256.length, 64);
  assert.equal(travelPreview(undefined, encoded), undefined);
  assert.equal(travelPreview({ ...metadata, replay: true }, encoded, request), undefined);
  assert.equal(travelPreview({ ...metadata, jpegWidth: 1200 }, encoded, request), undefined);
  assert.throws(() => createReviewVerifier(meta, reference, request));
  const authorize = createReviewVerifier(meta, reference, { ...request, reviewId: id }, () => 180101);
  await assert.rejects(authorize(metadata, encoded), /stale-or-different/);
  for (const patch of [{ flow: 'stage', fromTravel: id }, { fromTravel: '../bad' }, { fromTravel: 7 }]) {
    await assert.rejects(runReviewed({ ...request, ...patch }), /invalid-travel-preview/);
  }
  await assert.rejects(
    runReviewed({ ...request, fromTravel: id }, { replay: true }),
    /invalid-travel-preview/
  );
});

test('a bright background behind F may change only while the same glyph, icon and name remain', async () => {
  const verify = createReviewVerifier(
    metadata,
    reference,
    { ...request, navigation: { ...navigation, leaveInitialPrompt: true } },
    () => 200
  );
  await verify(metadata, encoded);
  const mask = scene();
  pattern(mask, 720, 396, 5, 23, 6);
  const response = await verify(metadata, await compressViewport(mask));
  assert.equal(response.navigation.initialPrompt, true);
  pattern(mask, 727, 402, 14, 17, 7);
  assert.equal((await verify(metadata, await compressViewport(mask))).navigation.initialPrompt, false);
});

test('a selected pin can support an approved lateral departure only from a known, distant bystander', async () => {
  const { routeView } = await import('../native/route-view.mjs');
  const verify = createReviewVerifier(metadata, reference, request, () => 200);
  const proof = await verify(metadata, encoded);
  const pin = { x: -25, y: 12, score: 0.93, bearingOnly: true };
  const run = (change = {}, guide = {}) =>
    routeView(
      {
        ...metadata,
        evidence: {
          ...proof,
          navigation: {
            ...proof.navigation,
            pin,
            initialPrompt: true,
            passNearPrompt: true,
            ignoreDistantPrompts: true,
            ...change,
          },
        },
      },
      encoded,
      reference,
      { status: 'ready', readOnly: true, objects: [], covered: false, trackerTone: 'blue', hasKey: true },
      { via: 'clearance', clearing: true, ...guide }
    );
  assert.equal(run().distantCheck, true);
  assert.equal(run().allowStride, false);
  for (const change of [
    { initialPrompt: false },
    { pin: { ...pin, score: 0.86 } },
    { pin: { ...pin, x: 3 } },
    { pin: { ...pin, bearingOnly: false } },
    { taskScore: 0.7 },
    { passNearPrompt: false },
    { ignoreDistantPrompts: false },
  ]) {
    const result = run(change);
    assert.equal(result.prompt, true);
    assert.ok(!result.distantCheck);
  }
  assert.equal(run({}, { clearing: false }).distantCheck, undefined);
});

test('a weak yet correctly positioned tracker cannot erase an independently checked marker', async () => {
  const { routeView } = await import('../native/route-view.mjs');
  const verifier = createReviewVerifier(metadata, reference, request, () => 200);
  const evidence = await verifier(metadata, encoded);
  const mark = { kind: 'objective_marker', score: 0.9, box: [0.492, 0.386, 0.508, 0.414], meters: 20 };
  const weak = { kind: 'mission_tracker', score: 0.39, box: [0.015, 0.25, 0.225, 0.34] };
  const flags = { checkedBlue: true, matchedTaskHeader: true };
  const ui = inspectUiSignals(reference, [mark, weak], flags);
  assert.equal(ui.matchedTaskHeader, true);
  assert.equal(ui.markerCount, 1);
  assert.equal(inspectUiSignals(reference, [mark, weak]).markerCount, 0);
  const prior = { x: 0.512, y: 0.409, meters: 21 };
  const run = (patch = {}, before = prior, options = {}) =>
    routeView(
      { ...metadata, evidence },
      encoded,
      reference,
      { ...ui, status: 'ready', objects: [{ ...mark, ...patch }], ...options },
      { prior: before }
    );
  assert.equal(run().source, 'continued');
  assert.equal(run().allowStride, false);
  for (const patch of [
    { score: 0.6 },
    { meters: undefined },
    { meters: 24 },
    { meters: 17 },
    { box: [0.38, 0.386, 0.4, 0.414] },
  ])
    assert.equal(run(patch).source, undefined);
  for (const change of [{ hasKey: true }, { trackerTone: 'gold' }, { markerCount: 2 }])
    assert.equal(run({}, prior, change).source, undefined);
  assert.equal(run({}, null).source, undefined);
});

test('an input without a fresh receipt never exports the previous position', async () => {
  const { canReviewTravelFrame } = await import('../native/review.mjs');
  const result = { mode: 'agent', reason: 'route-limit' };
  const events = [{ event: 'input', ended: 9 }, { event: 'input', ended: 20 }, { event: 'feedback' }];
  assert.equal(canReviewTravelFrame(result, events, 21), true);
  assert.equal(canReviewTravelFrame(result, [], 10), true);
  for (const t of [undefined, 9, 19, 20]) assert.equal(canReviewTravelFrame(result, events, t), false);
  for (const reason of [
    'input-uncertain',
    'observation-error',
    'stale-frame',
    'frozen-feedback',
    'cancelled',
  ])
    assert.equal(canReviewTravelFrame({ ...result, reason }, events, 21), false);
  assert.equal(canReviewTravelFrame({ mode: 'stop' }, events, 21), false);
});

test('a shorter task caption is different even when most background pixels stay put', async () => {
  const { matchingTaskText } = await import('../native/route-hud.mjs');
  const left = blank(),
    right = blank();
  pattern(left, 51, 212, 65, 20);
  pattern(right, 51, 212, 65, 20);
  assert.equal(matchingTaskText(left, right), true);
  pattern(right, 125, 212, 30, 20);
  assert.equal(matchingTaskText(left, right), false);
  assert.equal(matchingTaskText(right, left), false);
  assert.equal(matchingTaskText(blank(), blank()), false);
});

test('post-walk camera easing needs a stable map, unchanged account and matching F name', async () => {
  const { settleRouteEnd } = await import('../native/route-settle.mjs');
  const final = async (map = 1, name = 1, task = 1) => {
    const im = scene();
    pattern(im, 31, 38, 120, 120, map);
    pattern(im, 810, 394, 116, 25, name);
    pattern(im, 51, 212, 151, 20, task);
    pattern(im, 120, 291, 185, 103);
    pattern(im, 828, 277, 109, 81);
    return compressViewport(im);
  };
  const [a, b, c, wrong, task] = await Promise.all([
    final(),
    final(5),
    final(8),
    final(5, 7),
    final(5, 1, 7),
  ]);
  async function simulate(frames, options = {}, target = {}) {
    let t = 1200,
      n = 0;
    const initial = {
      ...request,
      ...navigation,
      verified: true,
      covered: false,
      prompt: true,
      jpeg: a,
      capturedAt: 1100,
      ...target,
      width: 1920,
      height: 1080,
    };
    const result = {
      mode: 'done',
      reason: 'interaction-visible',
      stats: { elapsedMs: 2570, observations: 11, inputs: 8 },
    };
    const r = await settleRouteEnd({
      initial,
      result,
      deadline: 5100,
      now: () => t,
      wait: (ms) => {
        t += ms;
      },
      input: { action: { kind: 'walk' }, ended: 1000 },
      read: async (phase, guide) => {
        assert.equal(phase, 'settle');
        assert.deepEqual(guide, {});
        assert.ok(t >= 1750);
        const f = frames[n++];
        t += 125;
        return { ...initial, capturedAt: t - 125, ...(Buffer.isBuffer(f) ? { jpeg: f } : f) };
      },
      ...options,
    });
    return { r, n };
  }
  const { r, n } = await simulate([b, b]);
  assert.equal(n, 2);
  assert.equal(r.mode, 'done');
  assert.equal(r.stats.settleReads, 2);
  assert.equal(r.stats.observations, 13);
  assert.equal(r.stats.inputs, 8);
  assert.equal(r.stats.elapsedMs, 2570 + r.stats.settleMs);
  assert.equal((await simulate([a])).n, 1);
  const moving = [b, c, a, b, c];
  assert.equal((await simulate(moving)).r.reason, 'unsettled-field');
  const target = {source:'detector',x:.52,y:.39,score:.85};
  const fixed = await simulate(moving,{},target);
  assert.equal(fixed.n,2);
  assert.equal(fixed.r.mode,'done');
  assert.equal(fixed.r.stats.inputs,8);
  for (const bad of [{source:'continued'},{score:.62},{ambiguous:true},{bearingOnly:true},{x:.76}])
    assert.equal((await simulate(moving,{},{...target,...bad})).r.reason,'unsettled-field');
  assert.equal((await simulate([b,wrong],{},target)).r.reason,'field-changed');
  for (const v of [
    wrong,
    task,
    { sessionId: 'different' },
    { prompt: false },
    { covered: true },
    { mode: 'waiting' },
  ]) {
    const { r } = await simulate([v]);
    assert.equal(r.mode, 'agent');
    assert.equal(r.reason, 'field-changed');
  }
  assert.equal((await simulate([{ capturedAt: 1100 }])).r.reason, 'stale-frame');
  assert.equal((await simulate([{ mode: 'stop', reason: 'captcha' }])).r.mode, 'stop');
  assert.equal((await simulate([], { signal: AbortSignal.abort() })).r.reason, 'cancelled');
  assert.equal((await simulate([], { deadline: 1720 })).n, 0);
  const missing = {
    result:{mode:'agent',reason:'stalled',stats:{controller:'lumine',elapsedMs:3000,observations:14,inputs:5}},
    input:{action:{kind:'drive'},from:1100,ended:1190},
  };
  const once = await simulate([b],missing);
  assert.deepEqual([once.n,once.r.reason,once.r.stats.terminalReadOnly,once.r.stats.inputs],[1,'stalled',true,5]);
  assert.equal((await simulate([{capturedAt:1189}],missing)).r.reason,'stale-frame');
  assert.equal((await simulate([{mode:'stop',reason:'captcha'}],missing)).r.mode,'stop');
  assert.equal((await simulate([], {...missing,deadline:1400})).n,0);
  assert.equal((await simulate([], {...missing,signal:AbortSignal.abort()})).n,0);
  for (const result of [
    { mode: 'agent', reason: 'observation-error' },
    { mode: 'stop', reason: 'remoteLogin' },
    { mode: 'agent', reason: 'input-uncertain' },
  ]) {
    assert.deepEqual(await simulate([], { result }), { r: result, n: 0 });
  }
});

test('a saved endpoint cannot transfer to another task, alias or reset cycle on a cold start', async () => {
  const { travelPreview } = await import('../native/review.mjs');
  const id = 'c'.repeat(24);
  const saved = travelPreview(metadata, encoded, request, id);
  const next = {
    ...request,
    reviewId: id,
    fromTravel: request.reviewId,
    navigation: { ...navigation, limit: 20 },
  };
  const verify = createReviewVerifier(saved, reference, next, () => 180);
  assert.equal((await verify(metadata, encoded)).screenVerified, true);
  for (const patch of [
    { sessionId: 'other' },
    { cycleId: 'tomorrow' },
    { navigation: { ...navigation, sceneId: 'unrelated' } },
    { navigation: { ...navigation, kind: 'activity' } },
  ]) {
    assert.throws(
      () => createReviewVerifier(saved, reference, { ...next, ...patch }),
      /different-travel-scope/
    );
  }
  assert.throws(
    () => createReviewVerifier({ ...saved, travelScope: undefined }, reference, next),
    /different-travel-scope/
  );
});
test('only a checked companion HUD accepts a purple objective and rejects an old blue preview', async () => {
  const blue = scene();
  const field = scene();
  const lilac = [173, 103, 242];
  for (const [cx,cy] of [[38,197],[640,288]])
    for (let x=-9; x<=9; x++) for (let y=-9; y<=9; y++)
      if (Math.abs(x)+Math.abs(y)<=9) dot(field,cx+x,cy+y,lilac);
  for (let y=190; y<201; y++) for (let x=29; x<34; x++)
    if (Math.abs(x-38)+Math.abs(y-197)>9) dot(field,x,y,[240,195,74]);
  const rows = [
    {kind:'mission_tracker',score:0.93,box:[0.015,0.23,0.19,0.34]},
    {kind:'objective_marker',score:0.88,box:[0.49,0.386,0.51,0.414]},
  ];
  assert.equal(companionStar(field),true);
  assert.equal(companionStar(blue),false);
  const unbound = inspectUiSignals(field,rows);
  assert.equal(unbound.markerCount,0);
  assert.equal(unbound.trackerTone,'gold');
  const signals = inspectUiSignals(field,rows,{checkedCompanion:true});
  assert.equal(signals.trackerTone,'purple');
  assert.equal(signals.markerCount,1);
  const request = {flow:'travel',reviewId,sessionId:'account',cycleId:'today',
    navigation:{...navigation,kind:'companion',tone:'purple'}};
  assert.throws(() => createReviewVerifier(metadata,blue,request,()=>100), /verified-companion/);
  assert.throws(() => createReviewVerifier(metadata,field,{...request,navigation:{...request.navigation,kind:'adventure'}}), /verified-companion/);
  assert.equal(typeof createReviewVerifier(metadata,field,request,()=>100),'function');
});
