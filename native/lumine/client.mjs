// Windows native inference only. Never start this from openGameSession or the
// browser adapter. Each worker owns one local pipe, with no URL option.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { Buffer } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { continuousMode, driveAction } from './continuous.mjs';

export const goals = Object.freeze(['approach','align','landmark']);

// A segment carries a fixed navigation objective, never instructions from
// a screenshot, a quest name, a free-text prompt or future replay labels.
export function segmentContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !['tone', 'phase', 'meters', 'blocked', 'passage', 'inputMode','terrain'].includes(k)) ||
      (value.terrain !== undefined && (value.phase !== 'recover' || value.inputMode !== 'continuous' ||
        !['elevation','obstacle','left-open','right-open','left-blocked','right-blocked'].includes(value.terrain))) ||
      (value.inputMode !== undefined && !continuousMode(value.inputMode)) ||
      !['blue','purple'].includes(value.tone) ||
      (!['follow','orient','search','recover','passage'].includes(value.phase) &&
        !(value.phase === 'curve' && continuousMode(value.inputMode))) ||
      (value.phase === 'passage' ? (!Array.isArray(value.passage) || value.passage.length !== 2 ||
        !Array.from(value.passage).every(x => Number.isInteger(x) && x >= 0 && x <= 100) ||
        value.passage[1]-value.passage[0] < 7) : value.passage !== undefined) ||
      (value.meters !== undefined && !(Number.isInteger(value.meters) && value.meters >= 0 && value.meters <= 999)) ||
      (value.blocked !== undefined && (!['W','A','S','D','left','right'].includes(value.blocked) ||
        !['recover','search'].includes(value.phase)))) throw Error('invalid-segment-context');
  return { tone:value.tone, phase:value.phase, meters:value.meters, blocked:value.blocked, passage:value.passage,
    ...(value.terrain && {terrain:value.terrain}),
    ...(value.inputMode && {inputMode:value.inputMode}) };
}

// Translate a full-frame landmark into the worker's centered 16:9 crop.
export function targetHint(target,width,height) {
  if (![width,height].every(n => Number.isSafeInteger(n) && n>0) ||
      ![target?.x,target?.y].every(n => Number.isFinite(n) && n>=0 && n<=1)) return;
  const s=Math.min(width/16,height/9);
  const normalized=[.5+(target.x-.5)*width/(16*s),.5+(target.y-.5)*height/(9*s)];
  if (normalized.every(n => n>=0 && n<=1)) return normalized.map(n=>Math.round(n*100));
}

export function movement(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const length = Object.keys(value).length;
  if (length === 1 && (value.kind === 'wait' || value.kind === 'decline')) return {kind:value.kind};
  if (length === 3 && value.kind === 'walk' && ['W','A','S','D'].includes(value.key) &&
      Number.isSafeInteger(value.ms) && value.ms > 0 && value.ms <= 198 && value.ms % 33 === 0) {
    return { kind:'walk', key:value.key, ms:value.ms };
  }
  if (length === 2 && value.kind === 'look' && Number.isSafeInteger(value.dx) &&
      value.dx !== 0 && Math.abs(value.dx) <= 120) return {kind:'look', dx:value.dx};
}

// Accept only paired screenshots and already executed single controls. Never
// forward chat text, key combinations, clicks or arbitrary model messages.
export function packHistory(history, currentBytes = 0, inputMode) {
  if (
    !Array.isArray(history) ||
    history.length > 2 ||
    !Number.isSafeInteger(currentBytes) ||
    currentBytes < 0
  )
    throw Error('invalid-motion-history');
  let size = currentBytes;
  const out = [];
  for (const step of history) {
    const value = movement(step?.value) ?? (continuousMode(inputMode) && driveAction(step?.value));
    const jpeg = step?.jpeg;
    if (
      !['walk', 'look', 'drive'].includes(value?.kind) ||
      !ArrayBuffer.isView(jpeg) ||
      jpeg.BYTES_PER_ELEMENT !== 1 ||
      jpeg.length < 4 ||
      jpeg[0] !== 255 ||
      jpeg[1] !== 216 ||
      jpeg[jpeg.length - 2] !== 255 ||
      jpeg[jpeg.length - 1] !== 217 ||
      (size += jpeg.length) > 8_000_000
    )
      throw Error('invalid-motion-history');
    out.push({ value, jpeg: Buffer.from(jpeg).toString('base64') });
  }
  return out;
}

