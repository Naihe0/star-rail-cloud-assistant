import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { makeUniverseCanvas } from '../automation/universe-room-vision.mjs';
import { hasInteractionKey } from '../automation/interaction-vision.mjs';
import { distanceCaption } from '../automation/marker-distance.mjs';
import { runSessionExtension } from '../session.mjs';
import { readMinimap, angularError } from '../automation/minimap-heading.mjs';
import { routePixels, routeIcon, routeTone, dimHud } from './route-hud.mjs';
import { createLandmarkTracker } from '../automation/route-landmark.mjs';
import { driveRoute } from './route.mjs';
import { driveLumineSegment, segmentTimeout, validSegment } from './lumine/segment.mjs';
import { findCompanionMarker, companionBearing } from './lumine/companion-marker.mjs';
import { blueContinuity } from './lumine/blue-marker.mjs';
import { passageHint } from './lumine/terrain.mjs';
import { mapTexture } from './lumine/map-motion.mjs';
import { openMotionReader } from './route-motion.mjs';
import { settleRouteEnd } from './route-settle.mjs';

const blocked = new Set(['modal_dialog', 'power_quote', 'run_selector', 'reward_overlay', 'power_counter']);
const review = (reason) => ({ mode: 'agent', reason });
const exactHeader = (q) =>
  q.identityScore >= 0.87 &&
  q.titleScore >= 0.84 &&
  (q.taskScore >= 0.82 || (q.sameText === true && q.taskScore >= 0.72));

