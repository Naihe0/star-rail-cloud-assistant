import { blueDiamond, companionStar } from '../automation/ui-signals.mjs';
import { createLandmarkTracker } from '../automation/route-landmark.mjs';
import { trackMapPin } from '../automation/minimap-heading.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';

export { blueDiamond };
export const routeTone = (kind, tone) => tone === 'blue' || (kind === 'companion' && tone === 'purple');
export const routeIcon = (image, tone) => tone === 'purple' ? companionStar(image) : blueDiamond(image);

const checkedImages = new WeakMap();
export function routePixels(navigation, jpeg) {
  const cached = checkedImages.get(navigation);
  if (cached && cached.jpeg.equals(jpeg)) return cached.image;
}
const binding = ['session', 'parent', 'pid', 'epoch', 'width', 'height', 'jpegWidth', 'jpegHeight', 'replay'];
const valid = (img) => img?.width === 1280 && img.height === 720 && img.data?.length === 1280 * 720 * 4;

// A fully black capture has no evidence to act on. Even one bright pixel
// can be part of a dialog or text, so never infer a transition by average.
export function blankRouteFrame(im) {
  if (!valid(im)) return false;
  for (let i = 0; i < im.data.length; i += 4)
    if (im.data[i] > 4 || im.data[i + 1] > 4 || im.data[i + 2] > 4) return false;
  return true;
}

// Correlate the *edges* of a small piece of the HUD. This works over moving
// scenery. Brightness is verified separately to catch dimmed loading screens.
export function edgeMatch(a, b, x, y, w, h) {
  if (
    !valid(a) ||
    !valid(b) ||
    ![x, y, w, h].every(Number.isInteger) ||
    x < 1 ||
    y < 1 ||
    w < 3 ||
    h < 3 ||
    x + w > 1280 ||
    y + h > 720
  )
    return 0;
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let j = y; j < y + h; j++)
    for (let i = x; i < x + w; i++) {
      const k = (1280 * j + i) * 4;
      for (const delta of [4, 5120]) {
        const u = a.data[k] - a.data[k - delta],
          v = b.data[k] - b.data[k - delta];
        dot += u * v;
        aa += u * u;
        bb += v * v;
      }
    }
  return dot / Math.sqrt(aa * bb || 1);
}

// A short subgoal leaves most of its box transparent. Count the bright
// strokes in both directions so replacing or appending text costs evidence.
export function matchingTaskText(a, b) {
  if (!valid(a) || !valid(b)) return false;
  function stroke(data, k) {
    const r = data[k],
      g = data[k + 1],
      blue = data[k + 2],
      low = Math.min(r, g, blue);
    return (
      low > 134 &&
      Math.max(r, g, blue) - low < 52 &&
      (Math.abs(g - data[k - 3]) > 55 || Math.abs(g - data[k - 5119]) > 55)
    );
  }
  let left = 0,
    right = 0,
    both = 0;
  for (let y = 212; y < 232; y++)
    for (let x = 51; x < 202; x++) {
      const p = 4 * (1280 * y + x),
        u = stroke(a.data, p),
        v = stroke(b.data, p);
      if (u) left++;
      if (v) right++;
      if (u && v) both++;
    }
  return Math.min(left, right) >= 90 && 2 * both >= 0.91 * (left + right);
}

export function dimHud(image) {
  if (!valid(image)) return true;
  let lit = 0;
  for (let y = 6; y < 52; y += 2)
    for (let x = 958; x < 1270; x += 2) {
      const k = (y * 1280 + x) * 4;
      if (Math.min(image.data[k], image.data[k + 1], image.data[k + 2]) > 165) lit++;
    }
  return lit < 35;
}

