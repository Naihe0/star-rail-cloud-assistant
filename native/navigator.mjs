import { setTimeout as delay } from 'node:timers/promises';
import { createFrameReader } from '../automation/observe-game.mjs';
import { inspectFieldFrame } from '../automation/field-vision.mjs';
import { inspectStoryFrame } from '../automation/story-vision.mjs';
import { resizeViewport } from '../automation/tab-observer.mjs';
import { hasInteractionKey, inspectInteractionFrame } from '../automation/interaction-vision.mjs';
import { makeUniverseCanvas } from '../automation/universe-room-vision.mjs';
import { goals, movement, targetHint } from './lumine/client.mjs';
import { better, latencyBudget, recoveryBudget } from './recovery.mjs';
import { runSessionExtension } from '../session.mjs';

const validId = id => typeof id === 'string' && id.trim().length > 0 && id.length <= 120;
const accepted = new Set(['activity','adventure','universe']);
const elapsed = (start, now) => Math.max(0,now()-start);
const handoff = reason => ({mode:'agent',reason});

function fieldVerified(image,canvas) {
  for (const width of [image.width, 960, 1080]) {
    if (width > image.width) continue;
    const rgba = width === image.width ? image : resizeViewport(image,width);
    const c = width === image.width ? canvas : makeUniverseCanvas(rgba);
    const field = inspectFieldFrame(rgba,c);
    const story = inspectStoryFrame(rgba,c,field);
    if (story && story.phase !== 'trackedMission' || field && field.kind !== 'field') return false;
    if (field?.kind === 'field' || story?.phase === 'trackedMission') return true;
  }
  return false;
}

// Authority comes from the caller's verified scene AND visual evidence. Neither
// the instruction supplied to the model nor its output can extend this scope.
export function readLandmark(frame, ui, intent) {
  const { observation, rgba } = frame;
  const scope = observation.navigation;
  if (observation.screenVerified !== true || scope?.sceneId !== intent.sceneId ||
      scope.kind !== intent.kind || !accepted.has(scope.kind) || scope.freeRoam !== true ||
      scope.reversible !== true || scope.costFree !== true) return handoff('unverified-scene');
  if (ui.status !== 'ready' || !ui.readOnly || ui.covered !== false ||
      ui.objects.some(o => ['modal_dialog','reward_overlay','power_quote','run_selector'].includes(o.kind))) {
    return handoff('unverified-or-covered');
  }
  const canvas = makeUniverseCanvas(rgba);
  if (!canvas) return handoff('invalid-viewport');
  const evidence = { id:scope.sceneId, kind:scope.kind, capturedAt:observation.capturedAt,
    width:observation.width, height:observation.height, distance:scope.distance,
    prompt:ui.hasKey || hasInteractionKey(canvas, .74), observation };
  if (scope.kind === 'universe') {
    const room = inspectInteractionFrame(rgba,canvas);
    if (evidence.prompt) {
      return room?.prompt === 'door' && !ui.trackerTone ? evidence : handoff('verify-interaction');
    }
    if (room?.kind !== 'interaction' || room.prompt || room.targets.length !== 1 ||
        room.targets[0].kind !== 'door' || ui.trackerTone) return handoff('uncertain-door');
    evidence.target = room.targets[0];
  } else {
    if (ui.trackerTone !== 'blue' || !fieldVerified(rgba,canvas)) return handoff('uncertain-objective');
    if (evidence.prompt) return scope.promptVerified === true ? evidence : handoff('verify-interaction');
    if (ui.markerCount !== 1) return handoff('uncertain-objective');
    const marker = ui.objects.find(o => o.kind === 'objective_marker');
    if (!marker || marker.score < .55) return handoff('uncertain-objective');
    const [x,y,u,v] = marker.box;
    evidence.target = {x:(x+u)/2,y:(y+v)/2};
    evidence.distance ??= marker.meters;
  }
  return evidence;
}

export function agrees(goal, candidate, view, turnVerified) {
  const action = movement(candidate);
  const x = view?.target?.x;
  if (!Number.isFinite(x) || x < .02 || x > .98 || view.prompt) return false;
  if (goal === 'align') return turnVerified === true && action?.kind === 'look' &&
    Math.abs(x-.5) >= .055 && Math.sign(x-.5) === Math.sign(action.dx);
  return (goal === 'landmark' || goal === 'approach') && action?.kind === 'walk' &&
    action.key === 'W' && Math.abs(x-.5) < .08;
}

function sameTarget(before, now) {
  return before.id === now.id && before.kind === now.kind &&
    before.width === now.width && before.height === now.height &&
    before.target && now.target && Math.abs(before.target.x-now.target.x) <= .025 &&
    Math.abs(before.target.y-now.target.y) <= .035 && !now.prompt &&
    before.capturedAt < now.capturedAt;
}

