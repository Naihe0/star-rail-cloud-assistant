// A short, explicitly reviewed segment. Capture, recognition and the daily
// planner must still agree on the fresh frame before every action.
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { resizeViewport } from '../automation/tab-observer.mjs';
import { classifyGameFrame } from '../automation/observe-game.mjs';
import { validCurrencyResultScope } from '../automation/currency.mjs';
import { createNativePreparation } from './currency-prep.mjs';
import { createStageOperator } from './stage.mjs';
import { openNativeSession, readNativeFeatures } from './client.mjs';
import { liveNavigation } from './lumine-toggle.mjs';
import { createRouteVerifier } from './route-hud.mjs';
import { createTravelSession, travelSessionEnded } from './travel-session.mjs';

const root = new URL('../.local/native/', import.meta.url);
const bindingFields = ['parent', 'session', 'pid', 'epoch', 'replay', 'width', 'height'];
const readable = text => typeof text === 'string' && !!text.trim();
const scopes = ['all','daily','stage','story','interaction','field','activity','weekly','battle','strategy','duResult'];

// A changed digit or a checked box can disappear in a thumbnail. Compare
// the original JPEG pixels inside the control and cost/team regions as well.
export function matchesDetails(reference, current, regions) {
  const { width, height, data } = reference;
  if (width !== current.width || height !== current.height || !regions?.length) return false;
  for (const r of regions) {
    const left = Math.max(0, r.left), top = Math.max(0, r.top);
    const right = Math.min(width, r.left + r.width), bottom = Math.min(height, r.top + r.height);
    if (![left, top, right, bottom].every(Number.isSafeInteger) || right <= left || bottom <= top) return false;
    for (let y = top; y < bottom; y += 8) {
      for (let x = left; x < right; x += 8) {
        let diff = 0;
        for (let j = y; j < Math.min(y + 8, bottom); j++) {
          for (let k = x; k < Math.min(x + 8, right); k++) {
            const off = (j * width + k) * 4;
            const delta = Math.abs(data[off] - current.data[off]) + Math.abs(data[off+1] - current.data[off+1]) +
              Math.abs(data[off+2] - current.data[off+2]);
            if (delta > 180 && ++diff >= 6) return false;
          }
        }
      }
    }
  }
  return true;
}

// Compare the reviewed preview to the initial live frame, including every
// small tile around the resource quote, team or control on a spending step.
export function matchesPreview(reference, current, strict) {
  const width = 384;
  const a = resizeViewport(reference, width), b = resizeViewport(current, width);
  if (a.height !== b.height || a.height < 100) return false;
  let total = 0, changed = 0;
  for (let y = 0; y < a.height; y += 12) {
    for (let x = 0; x < width; x += 16) {
      let sum = 0, n = 0;
      for (let j = y; j < Math.min(a.height, y + 12); j++) {
        for (let k = x; k < x + 16; k++) {
          const idx = (j * width + k) * 4;
          const delta = Math.abs(a.data[idx] - b.data[idx]) + Math.abs(a.data[idx+1] - b.data[idx+1]) +
            Math.abs(a.data[idx+2] - b.data[idx+2]);
          if (delta > 90) changed++;
          sum += delta;
          n++;
        }
      }
      if (strict && sum > 3 * 10 * n) return false;
      total += sum;
    }
  }
  const area = width * a.height;
  return total < 3 * area * (strict ? 3 : 14) && changed < area * (strict ? .02 : .16);
}

