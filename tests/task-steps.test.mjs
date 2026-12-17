import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compressViewport } from '../automation/tab-observer.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { createChildAdapter } from '../native/client.mjs';
import { createTaskSteps } from '../native/task-steps.mjs';

const identity = { parent: 2, session: 11, pid: 91, epoch: '123456789012345678', replay: false };
const ready = {
  auth: 'ready',
  screenVerified: true,
  blocker: 'none',
  sessionId: 'profile',
  cycleId: 'cycle',
};
const control = [884, 602, 64, 24],
  anchors = [
    [33, 22, 72, 28],
    [515, 107, 100, 22],
  ];
const step = (image) => ({ purpose: 'navigate', image, costFree: true, control, anchors });
async function generate(seed, exposure = 1) {
  const image = { width: 1280, height: 720, data: new Uint8Array(1280 * 720 * 4).fill(40) };
  for (const [left, top, w, h] of [control, ...anchors]) {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = 4 * ((top + j) * 1280 + left + i);
        const c = (((i >> 2) * 17 + (j >> 2) * 5 + (top === 602 ? seed : 0)) % 13 < 6 ? 248 : 28) * exposure;
        image.data.set([c, c, c, 255], k);
      }
  }
  const jpeg = await compressViewport(image);
  return { image: await decodeTrainingJpeg(jpeg), jpeg: jpeg.toString('base64') };
}
const [a, b, dim] = await Promise.all([generate(0), generate(7), generate(0, 0.4)]);
async function replay(
  frames,
  {
    steps = [step(a.image)],
    search,
    expect,
    check = () => ready,
    delay = 1,
    replay = false,
    wait = (ms) => ms,
    fail = false,
    signal,
  } = {}
) {
  let time = 100;
  const actions = [];
  const now = () => time;
  const seq = createTaskSteps({
    ...ready,
    steps,
    search,
    expect,
    verify: check,
    now,
    wait: async (ms) => {
      time += wait(ms);
    },
  });
  const binding = { ...identity, replay };
  let reads = 0;
  const tab = createChildAdapter(
    binding,
    async (line) => {
      if (line === 'frame 1280') {
        const pic = frames[Math.min(reads++, frames.length - 1)];
        time += delay;
        return {
          ...binding,
          width: 1920,
          height: 1080,
          jpegWidth: 1280,
          jpegHeight: 720,
          ticket: reads.toString(16).padStart(32, '0'),
          jpeg: pic.jpeg,
        };
      }
      actions.push(line);
      if (fail) throw Error('test failure');
      return binding;
    },
    { now, verify: seq.verify }
  );
  const result = await seq.run(tab, { signal });
  await assert.rejects(seq.run(tab), /consumed/);
  return { actions, ...result };
}

test('reviewed quest steps need two fresh matches per page, never click an unchanged page twice', async () => {
  const r = await replay([a, a, a, a, b, b], { steps: [step(a.image), step(b.image)] });
  assert.equal(r.mode, 'agent');
  assert.equal(r.reason, 'review-result');
  assert.equal(r.stats.observations, 6);
  assert.deepEqual(
    r.actions,
    [2, 6].map((n) => 'click ' + String(n).padStart(32, '0') + ' 1374 921')
  );
  const same = await replay([a], {
    steps: [step(a.image), step(a.image)],
    wait: (ms) => (ms === 145 ? 4200 : ms),
  });
  assert.equal(same.stats.inputs, 1);
  assert.equal(same.reason, 'step-timeout');
});

test('dim overlays, stale frames, a changed option and an unrelated task cannot grant a click', async () => {
  for (const args of [
    [dim, {}],
    [a, { delay: 501 }],
    [b, {}],
    [a, { replay: true }],
    [a, { check: () => ({ ...ready, sessionId: 'elsewhere' }) }],
    [a, { check: () => ({ ...ready, readOnly: true }) }],
    [a, { check: () => ({ ...ready, blocker: 'modal' }) }],
  ]) {
    const r = await replay([args[0]], { ...args[1], wait: () => 5200 });
    assert.equal(r.actions.length, 0);
  }
  const r = await replay([a, dim, a, b, a, a]);
  assert.equal(r.stats.observations, 6);
  assert.equal(r.stats.inputs, 1);
});

test('an authentication stop or failed input is terminal in a free sequence', async () => {
  for (const auth of ['expired', 'captcha', 'remoteLogin']) {
    const r = await replay([a], { check: () => ({ auth }) });
    assert.equal(r.mode, 'stop');
    assert.equal(r.reason, auth);
    assert.equal(r.actions.length, 0);
  }
  const r = await replay([a], { fail: true });
  assert.equal(r.reason, 'input-uncertain');
  assert.equal(r.actions.length, 1);
  assert.equal(r.stats.inputs, 0);
  assert.equal((await replay([a], { signal: AbortSignal.abort() })).actions.length, 0);
});