// One proposal, one fresh confirmation, at most one bounded motion, then one
// observed effect. Calling again on the same obstruction keeps the same budget.
export async function recoveryStep({mode,intent,read,ask,move,ledger,now=Date.now,active=()=>true}) {
  const {sessionId,cycleId,sceneId,kind,goal,timing={},signal} = intent;
  if (!['shadow','assist'].includes(mode) || ![sessionId,cycleId,sceneId].every(validId) ||
      !accepted.has(kind) || !goals.includes(goal) || (kind === 'universe') !== (goal === 'landmark')) {
    return handoff('unsupported-objective');
  }
  const key = JSON.stringify([sessionId,cycleId,sceneId]);
  const budget = ledger.status(key);
  const stats = { observations:0, calls:0, inputs:0, budget };
  const result = (reason, outcome='agent', props={}) => {
    // Re-running a model that can only wait, or that repeatedly contradicts
    // the verified landmark, must not create an unbounded zero-input loop.
    if (mode === 'assist' && outcome === 'agent' && stats.calls && !stats.inputs) {
      ledger.charge(key, false);
      if (ledger.status(key).exhausted) outcome = 'user';
    }
    if (outcome === 'user') ledger.pause();
    stats.budget = ledger.status(key);
    return {mode:outcome,reason,stats,...props};
  };
  const cancelled = () => !active() || signal?.aborted || ledger.status(key).paused;
  if (cancelled() || budget.exhausted) return result('manual-or-exhausted','user');
  const start = now();
  const timingAt = (ageMs,hold=0) => latencyBudget({ ...timing, ageMs,
    marginMs: Math.max(timing.marginMs ?? 100,hold+100),
    remainingMs:timing.remainingMs === undefined ? undefined : timing.remainingMs-elapsed(start,now) });
  const limit = timingAt(0);
  if (!limit.ok) return result(limit.reason,'user',{timing:limit});
  if (mode === 'assist' && intent.allowMovement !== true) return result('motion-not-authorized');
  const capture = async (phase, after, expected) => {
    if (cancelled()) return result('manual','user');
    const requested = now();
    const next = await read(phase);
    stats.observations++;
    stats.stagesMs ??= {};
    stats.stagesMs[phase] = elapsed(requested,now);
    if (next?.mode === 'stop') return result(next.reason,'stop');
    if (cancelled()) return result('manual','user');
    if (!next || next.mode) return result(next?.reason ?? 'no-observation');
    const age = now()-next.capturedAt;
    if (!Number.isSafeInteger(age) || age < 0 || age > 1250) return result('stale-frame');
    if (next.id !== sceneId || next.kind !== kind) return result('scene-changed');
    if (expected && (next.capturedAt <= after || next.width !== expected.width || next.height !== expected.height)) {
      return result('stale-' + phase, phase === 'feedback' ? 'user' : 'agent');
    }
    if (next.prompt) return result('interaction-ready','done');
    if (!next.target) return result('missing-target');
    return next;
  };
  const before = await capture('before');
  if (before.mode) return before;
  const response = await ask(before,goal);
  stats.calls++;
  stats.inferenceMs = response.totalMs;
  const action = movement(response.proposal);
  if (cancelled()) return result('manual','user');
  if (!action || action.kind === 'decline') return result('unsupported-proposal');
  const age = now()-before.capturedAt;
  if (!Number.isSafeInteger(age) || age < 0 || age > 1250) return result('stale-proposal');
  if (action.kind === 'wait') return result('wait-and-reobserve','agent',{readOnly:true,proposal:action});
  const review = {readOnly:true, proposal:action};
  if (!agrees(goal, action, before, true)) return result('direction-conflict','agent',review);
  const fresh = await capture('confirm', before.capturedAt, before);
  if (fresh.mode) return fresh;
  if (!sameTarget(before,fresh) || !agrees(goal,action,fresh,true)) return result('target-changed');
  const totalAge = now()-before.capturedAt;
  const remaining = timingAt(totalAge,action.ms);
  if (!remaining.ok) return result(remaining.reason,'user',{timing:remaining});
  if (totalAge > 1250 || totalAge < 0 || now()-fresh.capturedAt > 450) return result('stale-confirmation');
  if (cancelled()) return result('manual','user');
  if (mode === 'shadow') return result('shadow','agent',review);
  if (!agrees(goal,action,fresh,intent.turnVerified)) return result('unverified-turn','agent',review);
  ledger.charge(key);
  stats.inputs++;
  const sentAt = now();
  try {
    await move(action,fresh.observation);
  } catch {
    return result('unconfirmed-input','user');
  }
  const ended = now();
  stats.stagesMs.input = ended-sentAt;
  const after = await capture('feedback', ended, fresh);
  if (after.mode) {
    if (after.mode === 'done') {
      ledger.progress(key);
      stats.feedbackMs = elapsed(start,now);
      return result(after.reason,'done');
    }
    if (after.mode === 'stop' || after.mode === 'user') return after;
    return result('unconfirmed-feedback','user');
  }
  const progress = better(fresh,after,action);
  stats.feedbackMs = elapsed(start,now);
  if (progress) ledger.progress(key);
  const exhausted = ledger.status(key).exhausted;
  return result(progress ? 'progress' : 'no-progress', exhausted ? 'user' : 'agent', {progress});
}

