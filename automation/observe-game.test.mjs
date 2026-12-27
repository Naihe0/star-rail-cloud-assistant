import test from 'node:test';
import assert from 'node:assert/strict';
import codec from 'jpeg-js';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { createFrameReader, watchBattle } from './observe-game.mjs';
import { createTabObserver, takeDecodedViewport, copyViewportForReview, decodeReviewViewport } from './tab-observer.mjs';
import { runDailyClaims } from './daily-claims.mjs';
import { scanScreen, reviewJpeg, reviewRegions } from './screen-scan.mjs';

const scope = { sessionId: 'demo', cycleId: 'today' };
const meta = { ...scope, auth: 'ready', blocker: 'none', coordinateSpace: 'tab-click', width: 100, height: 50 };
const jpeg = (width, height) => codec.encode({ width, height, data: new Uint8Array(width * height * 4).fill(65) }).data;
const blank = jpeg(100, 50);

test('native review reuses a decode only for the exact capture, without sharing mutable pixels', async () => {
  const a = Buffer.from(blank), b = Buffer.from(blank);
  const verified = await decodeReviewViewport(copyViewportForReview(a));
  const expected = verified.data[0];
  verified.data[0] ^= 255;
  assert.equal(takeDecodedViewport(b, b), undefined);
  const original = takeDecodedViewport(a, Buffer.from(blank));
  assert.equal(original.data[0], expected);
  assert.equal(takeDecodedViewport(a, a), undefined);
  const copy = copyViewportForReview(b);
  await decodeReviewViewport(copy);
  assert.equal(takeDecodedViewport(b, Buffer.from([0])), undefined);
  assert.equal(takeDecodedViewport(b, b), undefined);
  await decodeReviewViewport(copy);
  assert.equal(takeDecodedViewport(b, b), undefined);
});

test('native observer validates new bytes, scope and auth even after the review decoded the JPEG', async () => {
  const screenshot = Buffer.from(blank);
  const tab = { getAXStateAndScreenshot: () => ({ screenshot }) };
  const verified = await decodeReviewViewport(copyViewportForReview(screenshot));
  const live = createTabObserver(tab, () => meta);
  const frame = await live();
  assert.equal(takeDecodedViewport(screenshot, screenshot), undefined);
  assert.deepEqual(takeDecodedViewport(frame, frame.jpeg).data, verified.data);
  await decodeReviewViewport(copyViewportForReview(screenshot));
  screenshot[0] = 0;
  await assert.rejects(live());
  const blocked = createTabObserver(tab, () => ({ ...meta, auth: 'expired' }));
  assert.equal((await blocked()).jpeg, undefined);
  const copy = copyViewportForReview(blank);
  await decodeReviewViewport(copy);
  const invalid = createTabObserver({getAXStateAndScreenshot: () => ({screenshot:blank})}, () => ({...meta, width:200}));
  await assert.rejects(invalid(), /画幅/);
});

test('only the original unmodified viewport can reuse its decode once', async () => {
  const screenshot = Buffer.from(blank);
  const observe = createTabObserver({ getAXStateAndScreenshot: () => ({ screenshot }) }, () => meta);
  const frame = await observe();
  assert.deepEqual(Object.keys(frame), ['jpeg', 'observation']);
  assert.equal(takeDecodedViewport({ ...frame }, blank), undefined);
  const first = takeDecodedViewport(frame, blank);
  assert.equal(first.width, 100);
  assert.deepEqual(first.data, (await decodeTrainingJpeg(blank)).data);
  assert.equal(takeDecodedViewport(frame, blank), undefined);
  const changed = await observe();
  screenshot[30] ^= 1;
  assert.equal(takeDecodedViewport(changed, changed.jpeg), undefined);
  assert.equal(takeDecodedViewport(changed, blank), undefined);
  const large = createTabObserver({ getAXStateAndScreenshot: () => ({ screenshot: jpeg(900, 450) }) }, () => meta);
  const compressed = await large({ preferredWidth: 768 });
  assert.equal(takeDecodedViewport(compressed, compressed.jpeg), undefined);
});

test('reader ignores injected pixels and validates replacements, time, auth and duplicates before reuse', async () => {
  const tab = { getAXStateAndScreenshot: () => ({ screenshot: Buffer.from(blank) }) };
  const observe = createTabObserver(tab, () => meta);
  let time = 1000;
  const read = createFrameReader({ ...scope, now: () => 1200, observe: async () => {
    const frame = await observe();
    frame.observation.capturedAt = ++time;
    frame.rgba = { width: 1, height: 1 };
    if (time === 1003) frame.jpeg = jpeg(100, 60);
    if (time === 1004) frame.observation.auth = 'captcha';
    if (time === 1005) frame.observation.capturedAt = 1;
    return frame;
  } });
  assert.equal((await read()).rgba.width, 100);
  assert.equal((await read()).mode, 'repeat');
  assert.equal((await read()).mode, 'agent');
  assert.equal((await read()).mode, 'stop');
  assert.equal((await read()).mode, 'agent');
});

