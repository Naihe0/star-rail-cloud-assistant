// One terminal result for the Agent. The detailed trace and the original
// screenshot stay on disk. Nothing in this module has a game input adapter.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { compressViewport, resizeViewport } from '../automation/tab-observer.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { travelSessionEnded } from './travel-session.mjs';
import { blankRouteFrame } from './route-hud.mjs';

const stuck = new Set(['stalled','route-timeout','route-limit','stale-frame','frozen-feedback']);
const safeLabel = s => typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9-]{0,60}$/.test(s) ? s : 'unverified';
export const reviewKey = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);

export function handoffType(result) {
  if (result?.reason === 'cancelled') return 'cancelled';
  if (travelSessionEnded(result)) return 'stop';
  if (result.mode === 'done' && result.reason === 'interaction-visible') return 'interaction';
  if (result.mode === 'done' && result.reason === 'near-marker') return 'near';
  if (result.mode === 'agent' && stuck.has(result.reason)) return 'stalled';
  // An auth/field/goal mismatch, resource prompt or unknown situation must
  // never be masked as a normal delay or authorize a second attempt.
  return 'review';
}

export async function travelHandoff(result, id, root, { replay = false } = {}) {
  const state = handoffType(result);
  const summary = { state, reason: safeLabel(result?.reason) };
  const packet = { summary };
  if (replay) summary.replay = true;
  if (state === 'stop' || state === 'cancelled') return packet;
  if (result.stats?.stallReason) summary.stall = safeLabel(result.stats.stallReason);
  const review = result.review;
  // Never fetch another screen here. A replaced or pre-input image cannot
  // be substituted for the actual endpoint or consumed as a new review.
  const file = 'travel-' + id + '.jpg';
  if (!reviewKey(id) || review?.file !== file || !/^[a-f0-9]{64}$/.test(review?.sha256) ||
      ['stale-frame','frozen-feedback','expired-evidence'].includes(result.reason)) {
    summary.freshPreview = true;
    return packet;
  }
  try {
    const bytes = await readFile(new URL(file, root));
    if (bytes.length > 8_000_000 || createHash('sha256').update(bytes).digest('hex') !== review.sha256)
      throw Error('travel-image-changed');
    const image = await decodeTrainingJpeg(bytes);
    if (image.width !== 1280 || image.height !== 720) throw Error('travel-image-size');
    if (blankRouteFrame(image)) {
      summary.frame = 'blank';
      summary.freshPreview = true;
      return packet;
    }
    const small = resizeViewport(image, 768);
    // The full-resolution local receipt is used for account verification.
    // Keep the lower-left account number out of the chat thumbnail.
    for (let y = small.height - 22; y < small.height; y++)
      small.data.fill(0, y * small.width * 4, (y * small.width + 98) * 4);
    packet.jpeg = await compressViewport(small, 78);
    const next = review.next;
    if (!replay && next?.fromTravel === id && reviewKey(next.reviewId) && next.reviewId !== id)
      summary.next = { fromTravel: id, reviewId: next.reviewId };
  } catch {
    // Never re-run a route or lose its stop reason on an image I/O failure.
    summary.freshPreview = true;
  }
  return packet;
}

export async function presentHandoff(host, packet) {
  if (!host || typeof host.write !== 'function' || typeof host.emitImage !== 'function')
    throw Error('invalid-travel-host');
  host.write(packet.summary);
  if (packet.jpeg) await host.emitImage(packet.jpeg);
}

// This is the only path from a submitted leg to its caller. There is no
// status callback, poll of the game, retry, interaction or movement queue.
export function bindHandoffs({ runner, root, replay = false, onBegin, onEnd }) {
  const used = new Set();
  const metrics = ['observations','modelDispatched','modelReturns','modelAccepted','modelInputs',
    'movingTurns','extendedHolds','renewals','recoveries','terrainRequests','searchInputs',
    'elapsedMs','cachedDecisions','coldDecisions',
    'observedWaits','exactReceipts','limitedInputs','projected','corrected','overlappedChecks'];
  const totals = {replay, segments:0, images:0, states:{}, ...Object.fromEntries(metrics.map(k => [k,0]))};
  let active = false, closing, next;
  function close() {
    next = undefined;
    if (!closing) closing = Promise.resolve().then(() => runner.close());
    return closing;
  }
  async function run(request, host) {
    if (closing || active) throw Error(closing ? 'travel-session-closed' : 'travel-session-busy');
    if (request?.flow !== 'travel' || !reviewKey(request.reviewId) || used.has(request.reviewId))
      throw Error('invalid-or-used-review');
    if (host && (typeof host.write !== 'function' || typeof host.emitImage !== 'function'))
      throw Error('invalid-travel-host');
    const leg = structuredClone(request);
    used.add(leg.reviewId);
    active = true;
    next = undefined;
    let cleanup;
    try {
      cleanup = onBegin?.(leg, close);
      if (closing) throw Error('travel-session-closed');
      const result = await runner.run(leg);
      if (travelSessionEnded(result)) await close();
      const packet = await travelHandoff(result, leg.reviewId, root, { replay });
      totals.segments++;
      if (packet.jpeg) totals.images++;
      const state = packet.summary.state;
      totals.states[state] = (totals.states[state] ?? 0) + 1;
      for (const key of metrics) {
        const n = result.stats?.[key];
        if (Number.isSafeInteger(n) && n >= 0) totals[key] += n;
      }
      // Keep full one-time handles in the local session. An operator may
      // explicitly reuse one after looking at the final image. Never queue it.
      if (packet.summary.next) {
        if (!closing) {
          next = Object.freeze(packet.summary.next);
          packet.summary.reusable = true;
        }
        delete packet.summary.next;
      }
      if (host) return await presentHandoff(host, packet);
      return packet;
    } catch (error) {
      await close();
      throw error;
    } finally {
      cleanup?.();
      active = false;
      if (!closing) onEnd?.();
    }
  }
  return Object.freeze({
    run, close,
    get next() { return active ? undefined : next; },
    get totals() { return active ? undefined : structuredClone(totals); },
  });
}
