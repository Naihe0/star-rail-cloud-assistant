// Paired, single-decision diagnostics. Never advance a recorded route after
// a counterfactual input. No native session, input adapter or credentials.
import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { createReplayWorker } from './client.mjs';
import { driveReplaySegment } from './segment.mjs';

export const inputModes = ['pulse', 'native', 'continuous'];

export async function inspectDecision({ signals, navigation, jpeg, inputMode, decide }) {
  if (!inputModes.includes(inputMode)) throw Error('invalid-input-mode');
  let time = 100, reads = 0, phase, reply, chosen, refusal;
  const ids = {sessionId:'offline', cycleId:'offline'};
  const result = await driveReplaySegment({
    intent: {controller:'lumine', ...navigation, ...ids, inputMode, signal:undefined, limit:1},
    now: () => time,
    wait: ms => {time += ms;},
    read: async name => {
      if (++reads > 2 || (reads === 2 && name !== 'model-confirm'))
        return {mode:'agent', reason:'single-observation'};
      const capturedAt = time;
      time += 50;
      return {...signals, ...ids, capturedAt, jpeg};
    },
    decide: async (...args) => {
      if (reply) throw Error('duplicate-proposal');
      phase = args[1].phase;
      reply = await decide(...args);
      time += reply.totalMs;
      return reply;
    },
    record: e => {if(e.event === 'model-decision') refusal = e.reason;},
    move: a => {chosen = a; return {active:false, renewed:false};},
    compare: () => {throw Error('unobserved-feedback');},
  });
  if (result.mode === 'stop') throw Error(result.reason);
  return {phase, inputMode, proposed:reply?.proposal, ms:reply?.totalMs, chosen,
    rejected:chosen ? undefined : refusal ?? result.reason, simulatedConfirmation:!!chosen};
}

export function summarizeDecisions(rows) {
  const totals = {};
  for (const mode of inputModes) {
    const entries = rows.map(r=>r.outputs[mode]);
    const valid = entries.filter(a=>a.chosen);
    const times = entries.map(a=>a.ms).filter(Number.isFinite).sort((a,b)=>a-b);
    const quantile = p => times[Math.ceil(p*times.length)-1] ?? null;
    const rejections = {};
    for (const entry of entries) if (!entry.chosen) {
      const key = entry.rejected;
      rejections[key] = (rejections[key] ?? 0)+1;
    }
    totals[mode] = {observations:rows.length, calls:times.length, p50:quantile(.5), p95:quantile(.95),
      modelMs:times.reduce((a,b)=>a+b,0), accepted:valid.length,
      walkTurn:valid.filter(a=>a.chosen.kind==='drive' && a.chosen.dx!==0).length,
      rejections};
  }
  return totals;
}

export async function compareInputs({root, manifest, worker, onRow}) {
  const dir = await realpath(root);
  const clips = JSON.parse((await readFile(manifest,'utf8')).replace(/^\uFEFF/,''));
  if (!Array.isArray(clips) || !clips.length || clips.length > 1200) throw Error('invalid-manifest');
  const rows = [];
  for (const clip of clips) {
    const samples = clip.rows?.filter(r=>r.action) ?? [clip];
    for (const {file, signals, sha256} of samples) {
      if (typeof file !== 'string' || !/^[a-zA-Z0-9_/-]+\.jpe?g$/i.test(file) ||
          isAbsolute(file) || rows.length >= 20000) throw Error('invalid-recording-path');
      const path = await realpath(resolve(dir, file));
      const rel = relative(dir,path);
      if (isAbsolute(rel) || rel.startsWith('..'+sep) || rel === '..') throw Error('invalid-recording-path');
      const jpeg = await readFile(path);
      if (createHash('sha256').update(jpeg).digest('hex') !== sha256) throw Error('clip-digest-mismatch');
      const outputs = {};
      // Alternate presentation order to distribute warm-up and cache effects.
      for (let i=0; i<inputModes.length; i++) {
        const mode = inputModes[(rows.length+i)%inputModes.length];
        outputs[mode] = await inspectDecision({signals, jpeg, navigation:clip.navigation,
          inputMode:mode, decide:worker.navigate});
      }
      const result = {file,sha256,outputs};
      rows.push(result);
      await onRow?.(result);
    }
  }
  return {offline:true, singleFrame:true, model:worker.modelId, engine:worker.engine,
    loadMs:worker.loadMs, summary:summarizeDecisions(rows), rows};
}

if (import.meta.main) {
  const {values} = parseArgs({options:{root:{type:'string'}, manifest:{type:'string'}}});
  if (!values.root || !values.manifest) throw Error('expected --root and --manifest');
  const worker = await createReplayWorker();
  try { console.log(JSON.stringify(await compareInputs({...values,worker}))); }
  finally { await worker.close(); }
}
