// A small, single-use sequence for previously reviewed, free quest screens.
// An independent host must still verify window ownership and the current task.
// No OCR output or generated text can issue an action.
import { setTimeout as sleep } from 'node:timers/promises';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { edgeMatch, routeIcon, dimHud } from './route-hud.mjs';
import { makeUniverseCanvas } from '../automation/universe-room-vision.mjs';
import { hasInteractionKey } from '../automation/interaction-vision.mjs';

const purposes = new Set(['dialogue', 'puzzle', 'skip', 'navigate', 'capture']);
const authStop = new Set(['expired', 'captcha', 'remoteLogin']);
const id = (v) => typeof v === 'string' && v.trim().length > 0;
const binding = ['parent', 'session', 'pid', 'epoch', 'width', 'height', 'jpegWidth', 'jpegHeight'];

function rect(r) {
  if (!Array.isArray(r) || r.length !== 4 || !Array.from(r).every(Number.isInteger)) return false;
  const [x, y, w, h] = r;
  return x >= 1 && y >= 1 && w >= 10 && h >= 9 && w <= 600 && h <= 160 && x + w <= 1280 && y + h <= 720;
}
function separate([x, y, w, h], [u, v, s, t]) {
  return x + w <= u || u + s <= x || y + h <= v || v + t <= y;
}
// Edge correlation alone also accepts the original menu under a translucent
// network overlay. Check colour and exposure in every reviewed region.
function samePatch(a, b, [x, y, w, h], min, transparent) {
  const score = edgeMatch(a, b, x, y, w, h);
  if (!(score >= min)) return false;
  let error = 0,
    changed = 0,
    white = 0,
    retained = 0,
    lit = 0,
    faded = 0;
  for (let j = y; j < y + h; j++)
    for (let i = x; i < x + w; i++) {
      const p = (j * 1280 + i) * 4;
      const d =
        Math.abs(a.data[p] - b.data[p]) +
        Math.abs(a.data[p + 1] - b.data[p + 1]) +
        Math.abs(a.data[p + 2] - b.data[p + 2]);
      error += d;
      if (b.data[p + 1] >= 150) {
        lit++;
        if (a.data[p + 1] < 0.64 * b.data[p + 1]) faded++;
      }
      if (transparent && Math.min(b.data[p], b.data[p + 1], b.data[p + 2]) >= 200) {
        white++;
        if (Math.min(a.data[p], a.data[p + 1], a.data[p + 2]) >= 180) retained++;
      }
      if (d > 126) changed++;
    }
  // The camera label is drawn on glass. Only that mode may tolerate
  // a new background, and only if its bright lettering stays in place.
  if ((lit >= 6 && faded > 0.34 * lit) || (white >= 30 && retained < 0.9 * white)) return false;
  return (
    (error < 54 * w * h && changed < 0.14 * w * h) ||
    (white >= 30 && retained >= 0.96 * white && score >= 0.9 && error < 150 * w * h)
  );
}
function normalize(step) {
  const { purpose, control, anchors, image, key, tone } = step ?? {};
  if (key !== undefined && (key !== 'F' || !['dialogue', 'navigate'].includes(purpose)))
    throw Error('invalid-task-key');
  if (tone !== undefined && (key !== 'F' || !['blue', 'purple'].includes(tone)))
    throw Error('invalid-task-tone');
  if (
    !purposes.has(purpose) ||
    step.costFree !== true ||
    !rect(control) ||
    !Array.isArray(anchors) ||
    anchors.length < 2 ||
    anchors.length > 5 ||
    !Array.from(anchors).every(rect) ||
    image?.width !== 1280 ||
    image.height !== 720 ||
    !ArrayBuffer.isView(image.data) ||
    image.data.BYTES_PER_ELEMENT !== 1 ||
    image.data.length !== 1280 * 720 * 4
  ) {
    throw Error('invalid-task-step');
  }
  if (key && !contactVisible(image, tone)) throw Error('invalid-task-prompt');
  const boxes = [control, ...anchors];
  for (const [i, box] of boxes.entries()) {
    if (boxes.slice(i + 1).some((r) => !separate(box, r)) || edgeMatch(image, image, ...box) < 0.99)
      throw Error('invalid-task-anchors');
  }
  return {
    purpose,
    key,
    tone,
    boxes: boxes.map((b) => [...b]),
    image: { width: 1280, height: 720, data: Uint8Array.from(image.data) },
  };
}