test('sequences reject spending, empty or overlapping anchors and invalid controls', () => {
  for (const patch of [
    { purpose: 'buy' },
    { costFree: false },
    { anchors: [] },
    { anchors: [anchors[0], control] },
    { anchors: [[27, 22, 70, 28], anchors[0]] },
    { control: [-1, 1, 40, 10] },
    { control: [1220, 612, 100, 9] },
    { control: [300, 350, 50, 30] },
    { image: { ...a.image, data: Uint16Array.from(a.image.data) } },
  ]) {
    assert.throws(() =>
      createTaskSteps({ ...ready, verify: () => ready, steps: [{ ...step(a.image), ...patch }] })
    );
  }
  for (const steps of [[], Array(9).fill(step(a.image))]) {
    assert.throws(() => createTaskSteps({ ...ready, verify: () => ready, steps }));
  }
});

const search = {
  ...step(a.image),
  reversible: true,
  maxDrags: 3,
  region: [180, 160, 740, 220],
  path: [
    [650, 230],
    [240, 230],
  ],
};
test('an approved visual search stops swiping immediately on a new target and requires two matches', async () => {
  const r = await replay([a, a, b, b], { steps: [step(b.image)], search });
  assert.equal(r.stats.drags, 1);
  assert.equal(r.stats.inputs, 2);
  assert.equal(r.reason, 'review-result');
  assert.deepEqual(r.actions, [
    'drag ' + String(2).padStart(32, '0') + ' 975 345 360 345',
    'click ' + String(4).padStart(32, '0') + ' 1374 921',
  ]);
  const missing = await replay([a], { steps: [step(b.image)], search, wait: (ms) => ms + 430 });
  assert.equal(missing.reason, 'search-stationary');
  assert.equal(missing.actions.length, 1);
  assert.equal((await replay([a], { search })).reason, 'ambiguous-task');
  assert.equal(
    (await replay([a], { steps: [step(b.image)], search: { ...search, maxDrags: 1 } })).reason,
    'search-limit'
  );
});
test('a search cannot expand a sequence or leave its reviewed free region', () => {
  for (const patch of [
    { costFree: false },
    { reversible: false },
    { maxDrags: 9 },
    { maxDrags: 0 },
    { region: [5, 10, 90, 60] },
    {
      path: [
        [236, 199],
        [236, 199],
      ],
    },
    {
      path: [
        [250, 230],
        [640, 260],
        [320, 260],
      ],
    },
  ]) {
    assert.throws(() =>
      createTaskSteps({
        ...ready,
        steps: [step(b.image)],
        search: { ...search, ...patch },
        verify: () => ready,
      })
    );
  }
  for (const steps of [[step(b.image), step(a.image)], [{ ...step(a.image), purpose: 'dialogue' }]]) {
    assert.throws(() => createTaskSteps({ ...ready, steps, search, verify: () => ready }));
  }
});

test('F requires a separate matching keycap, account, icon and NPC name on both frames', async () => {
  const { roomTemplates } = await import('../automation/universe-room-templates.mjs');
  async function contact(change = 0, color = [25, 180, 213]) {
    const im = { ...a.image, data: Uint8Array.from(a.image.data) };
    const set = (x, y, r, g = r, b = r) => im.data.set([r, g, b, 255], 4 * (1280 * y + x));
    for (const [x, y, w, h, seed] of [
      [20, 695, 81, 13, 0],
      [765, 393, 40, 29, 0],
      [808, 392, 185, 30, change],
      [964, 18, 250, 26, 0],
    ])
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++)
          set(x + i, y + j, ((i >> 2) * 7 + (j >> 2) * 3 + seed) % 11 < 5 ? 246 : 32);
    for (let j = -9; j <= 9; j++)
      for (let i = -9; i <= 9; i++) if (Math.abs(i) + Math.abs(j) <= 9) set(38 + i, 197 + j, ...color);
    const {
      box: [x, y, w, h],
      grid: [cols, rows],
      pixels,
    } = roomTemplates.promptKey;
    const raw = Buffer.from(pixels, 'base64');
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const value = raw[Math.floor((j * rows) / h) * cols + Math.floor((i * cols) / w)];
        for (let u = Math.floor(((x + i) * 16) / 11); u < Math.floor(((x + i + 1) * 16) / 11); u++)
          for (let v = Math.floor(((y + j) * 16) / 11); v < Math.floor(((y + j + 1) * 16) / 11); v++)
            set(u, v, value);
      }
    const jpeg = await compressViewport(im);
    return { image: await decodeTrainingJpeg(jpeg), jpeg: jpeg.toString('base64') };
  }
  const first = await contact(),
    other = await contact(5);
  const ask = {
    ...step(first.image),
    key: 'F',
    purpose: 'dialogue',
    control: [808, 392, 155, 30],
    anchors: [
      [718, 392, 29, 30],
      [765, 393, 40, 29],
    ],
  };
  const r = await replay([first, other, first, first], { steps: [ask] });
  assert.deepEqual(r.actions, ['key ' + String(4).padStart(32, '0') + ' F']);
  const forbidden = await replay([first, other], { steps: [ask], wait: () => 5200 });
  assert.deepEqual(forbidden.actions, []);
  const purple = [173, 103, 242];
  const companion = await contact(0, purple);
  const companionOther = await contact(5, purple);
  const talk = { ...ask, image: companion.image, tone: 'purple' };
  const matched = await replay([companion, companionOther, companion, companion], { steps: [talk] });
  assert.deepEqual(matched.actions, r.actions);
  const wrongTone = await replay([companion, first], { steps: [talk], wait: () => 5200 });
  assert.deepEqual(wrongTone.actions, []);
  for (const change of [{ purpose: 'skip' }, { key: 'R' }, { key: 'X' }, { image: a.image },
    { tone: 'purple' }, { tone: 'gold' }, { image: companion.image }])
    assert.throws(() => createTaskSteps({ ...ready, verify: () => ready, steps: [{ ...ask, ...change }] }));
});