// A scene-bound host must verify the task header, identity and free movement
// separately. Coordinates from an older screenshot cannot grant authority.
export function routeView(state, jpeg, image, ui, guide = {}) {
  const e = state.evidence;
  if (['expired', 'captcha', 'remoteLogin'].includes(e?.auth)) return { mode: 'stop', reason: e.auth };
  if (e?.readOnly === true && e.blocker === 'dimmed') return { mode: 'waiting', reason: 'dimmed' };
  const q = e?.navigation;
  if (
    !e ||
    e.auth !== 'ready' ||
    e.screenVerified !== true ||
    e.readOnly === true ||
    e.blocker !== 'none' ||
    !q ||
    q.field !== true ||
    !routeTone(q.kind, q.tone) ||
    ui?.status !== 'ready' ||
    !ui.readOnly ||
    ui.covered !== false ||
    !Array.isArray(ui.objects) ||
    ui.objects.some((x) => blocked.has(x.kind))
  )
    return review('unverified-field');
  const canvas = makeUniverseCanvas(image);
  if (!canvas || image.width !== state.jpegWidth || image.height !== state.jpegHeight)
    return review('invalid-viewport');
  if (image.width === 1280 && image.height === 720 && dimHud(image)) return review('dimmed');
  const view = {
    sessionId: e.sessionId,
    cycleId: e.cycleId,
    sceneId: q.sceneId,
    kind: q.kind,
    costFree: q.costFree,
    reversible: q.reversible,
    freeRoam: q.freeRoam,
    covered: false,
    verified: true,
    width: state.width,
    height: state.height,
    observation: state,
    capturedAt: state.capturedAt,
    jpeg,
    allowGreenDetour: q.allowGreenDetour === true,
    allowStride: q.allowStride === true,
    tone: q.tone,
    prompt: ui.hasKey || hasInteractionKey(canvas, 0.74),
  };
  if (ui.trackerTone === 'gold' || (['blue', 'purple'].includes(ui.trackerTone) && ui.trackerTone !== q.tone))
    return review('unexpected-tracker');
  if (guide.segment) {
    // A missing marker may justify a short camera search, never a blind
    // walk. A weak or rival detection must not become a search licence.
    if (!(q.identityScore > .8 && q.titleScore > .77 && q.taskScore > .67 &&
        routeIcon(image, q.tone) && (ui.trackerTone === q.tone || (ui.matchedTaskHeader && exactHeader(q)))))
      return review('unverified-segment-header');
    const checkedText = q.tone==='blue' && !q.selectedMarker && ui.trackerTone===undefined &&
      ui.matchedTaskHeader===true && q.sameText===true;
    view.searchable = (ui.trackerTone === q.tone || checkedText) && ui.markerCount === 0 &&
      !ui.objects.some(o => o.kind === 'objective_marker') && !view.prompt && exactHeader(q);
  }
  if (guide.corridor || guide.sweep) {
    if (view.prompt) return view;
    // A changing background sometimes drops only the tracker box. During
    // the short reviewed prefix require the exact title, subgoal, account
    // and original tracker icon instead. Never override a conflicting tone.
    const headerOnly =
      ui.trackerTone === undefined &&
      exactHeader(q) &&
      routeIcon(image, q.tone) &&
      !ui.objects.some((o) => o.kind === 'mission_tracker');
    if (
      (ui.trackerTone !== q.tone && !headerOnly) ||
      q.identityScore < 0.8 ||
      q.titleScore < 0.67 ||
      q.taskScore < 0.56 ||
      ![q.identityScore, q.titleScore, q.taskScore].every(Number.isFinite) ||
      !Number.isInteger(guide.sweep ? q.sweep : q.corridorSteps)
    ) {
      return review(guide.sweep ? 'unverified-sweep' : 'unverified-corridor');
    }
    if (guide.sweep) {
      const marks = ui.objects.filter((o) => o.kind === 'objective_marker');
      const marker = marks[0];
      const x = marker && (marker.box[0] + marker.box[2]) / 2;
      const acquired = marker?.score >= 0.66 && Math.abs(x - 0.5) < 0.24;
      return {
        ...view,
        sweep: q.sweep,
        ambiguous: (!guide.survey && marks.length > 1) || ui.markerCount !== marks.length,
        acquired,
        allowStride: false,
      };
    }
    return { ...view, corridorSteps: q.corridorSteps, map: readMinimap(image), allowStride: false };
  }
  if (view.prompt && guide.via !== 'pin' && guide.via !== 'clearance') {
    const target = ui.objects.find((o) => o.kind === 'objective_marker');
    // A local conversation may be on the path to a faraway objective.
    // Movement only, no F, and never stride past a contact.
    const departing = q.initialPrompt === true && q.selectedMarker !== undefined;
    if (
      q.ignoreDistantPrompts !== true ||
      q.via ||
      guide.via ||
      (ui.markerCount !== 1 && !departing) ||
      ui.trackerTone !== q.tone ||
      (!(target?.score >= 0.55) && !departing)
    )
      return view;
    view.allowStride = false;
    view.distantCheck = true;
    view.initialPrompt = q.initialPrompt === true;
  }
  if (guide.via === 'clearance') {
    // The visible cue is used only to keep the same objective in sight.
    // The operator specified the direction, never infer it from a rim pin.
    const pin = q.pin;
    if (view.prompt) {
      // A world marker may be obscured by the avatar. Only a confirmed
      // same-name bystander and a separate, still-distant reviewed pin can
      // authorize the previously selected short step away from this prompt.
      if (
        !guide.clearing ||
        q.initialPrompt !== true ||
        q.ignoreDistantPrompts !== true ||
        q.passNearPrompt !== true ||
        ui.trackerTone !== q.tone ||
        !pin?.bearingOnly ||
        !(
          q.identityScore > 0.82 &&
          q.titleScore > 0.8 &&
          q.taskScore > 0.72 &&
          pin.score >= 0.87 &&
          Math.hypot(pin.x, pin.y) >= 23
        )
      )
        return view;
      view.initialPrompt = true;
      view.distantCheck = true;
      view.allowStride = false;
    }
    if (!pin?.bearingOnly || !(pin.score >= 0.82) || !(q.titleScore > 0.7 && q.identityScore > 0.76))
      return { ...view, ambiguous: true };
    return {
      ...view,
      x: (pin.x + 93) / 1280,
      y: (pin.y + 101) / 720,
      via: 'clearance',
      score: pin.score,
      radius: Math.hypot(pin.x, pin.y),
      bearingError: (Math.atan2(pin.y, pin.x) * 180) / Math.PI,
      map: { pin },
    };
  }
  if (guide.via === 'bearing') {
    if (view.prompt) return view;
    const pin = q.pin;
    const map = readMinimap(image, pin);
    if (!pin?.bearingOnly || pin.score < 0.82 || !Number.isFinite(map?.heading)) {
      return { ...view, ambiguous: true };
    }
    const bearingError = angularError((Math.atan2(pin.y, pin.x) * 180) / Math.PI, map.heading);
    return {
      ...view,
      x: 0.5 + Math.max(-0.37, Math.min(0.37, bearingError / 106)),
      y: 0.5,
      score: pin.score,
      via: 'bearing',
      radius: Math.hypot(pin.x, pin.y),
      bearingError,
      map: { ...map, pin },
    };
  }
  if (guide.via === 'pin') {
    if (q.pin?.bearingOnly) return review('bearing-only');
    const map = readMinimap(image, q.pin);
    if (!Number.isFinite(map?.heading) || !q.pin || !guide.offset || !(q.pin.score >= 0.76)) {
      return { ...view, ambiguous: true };
    }
    if (view.prompt) {
      // A reviewed task pin can stay visible when the 3D marker is off screen.
      if (
        !q.pinIsGoal ||
        !q.ignoreDistantPrompts ||
        !(q.pin.score >= 0.84) ||
        !(q.identityScore > 0.8 && q.titleScore > 0.77) ||
        Math.hypot(q.pin.x, q.pin.y) < 31
      )
        return view;
      view.distantCheck = true;
      view.farPin = true;
      view.allowStride = false;
    }
    const x = q.pin.x + guide.offset[0],
      y = q.pin.y + guide.offset[1],
      radius = Math.hypot(x, y);
    const bearingError = angularError((Math.atan2(y, x) * 180) / Math.PI, map.heading);
    return {
      ...view,
      x: 0.5 + Math.max(-0.37, Math.min(0.37, bearingError / 106)),
      y: 0.5,
      score: q.pin.score,
      via: 'pin',
      radius,
      bearingError,
      map: { ...map, pin: q.pin },
    };
  }
  if (q.via === 'green' || (guide.via === 'green' && q.allowGreenDetour === true)) {
    const map = readMinimap(image);
    if (ui.trackerTone !== 'blue' || !map?.green || !Number.isFinite(map.heading)) return view;
    const { bearing, radius } = map.green;
    const bearingError = angularError(bearing, map.heading);
    return {
      ...view,
      x: 0.5 + Math.max(-0.37, Math.min(0.37, bearingError / 106)),
      y: 0.5,
      score: 0.9,
      via: 'green',
      radius,
      bearingError,
      map,
    };
  }
  const marks = ui.objects.filter((o) => o.kind === 'objective_marker');
  // A glowing object can trigger a weak second box. Require one strong marker
  // with a validated distance, and no other plausible candidate.
  const detector = marks.find((o) => o.score >= 0.55);
  if (ui.markerCount !== marks.length) return review('inconsistent-markers');
  if (guide.segment && q.tone==='blue' && !view.prompt && marks.length===1 &&
      (!detector || ui.matchedTaskHeader===true) && exactHeader(q) &&
      (q.selectedMarker===undefined || guide.lock)) {
    const recovery = blueContinuity(image,marks,{
      lock:guide.lock, prior:guide.prior, weakHeader:ui.matchedTaskHeader===true,
      verifiedText:q.sameText===true || (q.identityScore>=.9 && q.titleScore>=.88 && q.taskScore>=.82),
    });
    if (recovery) return {...view,...recovery,map:readMinimap(image)};
  }
  if (guide.segment && q.tone === 'purple' && !marks.length && !view.prompt &&
      (ui.trackerTone === 'purple' || ui.matchedTaskHeader) && exactHeader(q)) {
    const star = findCompanionMarker(image);
    if (star?.ambiguous) return { ...view, ambiguous:true, searchable:false };
    if (star) {
      const lock = guide.lock;
      if (q.selectedMarker !== undefined && (!lock || Math.abs(star.x-lock.x) >= lock.dx ||
          Math.abs(star.y-lock.y) >= lock.dy || Math.abs(star.meters-lock.meters)>4))
        return { ...view, ambiguous:true, searchable:false };
      return { ...view, searchable:false, source:lock ? 'selected' : 'companion-caption',
        x:star.x, y:star.y, score:star.correlation, meters:star.meters,
        starCaption:true, allowStride:false, map:readMinimap(image) };
    }
    if (q.selectedMarker && guide.lock) {
      const mark = companionBearing(image, guide.lock);
      if (mark) return { ...view, x:mark.x, y:mark.y, score:mark.correlation,
        searchable:false, bearingOnly:true, allowStride:false, source:'selected', map:readMinimap(image) };
    }
  }
  if (q.selectedMarker !== undefined) {
    // Multi-target tasks need a reviewed seed. Never replace a target just
    // because another detection on the far side is more confident.
    const lock = guide.lock;
    const bound =
      ui.matchedTaskHeader === true &&
      [undefined, q.tone].includes(ui.trackerTone) &&
      exactHeader(q) &&
      routeIcon(image, q.tone);
    if (!lock || (ui.trackerTone !== q.tone && !bound)) return { ...view, ambiguous: true };
    const near = marks
      .map((m) => ({
        score: m.score,
        meters: m.meters,
        x: (m.box[0] + m.box[2]) / 2,
        y: (m.box[1] + m.box[3]) / 2,
      }))
      .filter((m) => Math.abs(m.x - lock.x) < lock.dx && Math.abs(m.y - lock.y) < lock.dy);
    const eligible = (o) => (bound ? o.score >= 0.73 && Number.isInteger(o.meters) : o.score >= 0.55);
    let primary = near.find(eligible);
    if (q.tone === 'purple' && exactHeader(q) && routeIcon(image, q.tone) && !marks.length && !view.prompt) {
      // The detector can omit a companion star. Match the reviewed star in
      // its local window and corroborate it with the live distance caption.
      const matched = q.selectedTemplate?.(image);
      if (matched?.correlation >= 0.90 && Math.abs(matched.x - lock.x) < Math.min(lock.dx, lock.confirmed ? 0.12 : 0.05) &&
          Math.abs(matched.y - lock.y) < Math.min(lock.dy, 0.07)) {
        const meters = distanceCaption(image, matched.x * image.width, matched.y * image.height, canvas.scale)?.meters;
        if (Number.isInteger(meters) && (!Number.isInteger(lock.meters) || Math.abs(lock.meters - meters) <= 4)) return {
          ...view, x:matched.x, y:matched.y, meters, score:matched.correlation,
          map:readMinimap(image), allowStride:false, source:'selected', templateOnly:true,
        };
      }
      return { ...view, ambiguous: true };
    }
    // Similar bearings are common on multi-objective quests. Require an
    // independently readable, clearly separated distance on every rival.
    // Never choose by score or "nearest objective" alone.
    if (near.length > 1 && Number.isInteger(lock.meters)) {
      const plausible = near.filter(
        (o) =>
          o.score >= 0.73 &&
          Number.isInteger(o.meters) &&
          Math.abs(o.meters - lock.meters) <= 3 &&
          Math.abs(o.x - lock.x) < 0.1 &&
          Math.abs(o.y - lock.y) < 0.07
      );
      const target = plausible[0];
      if (
        plausible.length === 1 &&
        near.every(
          (o) =>
            o === target ||
            (Number.isInteger(o.meters) &&
              Math.abs(o.meters - lock.meters) >= 16 &&
              Math.abs(o.x - target.x) > 0.045)
        )
      ) {
        return { ...view, ...target, map: readMinimap(image), allowStride: false, source: 'selected' };
      }
    }
    // On a luminous background require both a readable caption and a
    // unique high correlation to the reviewed seed to recover a weak box.
    if (!primary && !bound && near.length === 1 && near[0].score >= 0.2 && Number.isInteger(near[0].meters)) {
      const m = q.selectedTemplate?.(image);
      if (m?.correlation >= 0.91 && Math.abs(m.x - near[0].x) < 0.008 && Math.abs(m.y - near[0].y) < 0.013) {
        primary = { ...near[0], score: Math.min(1, m.correlation), corroborated: true };
      }
    }
    if (
      !primary &&
      !view.prompt &&
      !bound &&
      (marks.length === 0 || ((lock.detected || guide.clearing) && near.length === 1 && marks.length === 1))
    ) {
      // A companion can hide the caption and thwart the detector. Only a
      // unique match to the operator's own marker may bridge that gap.
      const m = q.selectedTemplate?.(image);
      const floor = near.length ? (lock.detected ? 0.91 : 0.96) : 0.88;
      if (
        m?.correlation >= floor &&
        (!near.length || Math.hypot(m.x - near[0].x, m.y - near[0].y) < 0.014) &&
        Math.abs(m.x - lock.x) < Math.min(lock.dx, 0.065) &&
        Math.abs(m.y - lock.y) < Math.min(lock.dy, 0.07)
      ) {
        const meters = distanceCaption(image, m.x * image.width, m.y * image.height, canvas.scale)?.meters;
        return {
          ...view,
          x: m.x,
          y: m.y,
          score: Math.min(1, m.correlation),
          meters,
          map: readMinimap(image),
          allowStride: false,
          source: 'selected',
          templateOnly: true,
        };
      }
    }
    if (!primary) return { ...view, ambiguous: true };
    if (
      near.length !== 1 &&
      !(
        lock.confirmed &&
        primary.score >= 0.8 &&
        Math.abs(primary.x - lock.x) < 0.025 &&
        Math.abs(primary.y - lock.y) < 0.06 &&
        near.every((o) => o === primary || (o.score < 0.32 && o.meters == null))
      )
    )
      return { ...view, ambiguous: true };
    return { ...view, ...primary, map: readMinimap(image), allowStride: false, source: 'selected' };
  }
  if (
    marks.length > 1 &&
    !(
      detector?.score >= 0.78 &&
      Number.isInteger(detector.meters) &&
      marks.every((m) => m === detector || (m.score < 0.32 && m.meters == null))
    )
  )
    return { ...view, ambiguous: true };
  if (ui.matchedTaskHeader === true) {
    const prior = guide.prior;
    if (
      !prior ||
      view.prompt ||
      !exactHeader(q) ||
      !routeIcon(image, q.tone) ||
      ![undefined, q.tone].includes(ui.trackerTone) ||
      marks.length !== 1 ||
      !(detector?.score >= 0.82) ||
      !Number.isInteger(detector.meters)
    )
      return view;
    const [l, t, r, b] = detector.box,
      x = (l + r) / 2,
      y = (t + b) / 2;
    const diff = prior.meters - detector.meters;
    if (!(Math.abs(prior.x - x) < 0.035 && Math.abs(prior.y - y) < 0.05 && diff >= 0 && diff <= 3))
      return view;
    return {
      ...view,
      x,
      y,
      score: detector.score,
      meters: detector.meters,
      allowStride: false,
      source: 'continued',
      map: readMinimap(image),
    };
  }
  if (detector && ui.trackerTone === q.tone && detector.score >= 0.55) {
    const [x, y, u, v] = detector.box;
    return {
      ...view,
      x: (x + u) / 2,
      y: (y + v) / 2,
      score: detector.score,
      meters: detector.meters,
      map: readMinimap(image),
      source: 'detector',
    };
  }
  // Optional independent match against an explicitly reviewed landmark.
  const m = q.template ?? guide.template;
  if (
    m?.correlation >= 0.84 &&
    m.x > 0.18 &&
    m.x < 0.82 &&
    m.y > 0.14 &&
    m.y < 0.73 &&
    (!detector || Math.abs((detector.box[0] + detector.box[2]) / 2 - m.x) < 0.018)
  ) {
    const meters = distanceCaption(image, m.x * image.width, m.y * image.height, canvas.scale)?.meters;
    return {
      ...view,
      x: m.x,
      y: m.y,
      score: m.correlation,
      meters,
      map: readMinimap(image),
      source: 'template',
      allowStride: false,
    };
  }
  return view;
}