function accepts(view, request, first) {
  if (view.assist) return false;
  switch (request.flow) {
    case 'claims':
      return view.kind === 'training' || (view.kind === 'assignments' && request.checkAssignments === true) ||
        (view.kind === 'supply' && request.allowSupply === true && (!first || view.phase === 'claimable')) ||
        (!first && view.kind === 'itemsObtained');
    case 'stage':
      return first && ['stageSetup','party'].includes(view.kind);
    case 'resume':
      return (view.kind === 'battleResult' && view.victory === true && view.family === request.family) ||
        (!first && view.kind === 'stageSetup' && view.stageKind === request.family);
    case 'currency':
      if (view.kind==='currencyNotice' && view.phase==='outcome-animation' && view.readOnly)
        return request.currency.resumeAt===undefined;
      if (view.kind === 'currencyBattle' || (view.kind === 'battle' && view.autoBattle)) {
        return request.currency.resumeAt === undefined;
      }
      if (request.currency.finalNode) {
        return (view.kind === 'currencyResult' && (!first || view.phase === (request.currency.resumeAt ?? 'victory'))) ||
          (!first && (view.kind === 'currencyHub' || request.currency.runMode === 'standard' &&
            view.kind === 'currencyNotice' && view.phase === 'promotion'));
      }
      return (view.kind === 'battleResult' && view.victory === true && view.family === 'currency') ||
        (!first && (['preparation','currencyNotice'].includes(view.kind) && view.family === 'currency' ||
          view.kind === 'strategy' && view.choiceKind === 'investment'));
  }
  return false;
}

// Bind the handoff to the same verified task even when a new process opens
// the next leg. The caller still chooses a new route and reviews the image.
function travelScope(request) {
  const { sessionId, cycleId, navigation } = request;
  const fields = [sessionId, cycleId, navigation?.kind, navigation?.sceneId];
  if (navigation?.tone === 'purple') fields.push(navigation.tone);
  if (!fields.every(readable)) throw Error('invalid-travel-scope');
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export function createReviewVerifier(metadata, reference, request, now = Date.now) {
  const { sessionId, cycleId, reviewId, flow } = request;
  if (!readable(sessionId) || !readable(cycleId) || !/^[a-f0-9]{24}$/.test(reviewId) ||
      metadata.reviewId !== reviewId || !['stage','claims','resume','scan','travel','currency','currency-prep'].includes(flow) ||
      !Number.isSafeInteger(metadata.capturedAt) || metadata.jpegWidth !== reference.width ||
      metadata.jpegHeight !== reference.height) throw Error('invalid-native-review');
  if (flow === 'resume' && (!['relic','calyx'].includes(request.family) || !readable(request.selectedStageId))) {
    throw Error('expected-approved-relic-or-calyx');
  }
  if (flow === 'currency' && !validCurrencyResultScope(request.currency)) throw Error('invalid-currency-review');
  if (flow === 'currency-prep') return createNativePreparation(metadata,reference,request,matchesPreview,now);
  if (flow === 'travel') {
    if ((request.fromTravel !== undefined || metadata.travelScope !== undefined) &&
        metadata.travelScope !== travelScope(request)) {
      throw Error('different-travel-scope');
    }
    return createRouteVerifier(metadata, reference, request, matchesPreview, now);
  }
  const readOnly = flow === 'scan';
  if (flow === 'scan' && !scopes.includes(request.scope ?? 'all')) throw Error('unrecognized-scan-scope');
  let first = true, stopped = false;
  return async (info, jpeg) => {
    const age = now() - metadata.capturedAt;
    if (stopped || !Number.isSafeInteger(age) || age < 0 || age > 180_000 ||
        bindingFields.some(key => info[key] !== metadata[key])) {
      stopped = true;
      throw Error('stale-or-different-native-review');
    }
    const image = await decodeTrainingJpeg(jpeg);
    if ((first || readOnly) && !matchesPreview(reference, image, flow === 'stage')) {
      stopped = true;
      throw Error('native-review-screen-changed');
    }
    // Manual preview review binds the exact visible page, even if no rule
    // knows its name yet. A read-only verifier never issues an input ticket.
    if (readOnly) return {sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true,readOnly:true};
    const scope = flow === 'claims' ? 'daily' : flow === 'stage' ? 'stage' : 'battle';
    let view = await classifyGameFrame(image, { scope });
    if (flow === 'currency' && !first && view.kind === 'unknown') {
      view = await classifyGameFrame(image, { scope: 'strategy' });
    }
    if (flow === 'resume' && !first && view.kind === 'unknown') {
      view = await classifyGameFrame(image, { scope: 'stage' });
    }
    if (!accepts(view, request, first)) {
      const transition = !first && view.kind === 'unknown';
      stopped = !transition;
      return { auth:'unknown', blocker:'unknown', screenVerified:false, transition };
    }
    if (flow === 'stage') {
      const at = request.stage?.at;
      if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isSafeInteger) ||
          !matchesDetails(reference, image, [...view.reviewRegions,
            { left: at[0] - 36, top: at[1] - 18, width: 72, height: 36 }])) {
        stopped = true;
        throw Error('native-review-details-changed');
      }
    }
    first = false;
    if (flow === 'currency' && !['battleResult','currencyResult'].includes(view.kind)) {
      return {sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true,readOnly:true};
    }
    return { sessionId, cycleId, auth:'ready', blocker:'none', screenVerified:true };
  };
}