export function createNativeNavigator({game,observe,move,mode,home,replay,startWorker,freeze,withMotionFrames}) {
  const ledger = recoveryBudget();
  let current, loading, closed = false, generation = 0;
  const controller = new AbortController();
  async function prepare() {
    if (closed) return {status:'closed'};
    if (!loading) loading = (async () => {
      try {
        const ui = await game.prepareUiDetector();
        if (ui.status !== 'ready') return {status:'unavailable',reason:'ui-required'};
        current = await startWorker({home,signal:controller.signal});
        if (closed) { await current.close(); return {status:'closed'}; }
        return {status:'ready', modelId:current.modelId, loadMs:current.loadMs, peakMiB:current.peakMiB};
      } catch {
        return {status:'unavailable',reason:'local-inference-unavailable'};
      }
    })();
    return loading;
  }
  function pause() { generation++; ledger.pause(); freeze(true); }
  async function close() {
    if (closed) return;
    closed = true;
    generation++;
    controller.abort();
    await loading;
    await current?.close();
  }
  async function run(options) {
    const intent = {...options, timing:{...options?.timing}};
    const ticket = generation;
    const active = () => !closed && generation === ticket;
    if (closed || intent.signal?.aborted) return handoff('inactive');
    if (ledger.status('session').paused) return {mode:'user',reason:'manual'};
    if (![intent.sessionId,intent.cycleId,intent.sceneId].every(validId) ||
        !accepted.has(intent.kind) || !goals.includes(intent.goal) ||
        (intent.kind === 'universe') !== (intent.goal === 'landmark') ||
        (mode === 'assist' && intent.allowMovement !== true)) return handoff('unsupported-objective');
    if (Object.keys(intent.timing).length && !current) {
      pause();
      return {mode:'user',reason:'cold-timed-task'};
    }
    const status = await prepare();
    if (status.status !== 'ready') return handoff(status.reason ?? status.status);
    if (!active()) return handoff('cancelled');
    const result = await runSessionExtension(game, ({readerOptions,inspectUiObjects,noteInput}) => withMotionFrames(async () => {
      const {sessionId,cycleId,signal} = intent;
      const opts = readerOptions({sessionId,cycleId,observe,afterInputAt:intent.afterInputAt});
      const readFrame = createFrameReader(opts);
      const read = async phase => {
        if (phase === 'feedback') await delay(160,undefined,{signal});
        if (!active()) return handoff('cancelled');
        const frame = await readFrame(1280);
        if (frame.mode !== 'fresh') return frame;
        if (!frame.observation.screenVerified || !active()) return handoff('unverified');
        const ui = await inspectUiObjects(frame.jpeg,frame.rgba);
        const view = readLandmark(frame,ui,intent);
        if (opts.record && !replay && active() && !signal?.aborted) {
          const { uiState } = await import('../automation/ui-signals.mjs');
          await opts.record({ jpeg:frame.jpeg,auth:'ready',
            reason:phase === 'feedback' ? 'action-result' : view.mode ? 'unfamiliar-ui' : 'screen-change',
            stateKey:JSON.stringify(['navigation',intent.kind,intent.goal,view.reason,uiState(ui)]) })
            .catch(error => console.warn(error.message));
        }
        return {...view,jpeg:frame.jpeg};
      };
      return recoveryStep({mode,ledger,intent,active,read,
        ask: (view, goal) => current.suggest(view.jpeg,goal,targetHint(view.target,view.width,view.height)),
        async move(action,observation) {
          if (!active() || signal?.aborted || (replay && action.kind === 'look')) throw Error('motion-locked');
          try { await move(action,observation); } finally { noteInput(); }
        },
      });
    })).catch(error => {
      if (/同一会话/.test(error.message)) throw error;
      return {mode:'user',reason:'native-recheck-required'};
    });
    if (result.mode === 'stop') await close();
    if (result.mode === 'user') pause();
    return result;
  }
  return Object.freeze({mode,prepare,run,pause,close,
    resume({userContinued}={}) {
      if (closed || userContinued !== true) throw Error('explicit-resume-required');
      generation++;
      ledger.resume();
      freeze(false);
    },
  });
}
