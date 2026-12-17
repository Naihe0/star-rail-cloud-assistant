// Offline counterfactual boundary. A replay can score an observed transition
// only while the model's command (including its magnitude) matches the log.
// No game, native session, Windows input pipe or browser is opened here.
import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { createLumineWorker, createReplayWorker } from './client.mjs';
import { openMotionReader } from '../route-motion.mjs';
import { driveReplaySegment } from './segment.mjs';
import { continuousMode, extended } from './continuous.mjs';

// New reviewed requests omit both fields. Older manifests with an explicit
// controller and no mode describe the original pulse experiment.
function replayNavigation(navigation) {
  if (!navigation || typeof navigation !== 'object' || Array.isArray(navigation)) throw Error('invalid-clip');
  return navigation.controller === undefined
    ? {controller:'lumine', inputMode:'continuous', ...navigation} : navigation;
}

function sameDirection(a, b) {
  if (a.kind === 'drive' || b?.kind === 'drive') {
    // A turn while walking cannot be compared with walking straight, even
    // under the looser directional diagnostic.
    return a.key === 'W' && b?.key === 'W' && Math.sign(a.dx ?? 0) === Math.sign(b.dx ?? 0);
  }
  if (a.kind === 'walk') return b?.key === a.key || (a.key === 'W' && b?.kind === 'stride');
  return b?.kind === 'look' && Math.sign(a.dx) === Math.sign(b.dx);
}

export async function replaySegment(clip, { decide, openJourney, compare, load, directional = false }) {
  const { name, rows } = clip;
  const navigation = replayNavigation(clip.navigation);
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 1200 ||
    typeof name !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(name) ||
    typeof directional !== 'boolean'
  )
    throw Error('invalid-clip');
  const ids = { sessionId: 'offline', cycleId: 'offline' };
  const intent = { ...navigation, ...ids, signal: undefined };
  if (openJourney !== undefined && (navigation.inputMode !== 'continuous' || directional))
    throw Error('instant-replay-requires-exact-continuous-transitions');
  const stream = openJourney?.({tone:navigation.tone, seed:navigation.selectedMarker?.map(n=>Math.round(n*100))});
  if (openJourney !== undefined && stream?.policy !== 'instant') throw Error('invalid-instant-replay');
  let index = 0,
    last = -1,
    time = 1000,
    held = 0,
    matched = 0,
    exact = 0,
    difference,
    firstMagnitude;
  const events = [];
  // A recording with only one frame for this position cannot confirm a
  // second live capture. Explicitly count every held read as simulated.
  const read = async () => {
    if (last === index && !rows[index]?.action) index++;
    const row = rows[index];
    if (!row) return { mode: 'agent', reason: 'recording-ended' };
    if (last === index) held++;
    last = index;
    const jpeg = await load(row.file);
    if (createHash('sha256').update(jpeg).digest('hex') !== row.sha256) throw Error('clip-digest-mismatch');
    const capturedAt = time;
    time += 100;
    return { ...row.signals, ...ids, jpeg, capturedAt };
  };
  let simulatedReceipts = 0;
  const reported = await driveReplaySegment({
    intent,
    read,
    compare,
    journey:stream && {
      policy:stream.policy,
      acknowledge:action=>stream.acknowledge(action),
      reset:stream.reset && (()=>stream.reset()),
      async decide(jpeg,onDispatch) {
        const start=time;
        const response=await stream.decide(jpeg,onDispatch);
        time=Math.max(time,start+(response.totalMs??0));
        return response;
      },
    },
    now: () => time,
    wait: (ms) => {
      time += ms;
    },
    decide: async (...args) => {
      const response = await decide(...args);
      time += response.totalMs ?? 0;
      return response;
    },
    record: (e) => events.push(e),
    brake: continuousMode(navigation.inputMode) ? async () => ({ active:false }) : undefined,
    move: async (action) => {
      const expected = rows[index]?.action;
      const equal = isDeepStrictEqual(action, expected);
      if (!equal) {
        const diff = { index, action, expected, sameDirection: sameDirection(action, expected) };
        if (!directional || !diff.sameDirection) {
          difference = diff;
          throw Error('unobserved-transition');
        }
        firstMagnitude ??= diff;
      }
      if (!firstMagnitude) exact++;
      matched++;
      time += action.kind === 'drive' ? action.start + Math.min(action.ms,198) : action.ms ?? 60;
      index++;
      if (action.kind === 'drive') {
        simulatedReceipts++;
        return { active:extended(action), renewed:false };
      }
    },
  });
  if (reported.reason === 'observation-error') throw Error('invalid-clip-or-motion-reader');
  const status = difference ? 'diverged' : reported.reason;
  return {
    name,
    replay: true,
    gameInputs: 0,
    directional,
    matched,
    exact,
    held,
    simulatedReceipts,
    available: rows.filter((r) => r.action).length,
    status,
    firstMagnitude,
    difference,
    stats: reported.stats,
    events,
  };
}