test('request time and click coordinates survive compression and async capture', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const screenshot = jpeg(1600, 800);
  const tab = { getAXStateAndScreenshot(options) {
    assert.equal(options.emit, false);
    now += 200;
    return { state: meta, screenshot };
  } };
  const observe = createTabObserver(tab, state => state);
  for (const preferredWidth of [1200, 1120]) {
    const start = now;
    const frame = await observe({ preferredWidth });
    assert.deepEqual(frame.observation, { ...meta, capturedAt: start });
    const rgba = await decodeTrainingJpeg(frame.jpeg);
    assert.equal(rgba.width, preferredWidth);
    assert.equal(rgba.height, preferredWidth / 2);
  }
  for (const override of [{width: 99, height: 99}, {height: undefined}, {coordinateSpace:'screen'}]) {
    await assert.rejects(createTabObserver(tab, state => ({...state, ...override}))(), /坐标系/);
  }
  const read = createFrameReader({ ...scope, now: Date.now, observe, afterInputAt: now + 50 });
  assert.equal((await read()).mode, 'agent');
});

test('only a fresh whole viewport can advance, and auth is checked even on identical bytes', async () => {
  let capturedAt = 1000, change = {};
  const observe = () => ({ observation: { ...meta, capturedAt: ++capturedAt, ...change }, jpeg: blank });
  const read = createFrameReader({ ...scope, observe, now: () => 1200 });
  assert.equal((await read()).mode, 'fresh');
  assert.equal((await read()).mode, 'repeat');
  for (change of [{capturedAt:1001}, {blocker:'refill'}, {cycleId:'new'}, {sessionId:'other'}, {screenVerified:false}]) {
    assert.equal((await read()).mode, 'agent');
  }
  change = { auth: 'captcha' };
  assert.equal((await read()).mode, 'stop');
  change = { width: 120 };
  assert.equal((await createFrameReader({ ...scope, observe, now: () => 1200 })()).mode, 'agent');
});

test('battle poll and bounded daily checks stop on a login conflict during an animation', async () => {
  for (const run of [scanScreen, watchBattle, options => runDailyClaims({}, options)]) {
    let count = 0;
    const observe = () => (++count === 1
      ? { jpeg: blank, observation: { ...meta, capturedAt: Date.now() } }
      : { observation: { auth: 'remoteLogin' } });
    const r = await run({ ...scope, observe, intervalMs: 100 });
    assert.equal(r.mode, 'stop');
    assert.equal(count, 2);
  }
});

test('an unknown screen is only returned once with independent host verification', async () => {
  for (const screenVerified of [true, undefined]) {
    const widths = [], reviews = [], captures = [];
    const result = await scanScreen({
      ...scope, expect: 'map', maxFrames: 2, intervalMs: 100,
      observe({ preferredWidth }) {
        widths.push(preferredWidth);
        return { observation: { ...meta, screenVerified, capturedAt: Date.now() }, jpeg: blank };
      },
      onReview(jpeg) { reviews.push(jpeg); },
      record(frame) { captures.push(frame); },
    });
    assert.deepEqual(widths, [1200, 1120]);
    assert.equal(result.next, 'review');
    assert.equal(result.matched, false);
    assert.equal(result.stats.repeats, 1);
    assert.equal(result.stats.reviews, screenVerified ? 1 : 0);
    assert.equal(result.stats.reviewBytes, screenVerified ? blank.length : 0);
    assert.equal(captures.length, result.stats.reviews);
    assert.deepEqual(reviews, screenVerified ? [blank] : []);
    assert.ok(!('jpeg' in result));
  }
});

test('scan limits and blocked pages fail before review or sampling', async () => {
  for (const option of [{ expect: [] }, { expect: 'typo' }, { maxFrames: 6 }, { intervalMs: 0 }]) {
    await assert.rejects(scanScreen({ ...scope, ...option }), RangeError);
  }
  const result = await scanScreen({ ...scope, expect: ['training', 'map'],
    observe: () => ({ observation: { ...meta, blocker: 'refill', capturedAt: Date.now() }, jpeg: blank }),
    onReview: assert.fail, record: assert.fail });
  assert.equal(result.mode, 'agent');
  assert.equal(result.stats.observations, 1);
  assert.equal(result.stats.reviews, 0);
  assert.equal(result.view, undefined);
});

test('review sheets stack only unresolved regions and reject unsafe bounds', async () => {
  const rgba = await decodeTrainingJpeg(blank);
  const a = { left: 0, top: 0, width: 50, height: 10 };
  const b = { left: 1, top: 15, width: 30, height: 15 };
  const view = { kind: 'strategy', complete: true, candidates: [{ id: 'a', region: a }, { id: 'b', region: b }],
    reviewRegions: [], advice: { missing: ['card'], candidates: [{ id:'a', missing: [] }, { id:'b', missing: ['card'] }] } };
  assert.deepEqual(reviewRegions(view), [b]);
  const sheet = await decodeTrainingJpeg(await reviewJpeg(rgba, [a, b]));
  assert.deepEqual([sheet.width, sheet.height], [50, 29]);
  for (const regions of [[], [{ ...a, width: 101 }], [{ ...b, left: -1 }], Array(11).fill(a)]) {
    await assert.rejects(reviewJpeg(rgba, regions), RangeError);
  }
});