export function makeRouteRunner({ game, tab, motion, home, segment }) {
  return async function travel({ intent, advise, record, modelFrame, onFrame, settlePreview = false } = {}) {
    const autonomous = intent?.controller === 'lumine';
    if (intent?.controller !== undefined && !autonomous) return review('unknown-controller');
    if (advise !== undefined) return review('adviser-disabled');
    if (segment && !autonomous) return review('takeover-required');
    if (autonomous) {
      if (intent.inputMode !== 'continuous') return review('continuous-takeover-only');
      if (!validSegment(intent)) return review('invalid-route');
      if (!segment) return review('segment-disabled');
      if (intent.signal?.aborted) return { mode:'stop', reason:'cancelled' };
      const ready = await segment.prepare();
      if (intent.signal?.aborted) return { mode:'stop', reason:'cancelled' };
      if (ready?.status !== 'ready' || typeof segment.decide !== 'function' ||
          ready.policy !== 'structured') return review('model-unavailable');
    }
    const model = await game.prepareUiDetector();
    if (model.status !== 'ready') return review('ui-required');
    let flow;
    try {
      flow = await openMotionReader({ home });
    } catch {
      return review('motion-unavailable');
    }
    const perceive = createRouteObserver();
    const sampled = new Set();
    try {
      return await runSessionExtension(game, ({ inspectUiObjects, noteInput }) =>
        motion.withMotionFrames(async () => {
          let latest, lastInput;
          const read = async (phase, guide) => {
            const { state, screenshot } = await tab.getAXStateAndScreenshot({
              preferredWidth: 1280,
              captureOnly: phase === 'settle',
            });
            const frameAt = Date.now();
            const { view: v, ui } = await perceive(state, screenshot, guide, inspectUiObjects);
            const observedAt = Date.now();
            if (v.mode === 'stop') {
              await record?.({ event:'view', phase, at:state.capturedAt, reason:v.reason, stopped:true });
              return v;
            }
            if (onFrame)
              await onFrame(
                Buffer.from(screenshot),
                state.capturedAt,
                v.verified && !v.mode ? state : undefined,
                v.verified && !v.mode ? v : undefined
              );
            if (record)
              await record({
                event: 'view',
                phase,
                at: state.capturedAt,
                x: v.x,
                y: v.y,
                prompt: v.prompt,
                initialPrompt: v.initialPrompt,
                distantCheck: v.distantCheck,
                ambiguous: v.ambiguous,
                bystander: v.bystander,
                searchable: v.searchable,
                bearingOnly: v.bearingOnly,
                blueEvidence: v.blueEvidence,
                probePoint: v.probePoint,
                starCaption: v.starCaption,
                passage: v.passage,
                corroborated: v.corroborated,
                templateOnly: v.templateOnly,
                meters: v.meters,
                score: v.score,
                reason: v.reason,
                age: Date.now() - state.capturedAt,
                tone: ui?.trackerTone,
                count: ui?.markerCount,
                map: v.map,
                source: v.source,
                via: v.via,
                captureMs: state.captureMs,
                verifyMs: frameAt - state.capturedAt - state.captureMs,
                visionMs: observedAt - frameAt,
              });
            if (game.record && v.verified) {
              const key = [
                intent.sceneId,
                guide.via ?? 'direct',
                v.prompt ? 'key' : (v.source ?? 'other'),
                ['stuck', 'model-confirm'].includes(phase) ? 'blocked' : 'normal',
                v.meters >= 14 ? 'far' : 'near',
              ].join('/');
              if (!sampled.has(key)) {
                sampled.add(key);
                try {
                  await game.record({
                    jpeg: screenshot,
                    auth: 'ready',
                    stateKey: key,
                    reason: v.prompt ? 'action-result' : !v.score ? 'unfamiliar-ui' : 'screen-change',
                  });
                } catch {
                  if (record) await record({ event: 'sample-error', at: state.capturedAt });
                }
              }
            }
            latest = v;
            return v;
          };
          const deadline = Date.now() + (intent.timeoutMs ?? (autonomous ? segmentTimeout : 60000));
          const drive = autonomous ? driveLumineSegment : driveRoute;
          const result = await drive({
            intent,
            read,
            decide: autonomous ? segment.decide : undefined,
            compare: flow.compare,
            modelFrame,
            brake: autonomous && motion.brake ? () => motion.brake() : undefined,
            record: (event) => {
              if (event.event === 'input') lastInput = event;
              return record?.(event);
            },
            move: async (action, v) => {
              try {
                return await motion.move(action, v.observation);
              } finally {
                noteInput();
              }
            },
          });
          if (settlePreview !== true || !onFrame) return result;
          return settleRouteEnd({
            result,
            initial: latest,
            input: lastInput,
            read,
            deadline,
            signal: intent.signal,
          });
        })
      );
    } finally {
      flow.close();
    }
  };
}

