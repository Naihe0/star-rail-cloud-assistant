// Read-only handoff for a just-finished walk. Walking animations and camera
// easing often outlast key release. Never relax the next leg's initial check.
import { setTimeout as delay } from 'node:timers/promises';
import { edgeMatch, routeIcon, routeTone, dimHud, routePixels } from './route-hud.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';

const eligible = new Set([
  'corridor-complete',
  'corridor-motion',
  'clearance-finished',
  'route-limit',
  'interaction-visible',
  'lost-marker',
  'ambiguous-target',
  'blocked',
  'stalled',
  'near-marker',
]);
const binding = ['sessionId', 'cycleId', 'sceneId', 'kind', 'tone', 'width', 'height'];
const field = (v) =>
  v?.verified === true &&
  !v.mode &&
  typeof v.prompt === 'boolean' &&
  v.covered === false &&
  routeTone(v.kind, v.tone) &&
  v.costFree === true &&
  v.reversible === true &&
  v.freeRoam === true;
const pixels = (v) => routePixels(v.observation?.evidence?.navigation, v.jpeg) ?? decodeTrainingJpeg(v.jpeg);

// Require the same title, objective and account even while the camera moves.
// An interaction prompt may belong to another person after the final step.
export function unchangedTask(a, b, prompt, tone = 'blue') {
  if (!routeIcon(a, tone) || !routeIcon(b, tone) || dimHud(a) || dimHud(b)) return false;
  const match = (...r) => edgeMatch(a, b, ...r);
  return (
    match(20, 695, 81, 13) >= 0.86 &&
    match(52, 185, 113, 20) >= 0.84 &&
    match(51, 212, 151, 20) >= 0.8 &&
    (!prompt ||
      (match(727, 402, 14, 17) >= 0.94 && match(765, 393, 40, 29) >= 0.9 && match(808, 392, 185, 30) >= 0.92))
  );
}

export function settledField(a, b, prompt, tone = 'blue') {
  return (
    unchangedTask(a, b, prompt, tone) &&
    edgeMatch(a, b, 31, 38, 120, 120) >= 0.86 &&
    edgeMatch(a, b, 964, 31, 251, 24) >= 0.8
  );
}

// For a fresh review after manual positioning. Sample only the isolated
// viewport. An unstable last frame is still read-only, never an input permit.
export async function settledPreview({read,verify,tone='blue',wait=delay,signal,now=Date.now}){
  if (typeof read!=='function' || typeof verify!=='function' || !['blue','purple'].includes(tone))
    throw Error('invalid-preview-request');
  let previous, result, stamp=-1;
  for(let i=0;i<5;i++){
    if(i)await wait(185);
    signal?.throwIfAborted();
    const frame=await read({preferredWidth:1280,captureOnly:true});
    const t=frame?.state?.capturedAt;
    if (frame?.state?.replay!==false || (await verify(frame.state))!==true ||
        !Number.isSafeInteger(t) || t<=stamp || t>now() || now()-t>700)
      throw Error('unverified-preview');
    const image=await decodeTrainingJpeg(frame.screenshot);
    stamp=t;
    result={...frame,stable:false,observations:i+1};
    if(dimHud(image)||!routeIcon(image,tone))break;
    if(previous && settledField(previous,image,false,tone) &&
        edgeMatch(previous,image,362,111,531,143)>.72)return {...result,stable:true};
    previous=image;
  }
  return result;
}

