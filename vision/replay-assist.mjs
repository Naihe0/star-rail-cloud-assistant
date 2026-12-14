// A/B on held-out *images*, using the public session API. No inference from
// saved predictions, no training capture, and no browser or network traffic.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { openGameSession } from '../session.mjs';
import { createTabObserver } from '../automation/tab-observer.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';

const identity = { sessionId: 'screen-replay', cycleId: 'offline' };
const rejectInput = () => { throw new Error('回放禁止输入。'); };
const tab = { click: rejectInput, pressKey: rejectInput };
const profileFile = new URL('../config/profile.example.json', import.meta.url);
const round = number => +number.toFixed(3);

export function summarizeScans(rows) {
  if (!rows.length) throw new Error('缺少回放记录。');
  const times = rows.map(r => r.ms).sort((a, b) => a - b);
  const percentile = p => round(times[Math.ceil(times.length * p) - 1]);
  const sum = fn => rows.reduce((n, r) => n + Number(fn(r)), 0);
  return { count: rows.length, modeAgent: sum(r => r.mode === 'agent'),
    observations: sum(r => r.observations ?? 1),
    unknown: sum(r => r.view.kind === 'unknown'), review: sum(r => r.next === 'review'),
    imageRequests: sum(r => r.bytes > 0), fullImages: sum(r => r.bytes > 0 && !r.cropped),
    reviewBytes: sum(r => r.bytes), either: sum(r => r.next === 'review' || r.bytes > 0),
    modelCalls: sum(r => r.calls), confirmed: sum(r => !!r.view.assist),
    meanMs: round(sum(r => r.ms) / rows.length), p50Ms: percentile(.5), p95Ms: percentile(.95),
    totalMs: round(sum(r => r.ms)) };
}

async function scan(game, frame, enabled, stable, detached = false) {
  const { jpeg, width, height } = frame;
  let bytes = 0, cropped = false;
  const verified = () => ({ ...identity, width, height, screenVerified: true, auth: 'ready',
    blocker: 'none', coordinateSpace: 'tab-click' });
  // A controlled sensitivity test: re-observe one still through the real tab
  // resizer. Never concatenate unrelated actions or invent new UI transitions.
  const capture = stable ? createTabObserver({
    async getAXStateAndScreenshot() { return { screenshot: jpeg }; },
  }, verified) : () => ({ jpeg, observation: { ...verified(), capturedAt: Date.now() } });
  // A detached copy requires a second decode, as before viewport reuse.
  const observe = detached ? async options => ({ ...await capture(options) }) : capture;
  const start = performance.now();
  const r = await game.scan({ ...identity, scope: 'all', maxFrames: stable ? 3 : 1, screenAssist: enabled, observe,
    onReview(image, { regions }) { bytes += image.byteLength; cropped = regions.length > 0; },
  });
  const ms = performance.now() - start;
  if (r.mode !== 'agent' || !r.view || r.stats.reviewBytes !== bytes || !(r.stats.observations >= 1) ||
      r.stats.assist?.errors) throw new Error('无效回放。' + r.reason);
  return { mode: r.mode, view: r.view, next: r.next, calls: r.stats.assist?.calls ?? 0,
    observations: r.stats.observations, bytes, cropped, ms };
}

async function readValidationFrames(run, root) {
  const frames = [], seen = new Set(run.train.map(row => row.id));
  for (const { id, truth } of run.predictions) {
    if (!/^[a-f0-9]{64}$/.test(id) || seen.has(id) || !Object.hasOwn(run.classes, truth)) {
      throw Error('样本标识、类别或验证集隔离无效。');
    }
    seen.add(id);
    const jpeg = await readFile(join(root, 'samples', id, 'image.jpg'));
    if (createHash('sha256').update(jpeg).digest('hex') !== id) throw Error('样本校验失败。');
    const { width, height } = await decodeTrainingJpeg(jpeg);
    frames.push({ jpeg, width, height, truth: run.classes[truth] });
  }
  if (frames.length !== run.stats.validation || !frames.length) throw Error('验证样本数量不符。');
  return frames;
}

