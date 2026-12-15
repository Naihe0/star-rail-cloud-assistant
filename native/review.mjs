// A short, explicitly reviewed segment. Capture, recognition and the daily
// planner must still agree on the fresh frame before every action.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { resizeViewport } from '../automation/tab-observer.mjs';
import { classifyGameFrame } from '../automation/observe-game.mjs';
import { createStageOperator } from './stage.mjs';
import { openNativeSession } from './client.mjs';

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
  }
  return false;
}

export function createReviewVerifier(metadata, reference, request, now = Date.now) {
  const { sessionId, cycleId, reviewId, flow } = request;
  if (!readable(sessionId) || !readable(cycleId) || !/^[a-f0-9]{24}$/.test(reviewId) ||
      metadata.reviewId !== reviewId || !['stage','claims','resume','scan','shadow'].includes(flow) ||
      !Number.isSafeInteger(metadata.capturedAt) || metadata.jpegWidth !== reference.width ||
      metadata.jpegHeight !== reference.height) throw Error('invalid-native-review');
  if (flow === 'resume' && (!['relic','calyx'].includes(request.family) || !readable(request.selectedStageId))) {
    throw Error('expected-approved-relic-or-calyx');
  }
  const readOnly = flow === 'scan' || flow === 'shadow';
  const target = request.navigation;
  if (flow === 'scan' && !scopes.includes(request.scope ?? 'all')) throw Error('unrecognized-scan-scope');
  if (flow === 'shadow' && (!readable(target?.sceneId) || !['adventure','activity','universe'].includes(target.kind) ||
      !['approach','align','landmark'].includes(target.goal) ||
      (target.kind === 'universe') !== (target.goal === 'landmark') || target.freeRoam !== true ||
      target.costFree !== true || target.reversible !== true || target.allowMovement !== undefined)) {
    throw Error('verified-free-navigation-required');
  }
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
    if (readOnly) return {sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true,readOnly:true,
      navigation:flow === 'shadow' ? {kind:target.kind,sceneId:target.sceneId,
        costFree:true,reversible:true,freeRoam:true} : undefined};
    const scope = flow === 'claims' ? 'daily' : flow === 'stage' ? 'stage' : 'battle';
    let view = await classifyGameFrame(image, { scope });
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
    return { sessionId, cycleId, auth:'ready', blocker:'none', screenVerified:true };
  };
}

async function loadReview(request, replay) {
  const name = replay ? 'replay' : 'preview';
  const metadata = JSON.parse(await readFile(new URL(name + '.json', root), 'utf8'));
  const jpeg = await readFile(new URL(name + '.jpg', root));
  if (metadata.replay !== replay || metadata.sha256 !== createHash('sha256').update(jpeg).digest('hex')) {
    throw Error('wrong-or-replaced-preview');
  }
  const reference = await decodeTrainingJpeg(jpeg);
  const verify = createReviewVerifier(metadata, reference, request);
  // Only one caller can consume this local review, including after a crash.
  const used = new URL('used/', root);
  await mkdir(used, { recursive:true });
  await writeFile(new URL(metadata.reviewId, used), '', { flag:'wx' });
  return verify;
}

export async function runReviewed(input, { replay = false } = {}) {
  if (typeof replay !== 'boolean') throw Error('invalid-replay-option');
  const request = structuredClone(input);
  const { flow, sessionId, cycleId } = request;
  const verify = await loadReview(request, replay);
  const date = new Intl.DateTimeFormat('sv-SE').format(new Date());
  const captureSession = date + '-native';
  const { game, tab, observe: capture, navigation } = await openNativeSession({
    verify, replay, nativeResize:true, captureSession,
    uiObjectAssist: replay && (['scan','shadow'].includes(flow) || request.guardUi === true) ? true : undefined,
    lumineMode: flow === 'shadow' ? (replay ? 'shadow' : undefined) : 'off',
  });
  async function observe(options) {
    // Up to three read-only polls for an animation. No ticket is available
    // until a positively recognized, expected page returns.
    let frame;
    for (let i = 0; i < 3; i++) {
      const preferredWidth = options?.preferredWidth === 1120 ? 1200 : 1120;
      frame = await capture(i === 1 ? { ...options, preferredWidth } : options);
      if (!frame.observation?.transition) break;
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
    if (flow === 'scan') {
      let review;
      const result = await game.scan({sessionId,cycleId,observe,scope:request.scope ?? 'all',
        maxFrames:1,reviewUi:true,uiObjectAssist:true,
        async onReview(jpeg, info) {
          const file = 'review-' + request.reviewId + '.jpg';
          await writeFile(new URL(file,root),jpeg,{flag:'wx'});
          review = {file,regions:info.regions.length,bytes:jpeg.length};
        },
      });
      return {...result,readOnly:true,review};
    }
    if (flow === 'shadow') {
      if (navigation?.mode !== 'shadow') return {mode:'agent',reason:'native-shadow-disabled'};
      const {kind,sceneId,goal} = request.navigation;
      return await navigation.run({kind,sceneId,goal,sessionId,cycleId});
    }
    if (flow === 'claims') {
      return await game.runDailyClaims({ ...options, allowSupply: request.allowSupply === true,
        checkAssignments: request.checkAssignments === true, supplyStatus: request.supplyStatus });
    }
    if (flow === 'resume') {
      const { selectedStageId, family } = request;
      return await game.runBattleResume({ ...options, selectedStageId, family, plan: { stageIds:[selectedStageId] } });
    }
    const advance = createStageOperator({ game, observe }, { sessionId, cycleId, plan: request.plan,
      guardUi:request.guardUi });
    return await advance(() => request.stage);
  } finally {
    tab.stop();
    await navigation?.close();
    await game.closeUiDetector();
    await game.closeDuDetector();
  }
}