// One tracker per run. It is seeded only by a single high-confidence world
// mark with independently verified HUD and identity. Never learn a map pin.
export function createRouteObserver(now = Date.now) {
  let find,
    lock,
    prior,
    lastCapture = -1;
  return async (state, screenshot, guide = {}, inspectUiObjects) => {
    const e = state?.evidence,
      q = e?.navigation;
    if (!state) return { view: review('unverified-field') };
    if (!q || e.auth !== 'ready' || e.blocker !== 'none' || e.readOnly || !e.screenVerified) {
      find = prior = undefined;
      return { view: routeView(state, screenshot) };
    }
    const image = routePixels(q, screenshot) ?? (await decodeTrainingJpeg(screenshot));
    const checkedIcon = routeTone(q.kind, q.tone) && q.titleScore > 0.77 && q.identityScore > 0.8 && routeIcon(image, q.tone);
    const delta = state.capturedAt - prior?.capturedAt;
    const continuous = prior && delta > 0 && delta < 1600 && !guide.corridor && !guide.sweep && !guide.via;
    const matchedTaskHeader = checkedIcon && (!!q.selectedMarker || !!continuous ||
      (guide.segment && q.sameText === true)) && exactHeader(q);
    if (continuous) guide = { ...guide, prior };
    const ui = await inspectUiObjects(screenshot, image, {
      segmentHeader: guide.segment === true && checkedIcon && exactHeader(q),
      checkedBlue: checkedIcon && q.tone === 'blue', checkedCompanion: checkedIcon && q.tone === 'purple', matchedTaskHeader,
    });
    if (q.selectedMarker && checkedIcon) {
      const [x, y] = q.selectedMarker;
      guide = { ...guide, lock: lock ?? { x, y, dx: 0.037, dy: 0.049 } };
    }
    let view = routeView(state, screenshot, image, ui, guide);
    const age = now() - state.capturedAt;
    // Do not move a tracking window or learn a landmark from a frame
    // which the controller will reject as stale.
    if (
      !Number.isSafeInteger(state.capturedAt) ||
      state.capturedAt <= lastCapture ||
      !(age >= 0 && age <= 500)
    )
      return { view, ui };
    lastCapture = state.capturedAt;
    if (
      (view.source === 'detector' || ['caption','rebound'].includes(view.blueEvidence)) &&
      !view.prompt &&
      !view.ambiguous &&
      (view.score >= 0.82 || ['caption','rebound'].includes(view.blueEvidence)) &&
      Number.isInteger(view.meters) &&
      view.meters >= 8 && !q.selectedMarker
    ) {
      prior = { x: view.x, y: view.y, meters: view.meters, capturedAt: state.capturedAt };
    } else if (
      (view.source !== 'continued' && view.verified && view.x !== undefined &&
        !(guide.segment && view.source==='detector' && continuous && view.meters==null &&
          Math.abs(view.x-prior.x)<.035 && Math.abs(view.y-prior.y)<.04)) ||
      view.prompt ||
      view.mode ||
      view.ambiguous
    ) {
      prior = undefined;
    }
    if (view.source === 'selected' && (!view.prompt || view.initialPrompt)) {
      lock = {
        x: view.x,
        y: view.y,
        meters: view.meters,
        dx: 0.14,
        dy: 0.11,
        confirmed: !!lock,
        detected: lock?.detected || (!view.templateOnly && !view.corroborated),
      };
    }
    if (view.verified && checkedIcon && !view.prompt && !guide.via && !view.ambiguous) {
      if (!find && ui.markerCount === 1 && view.source === 'detector' && view.score >= 0.8) {
        find = createLandmarkTracker(image, view, { tone: q.tone });
      } else if (find && view.x === undefined && ui.markerCount === 0) {
        const template = find(image);
        if (template) view = routeView(state, screenshot, image, ui, { ...guide, template });
      }
    }
    if (guide.segment && view.verified) {
      view.passage = passageHint(image,view);
      if (!view.prompt) view.mapTexture = mapTexture(image);
    }
    return { view, ui };
  };
}
