// Persistent local JS hosts can await one complete, reviewed Lumine segment.
// The optional preview receives verified frames locally, never via Agent calls.
import { existsSync, watch, writeFileSync } from 'node:fs';
import { observationDirectory } from './observation-directory.mjs';
import { bindHandoffs, reviewKey } from './travel-handoff.mjs';

const directory = name => name === undefined ? new URL('../.local/native/',import.meta.url) : observationDirectory(name);
const cancellation = (root, id) => {
  if (!reviewKey(id)) throw Error('invalid-travel-review');
  return new URL('cancel-' + id, root);
};

// A separate terminal may request cancellation even if the JS host is busy.
// Only the existence of this single stop flag matters. No command is read.
export function listenForTravelCancel(root, id, stop) {
  const file = cancellation(root, id);
  const close = () => { stop().catch(() => {}); };
  const listener = watch(root, { persistent:false }, (_, name) => {
    if (!name || name === 'cancel-' + id) {
      if (existsSync(file)) close();
    }
  });
  listener.on('error', close);
  if (existsSync(file)) {
    listener.close();
    throw Error('travel-already-cancelled');
  }
  return () => listener.close();
}

export async function openTravelAgent({sessionId, cycleId, observation, watch: show = false, signal} = {}) {
  if (typeof show !== 'boolean') throw Error('invalid-travel-watch');
  signal?.throwIfAborted();
  const root = directory(observation);
  const { openReviewedTravel } = await import('./review.mjs');
  let viewer, runner, timer, session;
  function stop() { void session?.close().catch(() => {}); }
  function idle() {
    clearTimeout(timer);
    timer = setTimeout(stop, 720000);
    timer.unref?.();
  }
  async function dispose() {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    try { await runner?.close(); }
    finally { await viewer?.close(); }
  }
  try {
    if (show) viewer = await (await import('./watch.mjs')).openTravelWatch();
    runner = await openReviewedTravel({
      sessionId, cycleId, watch:viewer,
      reviewRoot:root, observationLog:observation === undefined ? undefined : root,
      captureTraining:observation === undefined ? undefined : false,
    });
    session = bindHandoffs({
      root, runner:{run: runner.run, close: dispose},
      onBegin(leg, close) {
        clearTimeout(timer);
        return listenForTravelCancel(root,leg.reviewId,close);
      },
      onEnd:idle,
    });
    signal?.addEventListener('abort', stop, { once:true });
    signal?.throwIfAborted();
    const model = await runner.modelReady;
    signal?.throwIfAborted();
    if (runner.engine==='lumine' && (model?.status !== 'ready' || model.policy !== 'structured'))
      throw Error('lumine-not-ready');
    idle();
    return Object.freeze({
      engine:runner.engine,
      ...(model && {policy:model.policy}),
      async run(leg, host) {
        if (!leg || Object.keys(leg).some(k => !['task','reviewId','navigation','fromTravel'].includes(k)))
          throw Error('expected-reviewed-leg');
        return session.run({ ...leg, flow:'travel', sessionId, cycleId },host);
      },
      close:session.close,
      get next() { return session.next; },
      get totals() { return session.totals; },
    });
  } catch (error) {
    if (session) await session.close();
    else await dispose();
    throw error;
  }
}

if (import.meta.main) {
  const [op, id, opt, name, ...extra] = process.argv.slice(2);
  if (op !== 'cancel' || !reviewKey(id) || (opt !== undefined &&
      (opt !== '--observation' || !name || extra.length)))
    throw Error('node native/travel-agent.mjs cancel <reviewId> [--observation <name>]');
  const flag = cancellation(directory(name),id);
  try { writeFileSync(flag,'',{flag:'wx'}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  console.log('Cancellation requested. Check the terminal result before continuing.');
}