// One receipt chain per leg. The model only receives the fixed objective,
// compressed frames and proof of the preceding, unchanged motion.
export function createJourney(exchange, {tone,seed = null} = {}) {
  if (typeof exchange !== 'function' || !['blue','purple'].includes(tone) ||
      (seed !== null && (!Array.isArray(seed) || seed.length !== 2 ||
        !Array.from(seed).every(x => Number.isSafeInteger(x) && x >= 0 && x <= 100))))
    throw Error('invalid-journey');
  if (seed) seed = Object.freeze([...seed]);
  let receipt = null, pending, inFlight = false;
  return Object.freeze({
    policy:'instant',
    acknowledge(action) {
      const next = pending;
      pending = undefined;
      receipt = next && isDeepStrictEqual(action,next.action) ? next.token : null;
      return receipt !== null;
    },
    reset() { pending = undefined; receipt = null; },
    async decide(jpeg, onDispatch) {
      if (inFlight) throw Error('journey-busy');
      const previous = receipt;
      pending = undefined;
      receipt = null;
      if (!ArrayBuffer.isView(jpeg) || jpeg.BYTES_PER_ELEMENT !== 1 || jpeg.length < 4 ||
          jpeg.length > 8_000_000 || jpeg[0] !== 255 || jpeg[1] !== 216 ||
          jpeg.at(-2) !== 255 || jpeg.at(-1) !== 217) throw Error('invalid-local-observation');
      const before = performance.now();
      inFlight = true;
      try {
        const data = await exchange(30_000, {goal:'journey',tone,seed,receipt:previous,
          jpeg:Buffer.from(jpeg).toString('base64')}, onDispatch);
        const proposal = movement(data?.proposal) ?? driveAction(data?.proposal);
        const rejection = data?.rejection ?? undefined;
        if (!proposal || !Number.isFinite(data.ms) || data.ms < 0 ||
            !Number.isSafeInteger(data.token) || data.token <= 0 ||
            !Number.isSafeInteger(data.cached) || data.cached < 0 || data.cached > 23 ||
            typeof data.cold !== 'boolean' || (data.cold && data.cached !== 0) ||
            typeof data.projected !== 'boolean' || typeof data.corrected !== 'boolean' ||
            (data.corrected && (!data.cold || previous === null)) ||
            (data.projected && !['drive','walk','look'].includes(proposal.kind)) ||
            (previous === null && data.cached !== 0) ||
            (rejection !== undefined && !['slot-count','unsupported-control','mixed-or-gapped-movement'].includes(rejection)) ||
            (rejection !== undefined) !== (proposal.kind === 'decline') ||
            ![null,undefined,'wheel','vertical','large-turn','other'].includes(data.detail))
          throw Error('invalid-local-proposal');
        if (['drive','walk','look','wait'].includes(proposal.kind)) pending = {token:data.token, action:{...proposal}};
        return {proposal, rejection, detail:data.detail ?? undefined, readOnly:true, policy:'instant',
          engineMs:data.ms, totalMs:Math.round(performance.now()-before), peakMiB:data.peakMiB,
          cachedFrames:data.cached, cold:data.cold, projected:data.projected, corrected:data.corrected,
          observations:data.cached+1+Number(data.corrected)};
      } finally { inFlight = false; }
    },
  });
}

// The live session has one policy. Only the offline tools can start a worker
// that accepts Instant, a stateless diagnostic or a legacy control format.
export const createLumineWorker = options => launchWorker(options, false);
export const createReplayWorker = options => launchWorker(options, true);

export function createRouteModel({home} = {}, start = createLumineWorker) {
  const controller = new AbortController();
  let loading, worker, closing;
  function prepare() {
    if (controller.signal.aborted) return Promise.resolve({status:'unavailable',reason:'route-model-closed'});
    return loading ??= start({home, signal:controller.signal}).then(loaded => {
      worker = loaded;
      if (controller.signal.aborted) return {status:'unavailable',reason:'route-model-closed'};
      return {status:'ready', policy:'structured', modelId:worker.modelId, loadMs:worker.loadMs};
    }, error => ({status:'unavailable',reason:error.message}));
  }
  async function decide(jpeg, context, target, history, onDispatch) {
    if (!worker || controller.signal.aborted) throw Error('route-model-not-ready');
    if (context?.inputMode !== 'continuous') throw Error('structured-navigation-required');
    return worker.navigate(jpeg, context, target, history, onDispatch);
  }
  function close() {
    controller.abort();
    return closing ??= Promise.resolve(loading).then(() => worker?.close());
  }
  return Object.freeze({prepare,decide,close});
}