// Only a previously reviewed single F prompt with the specified quest icon.
// Match the key, icon, full label and identity separately. The key alone can
// also mean a different NPC, shop, or zone transition.
function contactVisible(image, tone) {
  return !dimHud(image) && routeIcon(image, tone) && hasInteractionKey(makeUniverseCanvas(image), 0.86);
}
function sameContact(image, reference, tone) {
  return (
    contactVisible(image, tone) &&
    edgeMatch(image, reference, 727, 402, 14, 17) >= 0.94 &&
    edgeMatch(image, reference, 765, 393, 40, 29) >= 0.9 &&
    edgeMatch(image, reference, 808, 392, 185, 30) >= 0.92 &&
    edgeMatch(image, reference, 20, 695, 81, 13) >= 0.86
  );
}

// The skip icon and dialogue controls share a translucent top bar. Require
// their shapes and highlights together. This exception never matches the
// subsequent confirmation button, or a button in any other part of the page.
function skipBar(image, step) {
  const [x, y, w, h] = step.boxes[0];
  if (
    step.purpose !== 'skip' ||
    Math.abs(x + w / 2 - 974) > 4 ||
    Math.abs(y + h / 2 - 40) > 4 ||
    w > 36 ||
    h > 30 ||
    step.boxes.some(([, top, , height]) => top < 18 || top + height > 62)
  )
    return false;
  const regions = [
    [962, 31, 24, 18],
    [1200, 28, 24, 22],
    [1041, 29, 26, 21],
    [53, 30, 25, 18],
    [138, 30, 21, 20],
    [1120, 30, 27, 16],
  ];
  return [...step.boxes, ...regions].every((box) => {
    const [left, top, width, height] = box;
    if (!(edgeMatch(image, step.image, ...box) >= 0.84)) return false;
    let bright = 0;
    for (let j = top; j < top + height; j++)
      for (let i = left; i < left + width; i++) if (image.data[4 * (1280 * j + i) + 1] >= 120) bright++;
    return bright >= 6;
  });
}

// Shared by the dialogue loop and single-page review. Confirmation is
// deliberately a distinct test, including the full question and both buttons.
export const storySkipVisible=(image,reference)=>skipBar(image,{
  purpose:'skip',image:reference,boxes:[[962,31,24,18]],
});
export const storyConfirmVisible=(image,reference)=>
  [[515,331,250,35],[610,259,60,32],[451,426,108,40],[726,426,112,40]].every(
    box=>samePatch(image,reference,box,.88,false));

// A reviewed, reversible swipe can reveal a previously seen control. A search
// is never implicit. Match the waiting state just as carefully as the result.
function searchSpec(search, purpose) {
  if (search === undefined) return;
  const { region, path, maxDrags } = search ?? {};
  if (
    !['navigate', 'puzzle', 'capture'].includes(purpose) ||
    search?.reversible !== true ||
    !Number.isInteger(maxDrags) ||
    maxDrags < 1 ||
    maxDrags > 8 ||
    !Array.isArray(region) ||
    region.length !== 4 ||
    !Array.from(region).every(Number.isSafeInteger) ||
    !Array.isArray(path) ||
    path.length !== 2
  )
    throw Error('invalid-task-search');
  const [x, y, w, h] = region;
  if (
    x < 0 ||
    y < 0 ||
    w < 24 ||
    h < 24 ||
    x + w > 1280 ||
    y + h > 720 ||
    !Array.from(path).every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        Array.from(p).every(Number.isSafeInteger) &&
        p[0] >= x &&
        p[0] < x + w &&
        p[1] >= y &&
        p[1] < y + h
    ) ||
    Math.hypot(path[1][0] - path[0][0], path[1][1] - path[0][1]) < 12
  )
    throw Error('invalid-task-search');
  return {
    ...normalize({ ...search, purpose }),
    path: path.map((p) => [...p]),
    region: [...region],
    maxDrags,
  };
}