test('a verified receipt is read only and must survive two distinct post-action captures', async () => {
  const expect = step(b.image);
  let results = 0;
  const check = (info, jpeg, rgba, index, purpose, role) => {
    assert.equal(purpose, 'navigate');
    if (role === 'result') {
      assert.equal(index, 1);
      results++;
      return { ...ready, readOnly: true };
    }
    assert.equal(role, 'step');
    return ready;
  };
  const ok = await replay([a, a, b, a, b, b], { expect, check });
  assert.equal(ok.reason, 'verified-result');
  assert.equal(ok.mode, 'done');
  assert.equal(results, 4);
  assert.equal(ok.stats.inputs, 1);
  assert.equal(ok.actions.length, 1);
  for (const frames of [
    [a, a, b, a],
    [a, a, dim, dim],
    [a, a, a, a],
  ]) {
    const rolled = await replay(frames, { expect, wait: (ms) => (ms === 145 ? 3900 : ms) });
    assert.equal(rolled.mode, 'agent');
    assert.equal(rolled.reason, 'result-timeout');
    assert.equal(rolled.actions.length, 1);
  }
  const expired = await replay([a, a, b], {
    expect,
    check: (i, j, p, k) => (k ? { auth: 'expired' } : ready),
  });
  assert.equal(expired.mode, 'stop');
  assert.equal(expired.actions.length, 1);
});
test('the transparent skip bar always needs the full lit control strip', async () => {
  const mark = [962, 31, 24, 18],
    pins = [
      [1200, 28, 24, 22],
      [1041, 29, 26, 21],
      [53, 30, 25, 18],
    ];
  const toolbar = async (background, lit, alter = false) => {
    const data = new Uint8Array(1280 * 720 * 4).fill(background);
    for (const [x, y, w, h] of [mark, ...pins, [138, 30, 21, 20], [1120, 30, 27, 16]]) {
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const on = (i * 2 + j * 3) % 13 < 4;
          const c = (alter && x === 138 ? !on : on) ? lit : background;
          data.set([c, c, c, 255], 4 * (1280 * (y + j) + i + x));
        }
    }
    const bytes = await compressViewport({ width: 1280, height: 720, data });
    return { image: await decodeTrainingJpeg(bytes), jpeg: bytes.toString('base64') };
  };
  const [ref, bright, off, changed] = await Promise.all([
    toolbar(23, 159),
    toolbar(103, 210),
    toolbar(15, 93),
    toolbar(23, 159, true),
  ]);
  const steps = [{ purpose: 'skip', costFree: true, control: mark, anchors: pins, image: ref.image }];
  assert.equal((await replay([bright, bright], { steps })).actions.length, 1);
  for (const f of [off, changed]) {
    const r = await replay([f], { steps, wait: () => 4300 });
    assert.deepEqual(r.actions, []);
  }
});

test('cancellation or a delayed transport cannot turn a result callback into success', async () => {
  for (const [kind, expected] of [
    ['abort', 'cancelled'],
    ['delay', 'result-timeout'],
    ['wrong', 'result-timeout'],
  ]) {
    let t = 450,
      count = 0,
      inputs = 0;
    const stop = new AbortController();
    const seq = createTaskSteps({
      ...ready,
      steps: [step(a.image)],
      expect: step(b.image),
      verify: () => ready,
      now: () => t,
      wait: (ms) => {
        t += ms;
      },
    });
    const run = await seq.run(
      {
        async getAXStateAndScreenshot() {
          count++;
          const info = {
            ...identity,
            width: 1280,
            height: 720,
            jpegWidth: 1280,
            jpegHeight: 720,
            capturedAt: ++t,
          };
          const evidence = await seq.verify(info, Buffer.from((inputs ? b : a).jpeg, 'base64'));
          if (inputs) assert.equal(evidence.readOnly, true);
          if (count >= 4) {
            if (kind === 'abort') stop.abort();
            if (kind === 'delay') t += 16500;
            if (kind === 'wrong') {
              info.capturedAt -= 9;
              t += 2500;
            }
          }
          return { state: { ...info, evidence } };
        },
        async click() {
          inputs++;
        },
      },
      { signal: stop.signal }
    );
    assert.equal(inputs, 1);
    assert.equal(run.mode, 'agent');
    assert.equal(run.reason, expected);
  }
});
