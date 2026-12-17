// Explicit, local, input-free inference on compressed gameplay recordings.
// A replay scores suggestions, never the unobserved outcome of an action.
import { readFile, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createReplayWorker, goals, packHistory } from './client.mjs';

function times(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (p) => sorted[Math.max(0, Math.ceil(values.length * p) - 1)];
  const middle = Math.floor(values.length / 2);
  const median =
    values.length % 2 === 0 && values.length ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  return { count: values.length, median, p95: quantile(0.95) };
}

function labelFor(action, expected) {
  if (action.kind === 'look') return action.dx > 0 ? 'right' : 'left';
  if (action.kind === 'walk')
    return action.key === 'W' ? 'forward' : expected === 'detour' ? 'detour' : 'other';
  return action.kind;
}

// Rotate the order to spread cold calls across the three histories. Keep
// transitions in a separate cohort so repeating the previous action cannot
// mask a failure to change direction.
export async function replayFrames(worker, frames, rounds, compareHistory) {
  const observations = [];
  for (let round = 0; round < rounds; round++)
    for (const [index, frame] of frames.entries()) {
      const { jpeg, goal, expected, target, history = [] } = frame;
      const previous = history.length ? labelFor(history.at(-1).value, expected) : undefined;
      const order = compareHistory
        ? ['single', 'history', 'no-hint']
        : [history.length ? 'history' : 'single'];
      const shift = (round + index) % order.length;
      for (const mode of [...order.slice(shift), ...order.slice(0, shift)]) {
        const hint = mode === 'no-hint' ? undefined : target;
        const prior = mode === 'single' ? [] : history;
        const { proposal, engineMs, totalMs, peakMiB } = await worker.suggest(jpeg, goal, hint, prior);
        const label = labelFor(proposal, expected);
        observations.push({
          round,
          index,
          mode,
          goal,
          expected,
          previous,
          label,
          grounded: Boolean(hint),
          historyFrames: prior.length,
          engineMs,
          totalMs,
          peakMiB,
          matched: expected === 'stop' ? label === 'wait' : expected === label,
          agreed: expected === 'stop' ? ['wait', 'decline'].includes(label) : expected === label,
        });
      }
    }
  const byMode = {};
  for (const mode of new Set(observations.map((o) => o.mode))) {
    const group = observations.filter((o) => o.mode === mode);
    const changes = group.filter((o) => o.previous && o.expected !== o.previous);
    byMode[mode] = {
      totalMs: times(group.map((o) => o.totalMs)),
      matched: group.filter((o) => o.matched).length,
      repeatMatches: group.filter((o) => o.previous === o.expected).length,
      changes: changes.length,
      changeMatches: changes.filter((o) => o.matched).length,
    };
  }
  return {
    modelId: worker.modelId,
    engine: worker.engine,
    loadMs: worker.loadMs,
    peakMiB: worker.peakMiB,
    warmMs: times(observations.slice(1).map((v) => v.totalMs)),
    inputs: 0,
    byMode,
    observations,
  };
}

export async function benchmarkLocal({ manifest, root, rounds = 1, home, compareHistory = false }) {
  const folder = await realpath(root);
  const entries = JSON.parse((await readFile(manifest, 'utf8')).replace(/^\uFEFF/, ''));
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 120 ||
    !Number.isSafeInteger(rounds) ||
    rounds < 1 ||
    rounds > 5 ||
    typeof compareHistory !== 'boolean'
  )
    throw Error('bounded-local-replay-required');
  async function readJpeg(file) {
    if (typeof file !== 'string' || !file) throw Error('jpeg-required');
    const path = await realpath(resolve(folder, file));
    const rel = relative(folder, path);
    if (isAbsolute(rel) || rel.split(sep)[0] === '..') throw Error('outside-frame-directory');
    const jpeg = await readFile(path);
    if (
      jpeg.length < 4 ||
      jpeg.length > 8_000_000 ||
      jpeg.readUInt16BE(0) !== 0xffd8 ||
      jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9
    )
      throw Error('jpeg-required');
    return jpeg;
  }
  const frames = [];
  for (const { file, goal, expected, target, history = [] } of entries) {
    if (
      (!goals.includes(goal) && goal !== 'detour') ||
      !['left', 'right', 'forward', 'stop', 'detour'].includes(expected) ||
      (expected === 'detour' && goal !== 'detour') ||
      !Array.isArray(history) ||
      history.length > 2 ||
      (compareHistory && (!history.length || target === undefined)) ||
      (target !== undefined &&
        (!Array.isArray(target) ||
          target.length !== 2 ||
          !target.every((n) => Number.isInteger(n) && n >= 0 && n <= 100)))
    )
      throw Error('invalid-case');
    const jpeg = await readJpeg(file);
    const prior = [];
    for (const step of history) {
      prior.push({ value: step.value, jpeg: await readJpeg(step.file) });
    }
    packHistory(prior, jpeg.length);
    frames.push({ jpeg, goal, expected, target, history: prior });
  }
  const worker = await createReplayWorker({ home });
  try {
    return await replayFrames(worker, frames, rounds, compareHistory);
  } finally {
    await worker.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      manifest: { type: 'string' },
      home: { type: 'string' },
      'compare-history': { type: 'boolean' },
      rounds: { type: 'string', default: '1' },
    },
  });
  console.log(
    JSON.stringify(
      await benchmarkLocal({
        ...values,
        compareHistory: values['compare-history'],
        rounds: Number(values.rounds),
      }),
      null,
      2
    )
  );
}