// The final verified field frame may be reviewed directly for the next
// segment. Never refresh its age, carry over intent or create a new ticket.
export function travelPreview(state, jpeg, request, reviewId = randomBytes(12).toString('hex')) {
  if (
    request?.flow !== 'travel' ||
    state?.replay !== false ||
    !Number.isSafeInteger(state.capturedAt) ||
    state.jpegWidth !== 1280 ||
    state.jpegHeight !== 720 ||
    !Buffer.isBuffer(jpeg) ||
    !/^[a-f0-9]{24}$/.test(reviewId)
  )
    return;
  const keys = [...bindingFields, 'capturedAt', 'jpegWidth', 'jpegHeight'];
  return {
    ...Object.fromEntries(keys.map((k) => [k, state[k]])),
    reviewId,
    travelScope: travelScope(request),
    sha256: createHash('sha256').update(jpeg).digest('hex'),
  };
}

async function loadReview(request, replay, reviewRoot = root) {
  const resume = request.fromTravel;
  if (
    resume !== undefined &&
    (replay || request.flow !== 'travel' || typeof resume !== 'string' || !/^[a-f0-9]{24}$/.test(resume))
  )
    throw Error('invalid-travel-preview');
  const name = resume ? 'travel-' + resume : replay ? 'replay' : 'preview';
  const data = JSON.parse(await readFile(new URL(name + '.json', reviewRoot), 'utf8'));
  const metadata = resume ? data.preview : data;
  if (!metadata) throw Error('unverified-travel-preview');
  const jpeg = await readFile(new URL(name + '.jpg', reviewRoot));
  if (metadata.replay !== replay || metadata.sha256 !== createHash('sha256').update(jpeg).digest('hex')) {
    throw Error('wrong-or-replaced-preview');
  }
  const reference = await decodeTrainingJpeg(jpeg);
  const verify = createReviewVerifier(metadata, reference, request);
  // Only one caller can consume this local review, including after a crash.
  const used = new URL('used/', root);
  await mkdir(used, { recursive: true });
  await writeFile(new URL(metadata.reviewId, used), '', { flag: 'wx' });
  return verify;
}

// A timeout can occur between sending input and observing the first new
// frame. In that case the last JPEG still shows the pre-input position.
export function canReviewTravelFrame(result, events, capturedAt) {
  if (
    travelSessionEnded(result) ||
    !Number.isSafeInteger(capturedAt) ||
    ['stale-frame', 'frozen-feedback', 'expired-evidence', 'cancelled'].includes(result.reason)
  )
    return false;
  const lastInput = events.findLast((event) => event.event === 'input');
  return !lastInput || capturedAt > lastInput.ended;
}

