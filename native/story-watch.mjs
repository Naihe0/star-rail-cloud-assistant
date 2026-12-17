// Native 16:9, simplified Chinese. The host provides reviewed examples from
// its own session. This probe has no access to the input adapter or tickets.
import { setTimeout as delay } from 'node:timers/promises';

const controls = [
  [53, 30, 25, 18],
  [138, 30, 21, 20],
  [1041, 29, 26, 21],
  [1120, 30, 27, 16],
  [1200, 28, 24, 22],
];
const arrow = [871, 441, 24, 17];
const skipIcon = [962, 31, 24, 18];
const valid = (im) =>
  im?.width === 1280 &&
  im.height === 720 &&
  ArrayBuffer.isView(im.data) &&
  im.data.BYTES_PER_ELEMENT === 1 &&
  im.data.length === 1280 * 720 * 4;
const stops = new Set(['expired', 'remoteLogin', 'captcha']);
function readable(image, [x, y, w, h]) {
  let lit = 0;
  for (let j = y; j < y + h; j++)
    for (let i = x; i < x + w; i++) if (image.data[(j * 1280 + i) * 4 + 1] >= 120) lit++;
  return lit >= 6;
}

// Keep only the local gradients of each reviewed icon. A caller can then
// release the full screenshots, and edits to them cannot change this probe.
function patch(ref, [x, y, w, h]) {
  if (!valid(ref)) throw Error('invalid-dialogue-reference');
  const sample = new Int16Array(2 * w * h);
  let bb = 0,
    n = 0;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const q = 4 * ((j + y) * 1280 + x + i);
      for (const delta of [4, 5120]) {
        const b = ref.data[q] - ref.data[q - delta];
        sample[n++] = b;
        bb += b * b;
      }
    }
  if (!bb) throw Error('invalid-dialogue-reference');
  return (im, row = y) => {
    let dot = 0,
      aa = 0,
      k = 0;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const p = 4 * ((j + row) * 1280 + x + i);
        for (const delta of [4, 5120]) {
          const a = im.data[p] - im.data[p - delta];
          dot += a * sample[k++];
          aa += a * a;
        }
      }
    return dot / Math.sqrt(aa * bb || 1);
  };
}

export function createDialogueProbe({ talk, choice, skip, choiceFirst=false }) {
  const variants = Array.isArray(talk) ? talk : [talk];
  if (!variants.length || variants.length > 4) throw Error('invalid-dialogue-reference');
  const bars = Array.from(variants, (ref) => controls.map((box) => patch(ref, box)));
  const canSkip = patch(skip, skipIcon),
    canChoose = patch(choice, arrow);
  return (image) => {
    if (!valid(image)) return 'unavailable';
    // Keep the whole bar together. Matching unrelated icons from several
    // animation states must not create a new valid state.
    if (
      !controls.every((r) => readable(image, r)) ||
      !bars.some((bar) => bar.every((match) => match(image) >= 0.74))
    )
      return 'changed';
    if (choiceFirst) {
      // A skip control can coexist with a response menu. A workflow
      // using this probe for input must see a choice before a skip.
      for (let row=218;row<=511;row++)
        if (canChoose(image,row)>=.67) return 'choice-candidate';
    }
    if (canSkip(image) >= 0.78) return 'skip-candidate';
    for (const row of [441, 496, 386, 332])
      for (const d of [0, -1, 1, -2, 2]) if (canChoose(image, row + d) >= 0.72) return 'choice-candidate';
    return 'dialogue';
  };
}

// Watch only while game auto-play is enabled. Always return a fresh screen to
// the operator for decisions. Elapsed time or a cue alone never chooses text.
export async function watchDialogue({
  read,
  probe,
  autoPlayVerified,
  signal,
  timeoutMs = 35000,
  now = Date.now,
  wait = delay,
} = {}) {
  const start = now();
  let observations = 0,
    last = -1,
    prior,
    count = 0;
  const finish = (reason, mode = 'agent') => ({
    reason,
    mode,
    readOnly: true,
    stats: { observations, inputs: 0, elapsedMs: now() - start },
  });
  if (
    autoPlayVerified !== true ||
    typeof probe !== 'function' ||
    typeof read !== 'function' ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 500 ||
    timeoutMs > 90000
  )
    return finish('invalid-dialogue-watch');
  while (now() - start < timeoutMs && !signal?.aborted) {
    const frame = await read();
    observations++;
    if (stops.has(frame?.auth)) return finish(frame.auth, 'stop');
    const t = frame?.capturedAt;
    if (
      frame?.verified !== true ||
      frame.auth !== 'ready' ||
      !Number.isSafeInteger(t) ||
      t <= last ||
      t > now() ||
      now() - t > 1000
    )
      return finish('unverified-frame');
    last = t;
    const phase = probe(frame.image);
    if (!['dialogue', 'choice-candidate', 'skip-candidate', 'changed'].includes(phase))
      return finish('unavailable');
    count = phase === prior ? count + 1 : 1;
    prior = phase;
    if (phase !== 'dialogue' && count >= 2) return finish(phase);
    await wait(phase === 'dialogue' ? 465 : 150);
  }
  return finish(signal?.aborted ? 'cancelled' : 'dialogue-timeout');
}