// Freeze each training screen independently, and cut off at the first
// simulated input. This measures initial handoff only, never reward credit.
async function dailyStarts(frames, model, modelId) {
  let frame, stop, clicks;
  const game = await openGameSession({
    getAXStateAndScreenshot: () => ({ screenshot: frame.jpeg }),
    getAXState() {},
    click() { clicks++; stop.abort(); },
    pressKey: rejectInput,
  }, { profileFile, screenAssist: true, screenModelFile: model });
  if (game.screenModel.modelId !== modelId) throw Error('复查实训时模型已变更。');
  const observe = game.createObserver(() => ({ ...identity, auth: 'ready', blocker: 'none', screenVerified: true }));
  async function first(screenAssist) {
    clicks = 0;
    stop = new AbortController();
    const r = await game.runDailyClaims({ ...identity, observe, screenAssist, signal: stop.signal,
      supplyStatus: 'claimed', checkAssignments: true });
    if (r.mode === 'stop' || r.receipts.length || r.actions.length !== clicks || clicks > 1 ||
        r.stats.assist?.errors) throw Error('实训回放无效。');
    return { mode: clicks ? 'firstAction' : r.mode, action: r.actions[0],
      reason: clicks ? undefined : r.reason, observations: r.stats.observations,
      calls: r.stats.assist?.calls ?? 0, activity: r.training?.activity };
  }
  const rules = [], assisted = [], changes = [];
  for (const [i, f] of frames.entries()) {
    if (f.truth !== 'training') continue;
    frame = f;
    const a = await first(false), b = await first(true);
    rules.push(a);
    assisted.push(b);
    if (a.mode !== b.mode || a.reason !== b.reason || !isDeepStrictEqual(a.action, b.action)) {
      changes.push({ i, rules: a, assisted: b });
    }
  }
  const count = rows => ({ count: rows.length, firstAction: rows.filter(r => r.mode === 'firstAction').length,
    handoffs: rows.filter(r => r.mode === 'agent').length, done: rows.filter(r => r.mode === 'done').length,
    observations: rows.reduce((s, r) => s + r.observations, 0), modelCalls: rows.reduce((s, r) => s + r.calls, 0) });
  return { rules: count(rules), assisted: count(assisted), changes };
}

export async function replayAssist({ report, data, model, rounds = 3, stable = false, daily = false }) {
  if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 10) throw new RangeError('回放轮数为 1 至 10。');
  const run = JSON.parse(await readFile(report, 'utf8'));
  const root = data ?? resolve(dirname(report), '../../../data');
  const base = await openGameSession(tab, { profileFile, screenAssist: false });
  const start = performance.now();
  const assist = await openGameSession(tab, { profileFile, screenAssist: true, screenModelFile: model });
  const loadMs = round(performance.now() - start);
  if (assist.screenModel.status !== 'ready' || assist.screenModel.modelId !== run.sha256) {
    throw Error('请先导出与验证报告一致的本地界面推理包。');
  }
  const frames = await readValidationFrames(run, root);
  if (daily) return { modelId: run.sha256, days: run.days, dailyStarts: await dailyStarts(frames, model, run.sha256) };
  const warm = new Set();
  for (const frame of frames) {
    if (warm.has(frame.truth)) continue;
    warm.add(frame.truth);
    await scan(base, frame, false);
    await scan(assist, frame, true);
  }
  const runs = [], changes = [];
  for (let n = 0; n < rounds; n++) {
    const before = [], after = [], detached = [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const off = () => scan(base, f, false, stable), on = () => scan(assist, f, true, stable);
      let a, b, c;
      const execute = [async () => { a = await off(); }, async () => { b = await on(); }];
      if (stable) execute.push(async () => { c = await scan(base, f, false, true, true); });
      for (let j = 0; j < execute.length; j++) await execute[(n + i + j) % execute.length]();
      before.push(a);
      after.push(b);
      if (stable) {
        detached.push(c);
        if (!isDeepStrictEqual({ ...c, ms: 0 }, { ...a, ms: 0 })) throw Error('解码复用结果不同，样本序号 ' + i);
      }
      if (a.next === b.next && a.bytes === b.bytes && isDeepStrictEqual(a.view, b.view)) continue;
      if (!n) changes.push({ i, truth: f.truth, old: a.view.kind, new: b.view.kind,
        from: a.next, to: b.next, bytesSaved: a.bytes - b.bytes, agrees: f.truth === b.view.kind,
        observations: [a.observations, b.observations], ms: [round(a.ms), round(b.ms)] });
      const earlierMatch = stable && a.view.kind === b.view.kind && a.observations > b.observations;
      if ((a.view.kind !== 'unknown' && !earlierMatch) || !b.view.assist?.readOnly || f.truth !== b.view.kind ||
          b.next === 'review' || b.bytes > a.bytes) throw Error('检测到未验证的变化，样本序号 ' + i);
    }
    runs.push({ ...(stable ? { doubleDecode: summarizeScans(detached) } : {}),
      rules: summarizeScans(before), assisted: summarizeScans(after) });
  }
  const mean = key => round(runs.reduce((n, r) => n + r[key].totalMs, 0) / frames.length / rounds);
  return { modelId: run.sha256, loadMs, days: run.days, rounds, stable,
    ...(stable ? { doubleDecodeMeanMs: mean('doubleDecode') } : {}), rulesMeanMs: mean('rules'),
    assistedMeanMs: mean('assisted'), changes, runs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { report: { type: 'string' }, data: { type: 'string' },
    model: { type: 'string' }, daily: { type: 'boolean' }, stable: { type: 'boolean' },
    rounds: { type: 'string', default: '3' } } });
  if (!values.report) throw Error('需要 --report 指向 screens.py 导出的 report.json。');
  if (values.daily && values.stable) throw Error('请分别运行 --daily 和 --stable。');
  console.log(JSON.stringify(await replayAssist({ ...values, rounds: Number(values.rounds) }), null, 2));
}