async function reviewedLeg(request, travel, signal, reviewRoot = root, observationLog, watch) {
  const { sessionId, cycleId } = request;
  const events = [];
  const modelFrames = new Map();
  watch?.start();
  let last, preview, capturedAt;
  const result = await travel({
    intent: { ...request.navigation, sessionId, cycleId, signal },
    settlePreview: request.navigation.settlePreview !== false,
    async record(event) {
      events.push(event);
      if (event.event === 'input') watch?.input(event.action);
      if (observationLog && (event.requestId || event.event === 'model-skipped'))
        await logObservation('lumine.jsonl', event);
    },
    modelFrame: observationLog && ((requestId, phase, jpeg) => {
      const file = 'lumine-' + requestId + '-' + phase + '.jpg';
      modelFrames.set(file, jpeg);
      return file;
    }),
    onFrame: (jpeg, at, state, view) => {
      if (view) watch?.frame(jpeg, view);
      last = jpeg;
      preview = state;
      capturedAt = at;
    },
  });
  const name = 'travel-' + request.reviewId;
  async function logObservation(file, row) {
    await appendFile(new URL(file, observationLog), JSON.stringify({
      ...row, at: new Date(row.at ?? Date.now()).toISOString(), sceneId: request.navigation.sceneId,
      mode: 'live', task: request.task, routeId: request.reviewId,
    }) + '\n');
  }
  const reviewable = last && canReviewTravelFrame(result, events, capturedAt);
  const settled = !result.stats?.terminalReadOnly &&
    !['field-changed', 'interaction-changed', 'unsettled-field'].includes(result.reason);
  preview =
    reviewable && settled && preview?.capturedAt === capturedAt
      ? travelPreview(preview, last, request)
      : undefined;
  const sha256 = reviewable ? (preview?.sha256 ?? createHash('sha256').update(last).digest('hex')) : undefined;
  // In-memory submissions have no request file. Persist only replay inputs,
  // never a reusable copy of the authorization or the full request.
  const { sceneId, stallMs, timeoutMs, stopDistance, ignoreDistantPrompts } = request.navigation;
  const trace = observationLog && {
    sceneId, reviewId:request.reviewId, stallMs, timeoutMs, stopDistance, ignoreDistantPrompts,
    proof:reviewable ? { sha256, capturedAt } : undefined,
  };
  await writeFile(new URL(name + '.json', reviewRoot), JSON.stringify({ events, result, preview, trace }), { flag: 'wx' });
  if (reviewable) await writeFile(new URL(name + '.jpg', reviewRoot), last, { flag: 'wx' });
  await Promise.all([...modelFrames].map(([file, jpeg]) => writeFile(new URL(file, observationLog), jpeg, { flag: 'wx' })));
  if (observationLog) await logObservation('navigation.jsonl', { result, log: name + '.json',
    ...(reviewable ? { proof: name + '.jpg' } : {}) });
  if (!reviewable) return result;
  return {
    ...result,
    review: {
      file: name + '.jpg',
      log: name + '.json',
      sha256,
      ...(preview ? { next: { fromTravel: request.reviewId, reviewId: preview.reviewId } } : {}),
    },
  };
}

export async function openReviewedTravel({ sessionId, cycleId, reviewRoot = root, observationLog, captureTraining, watch, requireTakeover = false }) {
  const takeover = (await readNativeFeatures()).lumineTakeover === true;
  if (requireTakeover && !takeover) throw Error('lumine-takeover-disabled');
  return createTravelSession({
    sessionId,
    cycleId,
    load: (request) => {
      request.navigation = liveNavigation(request.navigation, takeover);
      return loadReview(request, false, reviewRoot);
    },
    execute: (request, travel, signal) => reviewedLeg(request, travel, signal, reviewRoot, observationLog, watch),
    open: (verify) =>
      openNativeSession({
        verify,
        nativeResize: true,
        routeAssist: true,
        uiObjectAssist: true,
        expectedTakeover: takeover,
        captureTraining,
      }),
  });
}