// Separate from driveRoute: this code has no input transport. Extra reads
// count towards elapsed time and observations, never the movement budget.
export async function settleRouteEnd({
  result,
  initial,
  input,
  read,
  deadline,
  signal,
  now = Date.now,
  wait = delay,
}) {
  // The idle clock can expire just after a confirmed input. In that case
  // the only available frame still shows the position BEFORE the input.
  // Request one capture-only view, with no renewal of the movement budget.
  const missing = result?.stats?.controller === 'lumine' && result.mode === 'agent' &&
    result.reason === 'stalled' && initial?.capturedAt === input?.from && input?.from <= input?.ended;
  if (
    !eligible.has(result?.reason) ||
    !['agent', 'done'].includes(result.mode) ||
    !(['walk', 'stride', 'drive'].includes(input?.action?.kind) || (missing && input?.action?.kind === 'look')) ||
    !Number.isSafeInteger(input.ended) ||
    !field(initial) ||
    !Number.isSafeInteger(initial.capturedAt) ||
    (!missing && initial.capturedAt <= input.ended) ||
    initial.capturedAt - input.ended > 1250 ||
    !Number.isSafeInteger(deadline)
  )
    return result;
  const start = now();
  let extra = 0;
  function finish(reason, mode = 'agent') {
    const ms = now() - start;
    const stats = {
      ...result.stats,
      settleReads: extra,
      settleMs: ms,
      ...(missing && { terminalReadOnly:true }),
      elapsedMs: result.stats.elapsedMs + ms,
      observations: result.stats.observations + extra,
    };
    return reason ? { mode, reason, previousReason: result.reason, stats } : { ...result, stats };
  }
  try {
    const reference = await pixels(initial);
    let previous = reference, previousView = initial,
      stamp = initial.capturedAt;
    const atPrompt = result.mode === 'done' && result.reason === 'interaction-visible' && initial.prompt;
    for (let i = 0; i < (missing ? 1 : atPrompt ? 5 : 3); i++) {
      const ms = i === 0 ? Math.max(0, input.ended + 750 - now()) : 140;
      if (signal?.aborted) return finish('cancelled');
      if (now() + ms >= deadline) break;
      if (ms) await wait(ms);
      if (signal?.aborted) return finish('cancelled');
      if (now() >= deadline) break;
      const v = await read('settle', {});
      extra++;
      if (v?.mode === 'stop') return finish(v.reason, 'stop');
      if (signal?.aborted) return finish('cancelled');
      if (!field(v) || binding.some((k) => v[k] !== initial[k]) || v.prompt !== initial.prompt)
        return finish('field-changed');
      const t = v.capturedAt;
      if (!Number.isSafeInteger(t) || t <= Math.max(stamp,input.ended) || t > now() || now() - t > 500)
        return finish('stale-frame');
      const image = await pixels(v);
      if (!unchangedTask(reference, image, initial.prompt, initial.tone)) return finish('field-changed');
      if (missing) return finish();
      if (now() >= deadline) break;
      if (settledField(previous, image, initial.prompt, initial.tone)) return finish();
      // An animated waypoint can change the whole minimap while standing still.
      // Require the original and two subsequent views of one centred detector
      // target, the exact same F label and independent left/right world edges.
      // This only confirms the stop. It never authorizes an interaction.
      if (atPrompt && i > 0 && initial.score >= .75 && Math.abs(initial.x-.5) <= .07 &&
          [initial, previousView, v].every(m => m.source === 'detector' && !m.ambiguous && !m.bearingOnly &&
            m.score >= .6 && Math.abs(m.x-initial.x) < .008 && Math.abs(m.y-initial.y) < .012) &&
          unchangedTask(previous, image, true, initial.tone) &&
          edgeMatch(previous,image,964,31,251,24) >= .9 &&
          edgeMatch(previous,image,100,275,250,150) >= .9 &&
          edgeMatch(previous,image,795,267,235,111) >= .9) return finish();
      // The glowing ring under the player can dominate the minimap at the
      // endpoint. Require two *post-release* reads of the same close world
      // marker and two independent stationary scenery patches instead.
      if (result.mode === 'done' && result.reason === 'near-marker' && i > 0 &&
          !initial.prompt && Number.isInteger(initial.meters) && initial.meters <= 5 &&
          [previousView, v].every(m => m.source === 'detector' && !m.ambiguous && m.score >= .82 &&
            m.meters === initial.meters && Math.abs(m.x-initial.x) < .012 && Math.abs(m.y-initial.y) < .018) &&
          edgeMatch(previous,image,964,31,251,24) >= .86 &&
          edgeMatch(previous,image,100,275,250,150) >= .9 &&
          edgeMatch(previous,image,765,278,290,215) >= .9) return finish();
      previous = image;
      previousView = v;
      stamp = t;
    }
    return finish('unsettled-field');
  } catch {
    return finish(signal?.aborted ? 'cancelled' : 'observation-error');
  }
}