function screenChanged(a, b, [x, y, w, h]) {
  let changed = 0,
    count = 0;
  for (let j = y; j < y + h; j += 5)
    for (let i = x; i < x + w; i += 5) {
      const p = 4 * (1280 * j + i);
      if (Math.abs(a.data[p + 1] - b.data[p + 1]) > 24) changed++;
      count++;
    }
  return changed > 0.12 * count;
}

export function createTaskSteps({
  steps,
  search,
  expect,
  sessionId,
  cycleId,
  verify,
  now = Date.now,
  wait = sleep,
}) {
  if (
    !id(sessionId) ||
    !id(cycleId) ||
    typeof verify !== 'function' ||
    !Array.isArray(steps) ||
    !steps.length ||
    steps.length > 8
  )
    throw Error('invalid-task-sequence');
  const plan = Array.from(steps, normalize);
  // An optional final page is evidence only. It cannot mint an input ticket
  // even if the host normally returns a writable verification for this page.
  const outcome = expect === undefined ? undefined : normalize(expect);
  if (outcome?.key) throw Error('invalid-task-result');
  const seek = searchSpec(search, plan[0].purpose);
  if (seek && (plan.length !== 1 || plan[0].key || seek.key)) throw Error('invalid-task-search');
  const created = now();
  let used = false,
    active = false,
    ended = -1,
    index = 0,
    streak = 0,
    last = -1,
    first;
  let reason,
    hard = false,
    verifiedAt,
    gesture,
    lastSwipe,
    pendingSwipe,
    drags = 0,
    prior;
  const deny = Object.freeze({ readOnly: true, screenVerified: false });
  const matches = (im, s) => {
    if (s.key && !sameContact(im, s.image, s.tone)) return false;
    // Even a near-identical dimmed top strip must pass the highlight checks.
    if (s.purpose === 'skip' && s.boxes[0][1] < 64) return skipBar(im, s);
    return s.boxes.every((box, i) =>
      samePatch(im, s.image, box, i === 0 ? 0.86 : 0.8, s.purpose === 'capture')
    );
  };
  let matchedResult = false;
  async function check(info, jpeg) {
    verifiedAt = undefined;
    gesture = pendingSwipe = undefined;
    const readingResult = index === plan.length;
    if (!active || reason || matchedResult || (readingResult && !outcome)) return deny;
    const step = readingResult ? outcome : plan[index];
    const age = now() - created;
    if (
      info.replay !== false ||
      info.jpegWidth !== 1280 ||
      info.jpegHeight !== 720 ||
      !Number.isSafeInteger(age) ||
      age < 0 ||
      age > 90000 ||
      (first && binding.some((k) => first[k] !== info[k]))
    ) {
      reason = 'different-or-expired-scene';
      return deny;
    }
    first ??= { ...info };
    const im = await decodeTrainingJpeg(jpeg);
    const e = await verify(info, jpeg, im, index, step.purpose, readingResult ? 'result' : 'step');
    if (authStop.has(e?.auth)) {
      reason = e.auth;
      hard = true;
      return { ...deny, auth: reason };
    }
    if (
      e?.auth !== 'ready' ||
      e.screenVerified !== true ||
      (!readingResult && e.readOnly) ||
      e.blocker !== 'none' ||
      e.sessionId !== sessionId ||
      e.cycleId !== cycleId
    ) {
      reason = 'unverified-task';
      return deny;
    }
    const t = info.capturedAt;
    const recent = Number.isSafeInteger(t) && now() >= t && now() - t <= 500 && t > Math.max(last, ended);
    if (recent) last = t;
    // An unacknowledged action must not trigger another on the old page.
    const old = index > 0 && matches(im, plan[index - 1]);
    const target = matches(im, step);
    const seeking = !readingResult && seek && matches(im, seek);
    const status = target && seeking ? 'conflict' : target ? 'target' : seeking ? 'seek' : undefined;
    if (status === 'conflict') {
      reason = 'ambiguous-task';
      return deny;
    }
    streak = recent && !old && status ? (status === prior ? streak + 1 : 1) : 0;
    prior = status;
    if (streak < 2) return deny;
    if (readingResult) {
      // Only run() can accept this observation. The transport may be
      // cancelled, delayed or interrupted after this callback returns.
      verifiedAt = t;
      return deny;
    }
    if (seeking) {
      if (drags >= seek.maxDrags) {
        reason = 'search-limit';
        return deny;
      }
      if (lastSwipe && !screenChanged(lastSwipe, im, seek.region)) {
        if (now() - ended > 2300) reason = 'search-stationary';
        return deny;
      }
      const scale = (n, i) => Math.round(n * (i % 2 ? info.height / 720 : info.width / 1280));
      gesture = {
        costFree: true,
        reversible: true,
        region: seek.region.map(scale),
        path: seek.path.map((p) => p.map(scale)),
      };
      pendingSwipe = im;
    }
    verifiedAt = t;
    return { auth: 'ready', sessionId, cycleId, screenVerified: true, blocker: 'none', taskDrag: gesture };
  }

  async function run(tab, { signal } = {}) {
    if (used) throw Error('task-sequence-consumed');
    used = active = true;
    const start = now();
    let observations = 0,
      since = start;
    const interrupted = () => {
      if (signal?.aborted) return 'cancelled';
      const t = now();
      if (t < created || t - created > 90000) return 'different-or-expired-scene';
      if (t - start >= 60000 || t - since >= 16000)
        return index === plan.length ? 'result-timeout' : 'step-timeout';
    };
    const finish = () => ({
      mode: hard ? 'stop' : matchedResult ? 'done' : 'agent',
      reason: reason ?? (matchedResult ? 'verified-result' : 'review-result'),
      stats: { inputs: index + drags, drags, observations, elapsedMs: now() - start },
    });
    try {
      while ((index < plan.length || (outcome && !matchedResult)) && !reason) {
        reason = interrupted();
        if (reason) break;
        verifiedAt = undefined;
        const { state } = await tab.getAXStateAndScreenshot({ preferredWidth: 1280 });
        observations++;
        reason ??= interrupted();
        if (reason) break;
        const age = now() - verifiedAt;
        if (verifiedAt === undefined || state?.capturedAt !== verifiedAt || !(age >= 0 && age <= 500)) {
          if (verifiedAt !== undefined) streak = 0;
          await wait(145);
          continue;
        }
        if (index === plan.length) {
          matchedResult = true;
          break;
        }
        const [x, y, w, h] = plan[index].boxes[0];
        const point = [
          Math.round(((x + w / 2) * state.width) / 1280),
          Math.round(((y + h / 2) * state.height) / 720),
        ];
        try {
          if (gesture) {
            await tab.drag(gesture.path);
            lastSwipe = pendingSwipe;
            drags++;
          } else {
            if (plan[index].key) await tab.pressKey(null, plan[index].key);
            else await tab.click(point);
            index++;
          }
        } catch {
          reason = 'input-uncertain';
          break;
        }
        ended = since = now();
        streak = 0;
        await wait(gesture ? 875 : 510);
      }
      return finish();
    } finally {
      active = false;
    }
  }
  return { verify: check, run };
}