export async function runReviewed(input, { replay = false, reviewRoot = root, observationLog } = {}) {
  if (typeof replay !== 'boolean') throw Error('invalid-replay-option');
  const request = structuredClone(input);
  const { flow, sessionId, cycleId } = request;
  if (observationLog && (flow !== 'travel' || replay)) throw Error('expected-live-travel-observation');
  const takeover = flow==='travel' && !replay && (await readNativeFeatures()).lumineTakeover === true;
  if (flow==='travel') request.navigation = liveNavigation(request.navigation, takeover);
  const verify = await loadReview(request, replay, reviewRoot);
  const date = new Intl.DateTimeFormat('sv-SE').format(new Date());
  const captureSession = date + '-native';
  const moving = flow === 'travel';
  const { game, tab, observe: capture, travel, routeModel } = await openNativeSession({
    verify, replay, nativeResize:true, captureSession, routeAssist:moving,
    captureTraining: observationLog ? false : undefined,
    uiObjectAssist: moving || replay && (flow === 'scan' || request.guardUi === true) ? true : undefined,
    expectedTakeover: takeover,
  });
  async function observe(options) {
    // During a cut-in the verifier withholds the input ticket. Only a fresh
    // match can end this bounded, read-only wait.
    let frame;
    const standardFinal = flow === 'currency' && request.currency.finalNode && request.currency.runMode === 'standard';
    const polls = standardFinal ? 32 : flow === 'currency' ? 16 : 3;
    for (let i = 0; i < polls; i++) {
      const preferredWidth = options?.preferredWidth === 1120 ? 1200 : 1120;
      frame = await capture(i === 1 ? { ...options, preferredWidth } : options);
      if (!frame.observation?.transition) break;
      if (flow === 'currency') await delay(420);
    }
    return frame;
  }
  async function onReceipt({ source, family, jade, capturedAt }, jpeg) {
    if (replay) return;
    const dir = new URL('../receipts/' + captureSession + '/', root);
    await mkdir(dir, { recursive:true });
    const file = [source ?? family ?? 'result', jade ?? 'items', capturedAt].join('-') + '.jpg';
    await writeFile(new URL(file, dir), jpeg, { flag:'wx' });
  }
  const options = { sessionId, cycleId, observe, onReceipt };
  try {
    if (flow==='currency-prep') return await verify.run({game,tab,capture,onReceipt});
    if (moving) {
      await routeModel?.prepare();
      return await reviewedLeg(request, travel, undefined, reviewRoot, observationLog);
    }
    if (flow === 'scan') {
      let review;
      const result = await game.scan({sessionId,cycleId,observe,scope:request.scope ?? 'all',
        strategy:request.strategy,maxFrames:1,reviewUi:true,uiObjectAssist:true,
        async onReview(jpeg, info) {
          const file = 'review-' + request.reviewId + '.jpg';
          await writeFile(new URL(file,root),jpeg,{flag:'wx'});
          review = {file,regions:info.regions.length,bytes:jpeg.length};
        },
      });
      return {...result,readOnly:true,review};
    }
    if (flow === 'claims') {
      return await game.runDailyClaims({ ...options, allowSupply: request.allowSupply === true,
        checkAssignments: request.checkAssignments === true, supplyStatus: request.supplyStatus });
    }
    if (flow === 'resume') {
      const { selectedStageId, family } = request;
      return await game.runBattleResume({ ...options, selectedStageId, family, plan: { stageIds:[selectedStageId] } });
    }
    if (flow === 'currency') {
      const battle = { ...options, currency:request.currency, family:'currency', intervalMs:700, timeoutMs:165_000 };
      return request.currency.finalNode
        ? await game.runCurrencyResults(battle) : await game.runBattleResume(battle);
    }
    const advance = createStageOperator({ game, observe }, { sessionId, cycleId, plan: request.plan,
      guardUi:request.guardUi });
    return await advance(() => request.stage);
  } finally {
    const cleanup = await Promise.allSettled([
      Promise.resolve().then(() => tab.stop()), routeModel?.close(),
      game.closeUiDetector(), game.closeDuDetector(),
    ]);
    const failed = cleanup.find((entry) => entry.status === 'rejected');
    if (failed) throw failed.reason;
  }
}
