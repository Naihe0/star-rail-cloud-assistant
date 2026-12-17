// Offline, event-level replay for historical reviewed legs. Recompute progress
// and action receipts; never synthesize missing screenshots, infer an action
// from a terminal reason, or open the game/model/Windows transport.
import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { dirname } from 'node:path';
import { observationDirectory } from '../observation-directory.mjs';
import { bindHandoffs, reviewKey } from '../travel-handoff.mjs';
import { createSegmentMemory } from './segment-state.mjs';
import { driveAction } from './continuous.mjs';
import { movement } from './client.mjs';
import { boundJourneyMotion, capSegmentHold, confirmSegmentMotion, createEndpointGuard, inferenceReserveMs } from './segment.mjs';

function check(ok, why) { if (!ok) throw Error('invalid-travel-trace-' + why); }
const integer = n => Number.isSafeInteger(n) && n >= 0;
const inc = (obj, key) => { obj[key] = (obj[key] ?? 0) + 1; };

export function auditHandoffTrace(detail, navigation) {
  const { events, result, trace } = detail;
  // A route rejected by the request validator never starts the controller.
  // Keep the refusal in the audit, without inventing a frame or a zero-time leg.
  if (Array.isArray(events) && !events.length && result?.reason === 'invalid-route') {
    check(isDeepStrictEqual(result, { mode:'agent', reason:'invalid-route' }) &&
      trace && trace === navigation && reviewKey(trace.reviewId) &&
      typeof trace.sceneId === 'string' && !!trace.sceneId.trim() &&
      !Object.hasOwn(trace, 'proof') && !Object.hasOwn(detail, 'preview') &&
      Object.keys(detail).every(key => ['events', 'result', 'trace'].includes(key)), 'refusal');
    return { rejected:true, reason:result.reason };
  }
  const stats = result?.stats;
  check(stats?.controller === 'lumine' && stats.inputMode === 'continuous' &&
    Array.isArray(events) && events.length && events.length <= 6000 && events[0]?.event === 'view' &&
    integer(stats.elapsedMs) && stats.elapsedMs < 240000, 'format');
  const start = events[0].at;
  const instant = stats.policy==='instant';
  // Older structured traces predate the explicit policy field.
  check(instant || stats.policy==='structured' || stats.policy===undefined, 'policy');
  const stallMs = navigation.stallMs ?? 15000;
  const timeoutMs = navigation.timeoutMs ?? 120000;
  check(integer(stallMs) && stallMs >= 3000 && stallMs <= 45000 &&
    integer(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 180000, 'budget');
  const memory = createSegmentMemory(start, stallMs, { inputMode:'continuous',
    stopDistance:navigation.stopDistance ?? 1, renewable:true, terrainAware:stats.terrainAware===true });
  const guard = createEndpointGuard(navigation);
  let endpoint, waitStreak=0, lastWait;
  const seen = new Map(), frames = new Map(), counts = {};
  const nearDeadline = [];
  let lastInput = -1, lastView, pending, checkedFeedback = 0;
  for (const event of events) {
    const { requestId:id, at, event:type } = event;
    check(integer(at), 'clock');
    if (type === 'view') {
      lastView = { ...event, capturedAt:at };
      frames.set(at, lastView);
      inc(counts, 'observations');
      // Settle shots are for review only. Older logs omitted distantCheck.
      // A single detected marker behind a prompt is only returned by the
      // distant branch of routeView. In replay this can veto a handoff,
      // never authorize input.
      if (event.phase !== 'settle') {
        if (event.reason || at <= lastInput || event.age > 500) {
          guard.reset();
          endpoint = undefined;
        } else {
          const inferred = !trace && navigation.ignoreDistantPrompts === true &&
            event.prompt && event.count === 1 && event.source === 'detector' && event.score >= .55;
          endpoint = guard.observe({ ...lastView, distantCheck:event.distantCheck ?? inferred });
        }
      }
      continue;
    }
    if (type === 'key-release' || type === 'sample-error') continue;
    check(typeof id === 'string' && id.length > 0, 'id');
    if (type === 'model-request') {
      check(!seen.has(id) && event.goal === 'segment' && !pending, 'request');
      check(event.policy===stats.policy,'policy-request');
      if (stats.policy==='structured') {
        const search = event.context?.phase === 'search';
        check(search ? event.target === undefined : Array.isArray(event.target) && event.target.length === 2 &&
          event.target.every(n => integer(n) && n <= 100), 'structured-target');
        check(event.history === 0 || (event.history === 1 && event.context?.phase === 'recover'), 'structured-history');
      }
      const v = frames.get(event.before?.capturedAt);
      check(v && !v.reason && event.context?.inputMode === 'continuous', 'request-frame');
      // Older logs store the passage in the inference context only.
      const before = { ...v, passage:v.passage ?? event.context.passage };
      const plan = memory.plan(before, at);
      const remaining = Math.min(memory.idleDeadline, start + timeoutMs) - at;
      seen.set(id,{request:event,remaining,before,plan});
      continue;
    }
    const item = seen.get(id);
    check(item, 'unknown-request');
    if (type === 'model-dispatched') {
      check(!item.dispatched && !item.decision && at >= item.request.at, 'dispatch');
      item.dispatched = true;
      inc(counts,'modelDispatched');
    } else if (type === 'model-return') {
      check(item.dispatched && !item.reply && !item.decision, 'return');
      if (instant) check(event.policy==='instant' && integer(event.cachedFrames) && event.cachedFrames<=23 &&
        typeof event.cold==='boolean' && !(event.cold && event.cachedFrames), 'instant-result');
      if (stats.policy==='structured') check(event.policy==='structured' && Number.isFinite(event.choiceScore) &&
        event.choiceScore >= 0 && event.choiceScore <= 1 && event.cachedFrames === undefined, 'structured-result');
      item.reply = event;
      inc(counts,'modelReturns');
    } else if (type === 'model-decision') {
      check(!item.decision && typeof event.accepted === 'boolean', 'decision');
      item.decision = event;
      if (!event.observedWait) waitStreak = 0;
      if (event.accepted) {
        check(item.reply && event.action && !item.reply.rejection, 'unconfirmed-decision');
        const after = frames.get(event.confirm?.capturedAt);
        const proposal = movement(item.reply.proposal) ?? driveAction(item.reply.proposal);
        check(after && !after.reason && proposal && after.capturedAt > item.before.capturedAt,
          'missing-confirmation');
        const phase = item.request.context.phase;
        const selected = instant ? boundJourneyMotion(proposal,item.before,navigation.stopDistance) :
          memory.calibrate(proposal,item.before,phase);
        const confirmed = instant ? boundJourneyMotion(selected,after,navigation.stopDistance) :
          confirmSegmentMotion(memory,proposal,selected,after,phase);
        const calibrated = capSegmentHold(confirmed,Math.min(memory.idleDeadline,start + timeoutMs) - at);
        check(isDeepStrictEqual(calibrated,event.action),'calibrated-motion');
        inc(counts,'calibrated');
        if (item.plan.context.phase === phase) inc(counts,'matchingPhase');
        inc(counts, 'modelAccepted');
      } else {
        if (event.observedWait) {
          check(instant && event.reason==='wait' && item.reply?.proposal?.kind==='wait' && !item.reply.rejection,
            'invalid-wait');
          waitStreak++;
          lastWait=id;
        } else if (item.reply) memory.reject(item.reply.proposal,event.reason);
        if (item.dispatched && item.remaining < inferenceReserveMs && event.reason === 'inference-timeout')
          nearDeadline.push(item.remaining);
      }
    } else if (type === 'model-idle-reset') {
      check(instant && item.decision?.observedWait && lastWait===id && waitStreak>=6 &&
        event.meters>=8 && item.before?.meters===event.meters && !item.before.prompt &&
        !item.before.ambiguous && (counts.idleResets??0)<2,'invalid-idle-reset');
      inc(counts,'idleResets');
      waitStreak = 0;
    } else if (type === 'input') {
      check(!pending && !item.input && item.decision?.accepted && event.source === 'model' &&
        ['drive','look','walk'].includes(event.action?.kind) && isDeepStrictEqual(event.action,item.decision.action) &&
        event.from === item.decision.confirm?.capturedAt && !frames.get(event.from)?.reason &&
        frames.has(event.from) && event.from > lastInput && event.sent >= event.from && event.ended >= event.sent,
        'action-receipt');
      item.input = event;
      lastInput = event.ended;
      pending = id;
      inc(counts,'modelInputs');
    } else if (type === 'model-feedback') {
      check(pending === id && item.input && !item.feedback && item.input.from === event.before?.capturedAt, 'feedback');
      item.feedback = true;
      pending = undefined;
      if (event.after) {
        const after = frames.get(event.after.capturedAt);
        check(after && !after.reason && after.capturedAt > lastInput, 'feedback-frame');
        const effect = memory.feedback(frames.get(item.input.from), item.input.action, after, event.px, at,event.scroll);
        check(effect.mapMotion===event.mapMotion,'map-motion');
        check(effect.progress === event.progress && effect.best === event.best &&
          effect.moved === event.moved && effect.aligned === event.aligned, 'progress');
        checkedFeedback++;
      } else check(!!event.outcome, 'missing-outcome');
    } else if (type === 'model-input-withheld' || type === 'model-input-uncertain') {
      check(item.decision?.accepted && !item.input && !item.withheld, 'withheld');
      item.withheld = true;
    } else check(false, 'unknown-event');
  }
  check(!pending && [...seen.values()].every(r => r.decision && (!r.decision.accepted || r.input || r.withheld)), 'unfinished');
  for (const key of ['modelDispatched','modelReturns','modelAccepted','modelInputs','observations'])
    check((counts[key] ?? 0) === stats[key], 'count-' + key);
  check(stats.inputs === stats.modelInputs && stats.suggestions === seen.size, 'model-only');
  check((stats.idleResets??0)===(counts.idleResets??0),'idle-resets');
  return {counts, checkedFeedback, nearDeadline, lastInput, lastView, endpoint, elapsedMs:stats.elapsedMs};
}

async function readLocal(root, name) {
  const target = await realpath(new URL(name,root));
  check(dirname(target) === await realpath(root), 'file');
  return readFile(target);
}

export async function loadHandoffReplay(name) {
  const root = observationDirectory(name);
  const text = (await readLocal(root,'navigation.jsonl')).toString('utf8').trim();
  const rows = text.split(/\r?\n/).map(line=>JSON.parse(line));
  const seen = new Set();
  check(rows.length > 0 && rows.length <= 2000,'length');
  for (const row of rows) {
    check(row.mode === 'live' && reviewKey(row.routeId) && !seen.has(row.routeId) &&
      typeof row.sceneId === 'string' && !!row.sceneId.trim() && row.sceneId.length <= 120 &&
      row.log === 'travel-' + row.routeId + '.json' &&
      (!row.proof || row.proof === 'travel-' + row.routeId + '.jpg'), 'manifest');
    seen.add(row.routeId);
  }
  async function play(index, {host, realtime = false, signal} = {}) {
    check(integer(index) && index < rows.length && typeof realtime === 'boolean','selection');
    const row = rows[index];
    const id = row.routeId;
    const detail = JSON.parse((await readLocal(root,row.log)).toString('utf8'));
    let navigation = detail.trace;
    if (navigation) check(navigation.reviewId === id && !!navigation.proof === !!row.proof,'trace-binding');
    else {
      check(/^[a-zA-Z0-9_-]{1,64}$/.test(row.sceneId), 'legacy-name');
      const leg = JSON.parse((await readLocal(root,row.sceneId+'.json')).toString('utf8'));
      check(leg.flow === 'travel' && leg.reviewId === id, 'legacy-binding');
      navigation = leg.navigation;
    }
    check(navigation?.sceneId === row.sceneId && isDeepStrictEqual(detail.result,row.result), 'binding');
    const audit = auditHandoffTrace(detail,navigation);
    if (audit.rejected) {
      check(!Object.hasOwn(row,'proof'), 'refusal-proof');
      return { rejected:true, scene:row.sceneId, observed:audit.reason, index };
    }
    const result = structuredClone(detail.result);
    let digestChecked = false;
    if (row.proof) {
      check(audit.lastView.at > audit.lastInput, 'pre-input-proof');
      const jpeg = await readLocal(root,row.proof);
      const sha256 = createHash('sha256').update(jpeg).digest('hex');
      for (const proof of [detail.trace?.proof,detail.preview].filter(Boolean)) {
        check(proof.sha256 === sha256 && proof.capturedAt === audit.lastView.at, 'proof');
        digestChecked = true;
      }
      result.review = {file:row.proof, sha256};
    }
    // No movement followed the unanswered final request in these clips. Test
    // today's reserve against the observed idle budget, without inventing a
    // new model return or a post-timeout view.
    if (result.reason === 'inference-timeout' && audit.nearDeadline.length === 1) {
      result.mode = 'agent';
      result.reason = 'stalled';
      result.stats.stallReason = 'inference-budget';
    }
    if (['stale-frame','frozen-feedback'].includes(result.reason) && result.mode === 'agent') {
      // The old capture stopped here. The next valid frame is unknowable.
      result.reason = 'recording-ended';
      delete result.review;
    }
    if (result.mode === 'done' && ['near-marker','interaction-visible'].includes(result.reason) &&
        audit.endpoint?.stop !== result.reason) {
      result.mode = 'agent';
      result.reason = 'recording-ended';
      result.stats.stallReason = audit.endpoint?.retry ?? 'unconfirmed-endpoint';
    }
    let sent = 0, images = 0, summary, seenEvents = 0;
    const sink = {
      write(value) { sent++; summary = value; host?.write(value); },
      async emitImage(jpeg) { images++; if (host) await host.emitImage(jpeg); },
    };
    const runner = {
      async run() {
        const base = performance.now();
        const start = detail.events[0].at;
        for (const event of detail.events) {
          signal?.throwIfAborted();
          if (realtime) {
            const left = Math.min(audit.elapsedMs,event.at-start) - (performance.now()-base);
            if (left>0) await delay(left,undefined,{signal});
          }
          check(sent === 0 && images === 0,'premature-emission');
          seenEvents++;
        }
        if (realtime) {
          const left = audit.elapsedMs - (performance.now()-base);
          if (left>0) await delay(left,undefined,{signal});
        }
        return result;
      },
      async close() {},
    };
    const channel = bindHandoffs({runner,root,replay:true});
    try { await channel.run({flow:'travel',reviewId:id},sink); }
    finally { await channel.close(); }
    check(sent===1 && images<=1 && !summary.next,'emissions');
    const incomplete = summary.frame === 'blank' || summary.reason === 'recording-ended';
    return { scene:row.sceneId, observed:row.result.reason, terminal:summary, incomplete, seenEvents, sent, images,
      digestChecked, ...audit.counts, checkedFeedback:audit.checkedFeedback, nearDeadline:audit.nearDeadline,
      elapsedMs:audit.elapsedMs };
  }
  return Object.freeze({ length:rows.length, play });
}

export async function replayHandoffs(name) {
  const replay = await loadHandoffReplay(name);
  const legs = [], rejected = [];
  for (let i=0;i<replay.length;i++) {
    const row = await replay.play(i);
    (row.rejected ? rejected : legs).push(row);
  }
  const sums = {}, states = {};
  for (const leg of legs) {
    for (const key of ['seenEvents','sent','images','observations','checkedFeedback','calibrated','matchingPhase',
        'modelDispatched','modelReturns','modelAccepted','modelInputs'])
      sums[key]=(sums[key]??0)+(leg[key]??0);
    inc(states,leg.terminal.state);
  }
  return { replay:true, level:'events', gameInputs:0, modelCalls:0, count:legs.length, states, sums, legs, rejected };
}

if (import.meta.main) {
  const [arg,name,...extra] = process.argv.slice(2);
  if (arg!=='--observation' || !name || extra.length)
    throw Error('node native/lumine/handoff-replay.mjs --observation <name>');
  console.log(JSON.stringify(await replayHandoffs(name)));
}