async function launchWorker({ home, signal } = {}, offline) {
  if (process.platform !== 'win32') throw Error('windows-required');
  const base = join(home || process.env.STAR_RAIL_VISION_HOME ||
    join(process.env.LOCALAPPDATA, 'StarRailVision'), 'lumine2');
  const spec = JSON.parse(await readFile(new URL('./model.json',import.meta.url),'utf8'));
  const python = join(base,'upstream','server','.venv-windows','Scripts','python.exe');
  signal?.throwIfAborted();
  const child = spawn(python, ['-I','-B','-u','-X','utf8',
    fileURLToPath(new URL('./worker.py', import.meta.url)), base, ...(offline ? ['--offline'] : [])], {
    windowsHide:true, stdio:['pipe','pipe','ignore'], cwd:base,
  });
  const reader = createInterface({input:child.stdout});
  let closed = false, current, end;
  const exited = new Promise(resolve => { end = resolve; });
  function stop() {
    if (closed) return;
    closed = true;
    signal?.removeEventListener('abort', stop);
    reader.close();
    child.stdin.end();
    current?.reject(Error('lumine-stopped'));
  }
  async function close() {
    stop();
    const timer = setTimeout(() => child.kill(), 5000);
    try { await exited; } finally { clearTimeout(timer); }
  }
  signal?.addEventListener('abort', stop, {once:true});
  child.once('close', () => { stop(); end(); });
  for (const stream of [child,child.stdin,child.stdout]) stream.on('error', stop);
  reader.on('line', line => {
    try {
      if (!current || line.length > 1024) return stop();
      const data = JSON.parse(line);
      if (data.error) current.reject(Error(data.error === 'gpu-budget' ? 'gpu-budget' : 'lumine-rejected'));
      else current.resolve(data);
    } catch { stop(); }
  });
  async function exchange(ms, request, onDispatch) {
    if (closed || current) throw Error('lumine-unavailable');
    const timer = setTimeout(stop, ms);
    try {
      const response = new Promise((resolve,reject) => {
        current = {resolve,reject};
        if (request) child.stdin.write(JSON.stringify(request)+'\n');
      });
      const [data] = await Promise.all([response, onDispatch?.()]);
      return data;
    } finally {
      clearTimeout(timer);
      current = undefined;
    }
  }
  try {
    const info = await exchange(900_000);
    if (info.ready !== spec.revision || info.engine !== spec.serverRevision || info.offline !== offline)
      throw Error('lumine-version');
    async function infer(jpeg,goal,target,history,onDispatch,segment) {
        if (!ArrayBuffer.isView(jpeg) || jpeg.BYTES_PER_ELEMENT !== 1 ||
            jpeg.length > 8_000_000 || jpeg[0] !== 255 || jpeg[1] !== 216) throw Error('invalid-local-observation');
        if (target !== undefined && (!Array.isArray(target) || target.length!==2 ||
            !Array.from(target).every(n => Number.isSafeInteger(n) && n>=0 && n<=100))) throw Error('invalid-target');
        const before = performance.now();
        const prior = packHistory(history, jpeg.length, segment?.inputMode);
        const data = await exchange(30_000,
          {goal, target, segment, history:prior, jpeg:Buffer.from(jpeg).toString('base64')}, onDispatch);
        const proposal = movement(data.proposal) ?? (continuousMode(segment?.inputMode) && driveAction(data.proposal));
        if (!proposal || !Number.isFinite(data.ms) || data.ms < 0) throw Error('invalid-local-proposal');
        const rejection = ['slot-count', 'unsupported-control', 'inconsistent-turn', 'mixed-or-gapped-movement',
          'uncertain-choice', 'outside-menu']
          .includes(data.rejection) ? data.rejection : undefined;
        if (data.rejection != null && !rejection) throw Error('invalid-local-proposal');
        if (segment && segment.inputMode !== 'native' &&
            (!Number.isFinite(data.choiceScore) || data.choiceScore < 0 || data.choiceScore > 1))
          throw Error('invalid-local-proposal');
        return { proposal, observations:prior.length+1, engineMs:data.ms, totalMs:Math.round(performance.now()-before),
          peakMiB:data.peakMiB, rejection, readOnly:true, ...(segment && {
            policy:segment.inputMode === 'native' ? 'native' : 'structured', choiceScore:data.choiceScore}) };
    }
    return Object.freeze({
      modelId: info.ready, engine: info.engine, loadMs:info.loadMs, peakMiB:info.peakMiB,
      close,
      ...(offline && {
        openJourney: objective => createJourney(exchange, objective),
        async suggest(jpeg,goal,target,history = [],onDispatch) {
          if (!goals.includes(goal) && goal !== 'detour') throw Error('invalid-local-observation');
          return infer(jpeg,goal,target,history,onDispatch);
        },
      }),
      async navigate(jpeg,context,target,history = [],onDispatch) {
        const segment = segmentContext(context);
        if (!offline && segment.inputMode !== 'continuous') throw Error('structured-navigation-required');
        if ((segment.phase === 'search') !== (target === undefined) ||
            (segment.phase === 'search' && segment.meters !== undefined) ||
            (segment.phase === 'curve' && (Math.abs(target[0]-50)<2 || Math.abs(target[0]-50)>14)) ||
            history.length > (segment.phase === 'recover' || segment.inputMode === 'native' ? 1 : 0))
          throw Error('invalid-segment-target');
        return infer(jpeg,'segment',target,history,onDispatch,segment);
      },
    });
  } catch (error) {
    await close();
    throw error;
  }
}