// Hold a recorded still only until the first proposed input. No movement
// receipt is simulated here and a proposal cannot count as an arrival.
export async function probeStart(worker, clip, load, maxFrames) {
  if (!Number.isInteger(maxFrames) || maxFrames<1 || maxFrames>24 ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(clip?.name??'') || !clip.rows?.[0]) throw Error('invalid-start-probe');
  const first=clip.rows[0], jpeg=await load(first.file);
  if (createHash('sha256').update(jpeg).digest('hex')!==first.sha256) throw Error('clip-digest-mismatch');
  const stream=worker.openJourney({tone:clip.navigation.tone,
    seed:clip.navigation.selectedMarker?.map(n=>Math.round(n*100))});
  const decisions=[];
  for (let i=0;i<maxFrames;i++) {
    const result=await stream.decide(jpeg);
    decisions.push({kind:result.proposal.kind,totalMs:result.totalMs,cachedFrames:result.cachedFrames,
      projected:result.projected,reason:result.rejection});
    if (result.proposal.kind!=='wait'||i+1===maxFrames) break;
    if (!stream.acknowledge(result.proposal)) throw Error('invalid-observation-ack');
  }
  return {name:clip.name, replay:true, policy:'instant', staticFrame:true, gameInputs:0, decisions};
}

export async function replaySavedSegments({ manifest, root, directional = false, instant = false, startupFrames }) {
  const clips = JSON.parse((await readFile(manifest, 'utf8')).replace(/^\uFEFF/, ''));
  if (!Array.isArray(clips) || !clips.length || clips.length > 500) throw Error('invalid-manifest');
  const base = await realpath(root);
  async function load(file) {
    if (typeof file !== 'string' || !/^[a-zA-Z0-9_/-]+\.jpe?g$/i.test(file) || isAbsolute(file))
      throw Error('invalid-recording-path');
    const path = await realpath(resolve(base, file));
    const local = relative(base, path);
    if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep))
      throw Error('invalid-recording-path');
    return readFile(path);
  }
  if (startupFrames !== undefined && (directional || !Number.isInteger(startupFrames) ||
      startupFrames<1 || startupFrames>24)) throw Error('invalid-start-probe');
  const continuous = clips.every(clip => replayNavigation(clip?.navigation).inputMode === 'continuous');
  if (typeof instant !== 'boolean' || (instant && !startupFrames && (directional || !continuous)))
    throw Error('instant-replay-requires-exact-continuous-transitions');
  const motion = startupFrames ? undefined : await openMotionReader();
  let worker;
  try {
    worker = instant || startupFrames || !continuous ? await createReplayWorker() : await createLumineWorker();
    const results = [];
    for (const clip of clips) {
      if (startupFrames) {
        results.push(await probeStart(worker,clip,load,startupFrames));
        continue;
      }
      const r = await replaySegment(clip, {
        openJourney:instant ? worker.openJourney : undefined,
        decide: worker.navigate,
        compare: motion.compare,
        load,
        directional,
      });
      results.push(r);
    }
    return {
      replay: true,
      gameInputs: 0,
      model: worker.modelId,
      engine: worker.engine,
      loadMs: worker.loadMs,
      peakMiB: worker.peakMiB,
      results,
    };
  } finally {
    motion?.close();
    await worker?.close();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      manifest: { type: 'string' },
      root: { type: 'string' },
      directional: { type: 'boolean', default: false },
      instant: { type: 'boolean', default: false },
      'startup-frames': { type: 'string' },
    },
  });
  if (!values.manifest || !values.root) throw Error('expected --manifest and --root');
  const startupFrames = values['startup-frames'];
  console.log(JSON.stringify(await replaySavedSegments({...values,
    startupFrames:startupFrames===undefined?undefined:Number(startupFrames)})));
}