// For short, reviewed walks on the Simplified Chinese 16:9 client only.
// A different subgoal or character account terminates the entire review.
export function createRouteVerifier(metadata, reference, request, matchesPreview, now = Date.now) {
  const { navigation: q, sessionId, cycleId } = request;
  if (
    !valid(reference) ||
    metadata.jpegWidth !== 1280 ||
    metadata.jpegHeight !== 720 ||
    metadata.replay !== false ||
    !q ||
    !routeIcon(reference, q.tone) ||
    dimHud(reference) ||
    !routeTone(q.kind, q.tone) ||
    !['adventure', 'activity', 'companion'].includes(q.kind) ||
    !q.sceneId?.trim?.() ||
    q.freeRoam !== true ||
    q.costFree !== true ||
    q.reversible !== true ||
    q.allowMovement !== true ||
    q.turnVerified !== true ||
    ![undefined, 'green'].includes(q.via)
  )
    throw Error(q?.tone === 'purple' ? 'verified-companion-route-required' : 'verified-blue-route-required');
  if (
    q.selectedMarker !== undefined &&
    (!Array.isArray(q.selectedMarker) ||
      q.selectedMarker.length !== 2 ||
      !Array.from(q.selectedMarker).every((n) => Number.isFinite(n) && n > 0.06 && n < 0.94) ||
      q.via ||
      q.waypoints ||
      q.facePin ||
      q.clearance?.pinCentre)
  )
    throw Error('invalid-selected-marker');
  const clearancePin = q.clearance?.pinCentre;
  const bearingOnly = q.facePin === true || clearancePin !== undefined;
  const centre = clearancePin ?? q.pinCentre;
  if (bearingOnly && (q.waypoints || (q.facePin && q.clearance))) throw Error('incompatible-turn-plan');
  const usePin = q.waypoints !== undefined || bearingOnly;
  const locate = usePin ? trackMapPin(reference, centre, { bearingOnly, purple: q.tone === 'purple' }) : undefined;
  let lastPin = locate?.(reference, { x: centre[0] - 93, y: centre[1] - 101 });
  if (usePin && (!lastPin || q.via !== undefined)) throw Error('invalid-reviewed-pin');
  const selected =
    q.selectedMarker &&
    createLandmarkTracker(
      reference,
      {
        x: q.selectedMarker[0],
        y: q.selectedMarker[1],
      },
      { selected: true, tone: q.tone }
    );
  let stopped = false,
    first = true;
  let recheck = 0;
  let leaving = q.leaveInitialPrompt === true;
  return async (info, jpeg) => {
    const age = now() - metadata.capturedAt;
    if (
      stopped ||
      !Number.isSafeInteger(age) ||
      age < 0 ||
      age > 180000 ||
      binding.some((k) => metadata[k] !== info[k])
    ) {
      stopped = true;
      throw Error('stale-or-different-native-review');
    }
    const im = await decodeTrainingJpeg(jpeg);
    // Never wait out an unverified start, an account mismatch or a changed
    // window. After a black gap require two matches to the reviewed scene.
    if (q.controller === 'lumine' && !first && blankRouteFrame(im)) {
      recheck = 2;
      return { auth: 'unknown', screenVerified: false, readOnly: true, blocker: 'dimmed' };
    }
    const similarity = (...rect) => edgeMatch(im, reference, ...rect);
    const id = similarity(20, 695, 81, 13);
    const title = similarity(52, 185, 113, 20);
    const task = similarity(51, 212, 151, 20);
    const sameText = task >= 0.68 && title >= 0.84 && id >= 0.87 && matchingTaskText(im, reference);
    const exit = q.instance === true ? similarity(9, 32, 32, 33) : 1;
    if (id > 0.62 && title > 0.52 && task > 0.45 && exit > 0.6 && dimHud(im)) {
      return { auth: 'unknown', screenVerified: false, readOnly: true, blocker: 'dimmed' };
    }
    const aligned =
      (!first && !recheck) ||
      matchesPreview(reference, im, false) ||
      (id > 0.8 &&
        title > 0.77 &&
        task > 0.72 &&
        similarity(31, 38, 120, 120) > 0.75 &&
        similarity(964, 31, 251, 24) > 0.67);
    if (
      !aligned || (recheck && !sameText) ||
      id < 0.6 ||
      title < 0.56 ||
      task < 0.46 ||
      (q.tone === 'purple' && (id < 0.82 || title < 0.75 || task < 0.67)) ||
      exit < 0.69 ||
      dimHud(im) ||
      !routeIcon(im, q.tone)
    ) {
      stopped = true;
      return { auth: 'unknown', screenVerified: false, readOnly: true, blocker: 'unverified-field' };
    }
    if (recheck && --recheck)
      return { auth: 'unknown', screenVerified: false, readOnly: true, blocker: 'dimmed' };
    first = false;
    // An explicitly reviewed conversation prompt can be left behind. Match
    // its key, speech bubble and name, and latch off on the first change.
    if (leaving) {
      const icon = similarity(765, 395, 42, 24),
        label = similarity(810, 394, 116, 25);
      // A character can cross the outer ring of the keycap. The inner F
      // remains opaque. Require stronger independent name and icon matches
      // when relying on that smaller region.
      const key =
        similarity(720, 396, 22, 23) > 0.84 ||
        (icon > 0.92 && label > 0.94 && similarity(727, 402, 14, 17) > 0.94);
      leaving = id > 0.8 && title > 0.77 && task > 0.68 && key && icon > 0.83 && label > 0.84;
    }
    const pin = locate?.(im, lastPin);
    if (pin) lastPin = pin;
    const navigation = {
      kind: q.kind,
      sceneId: q.sceneId,
      field: true,
      tone: q.tone,
      via: q.via,
      freeRoam: true,
      reversible: true,
      costFree: true,
      identityScore: id,
      titleScore: title,
      taskScore: task,
      sameText,
      corridorSteps: q.corridorSteps,
      sweep: q.sweep,
      pin,
      pinIsGoal: q.pinIsGoal === true,
      selectedMarker: q.selectedMarker,
      initialPrompt: leaving,
      selectedTemplate: selected,
      passNearPrompt: q.passNearPrompt === true,
      allowStride: q.allowStride === true,
      continuous: q.controller === 'lumine' && ['continuous','native'].includes(q.inputMode),
      allowGreenDetour: q.allowGreenDetour === true,
      ignoreDistantPrompts: q.ignoreDistantPrompts === true,
    };
    if (typeof jpeg.equals === 'function') checkedImages.set(navigation, { image: im, jpeg });
    return { auth: 'ready', screenVerified: true, sessionId, cycleId, blocker: 'none', navigation };
  };
}
