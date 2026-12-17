// A warm local console. One explicit, freshly reviewed request at a time.
// There is no file watcher, movement queue, browser control or automatic retry.
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { openReviewedTravel } from './review.mjs';
import { travelSessionEnded } from './travel-session.mjs';
import { observationDirectory } from './observation-directory.mjs';

const nameOk = (name) =>
  typeof name === 'string' &&
  /^[a-z][a-z0-9-]{0,47}$/.test(name) &&
  !/^(?:end|con|aux|nul|prn|com[0-9]|lpt[0-9])$/.test(name);

async function localJson(name, root = new URL('../.local/native/', import.meta.url)) {
  if (!nameOk(name)) throw Error('invalid-local-name');
  const data = await readFile(new URL(name + '.json', root), 'utf8');
  return JSON.parse(data.replace(/^\uFEFF/, ''));
}

export async function runTravelConsole({
  runner,
  input,
  emit,
  signal,
  readLeg = localJson,
  idleMs = 720000,
}) {
  const lines = createInterface({ input, crlfDelay: Infinity, terminal: false });
  let current, ending, timer;
  const used = new Set();
  const stopped = Promise.withResolvers();
  function finish(reason) {
    if (ending) return;
    ending = reason;
    clearTimeout(timer);
    lines.close();
    // Also interrupt a pending read. Never wait for another command to
    // discover a lost terminal, authentication stop or uncertain input.
    Promise.resolve()
      .then(() => runner.close())
      .then(stopped.resolve, stopped.reject);
  }
  const abort = () => finish('cancelled');
  const idle = () => {
    timer = setTimeout(() => finish('idle'), idleMs);
  };
  const error = () => finish('input-error');
  async function execute(name) {
    let request;
    try {
      request = await readLeg(name);
    } catch {
      if (!ending) emit({ event: 'rejected', reason: 'unreadable-request' });
      return;
    }
    if (ending) return;
    const id = request?.reviewId;
    if (request?.flow !== 'travel' || typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || used.has(id)) {
      emit({ event: 'rejected', reason: 'invalid-or-used-review' });
      return;
    }
    used.add(id);
    const t = Date.now();
    const result = await runner.run(request);
    if (ending) return;
    emit({ event: 'result', elapsedMs: Date.now() - t, result });
    if (travelSessionEnded(result)) finish(result.mode === 'stop' ? 'stop' : 'interrupted');
  }
  function onLine(line) {
    if (ending) return;
    if (line === 'end') return finish('end');
    if (current || !nameOk(line)) {
      emit({ event: 'rejected', reason: current ? 'busy' : 'invalid-name' });
      return;
    }
    clearTimeout(timer);
    current = execute(line)
      .catch(() => {
        if (!ending) finish('review-or-execution-error');
      })
      .finally(() => {
        current = undefined;
        if (!ending) idle();
      });
  }
  try {
    lines.on('line', onLine);
    lines.once('close', () => finish('eof'));
    lines.once('error', error);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    else {
      idle();
      emit({ event: 'ready', startupMs: runner.startupMs });
    }
    await stopped.promise;
    await current;
    emit({ event: 'closed', reason: ending });
    return ending;
  } finally {
    signal?.removeEventListener('abort', abort);
    clearTimeout(timer);
    lines.close();
    if (!ending) await runner.close();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const preview = args.at(-1) === '--watch';
  if (preview) args.pop();
  const [mode, binding, option, folder, ...extra] = args;
  if (mode !== '--live' || !nameOk(binding) ||
      (option !== undefined && (option !== '--observation' || !folder || extra.length)))
    throw Error('Usage: node native/travel-console.mjs --live <binding> [--observation <name>] [--watch]');
  const root = folder ? observationDirectory(folder) : undefined;
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  let watch;
  try {
    const bindingData = await localJson(binding,root);
    if (preview) watch = await (await import('./watch.mjs')).openTravelWatch();
    const runner = await openReviewedTravel({
      ...bindingData, reviewRoot: root, observationLog: root, watch,
      captureTraining: root ? false : undefined,
    });
    const emit = (event) => console.log(JSON.stringify(event));
    runner.modelReady?.then((result) => emit({ event: 'route-model', ...result }));
    const reason = await runTravelConsole({
      runner,
      input: process.stdin,
      signal: controller.signal,
      emit,
      readLeg: (name) => localJson(name, root),
    });
    if (reason === 'stop') process.exitCode = 2;
    else if (!['end', 'idle', 'eof', 'cancelled'].includes(reason)) process.exitCode = 1;
  } finally {
    await watch?.close();
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}
