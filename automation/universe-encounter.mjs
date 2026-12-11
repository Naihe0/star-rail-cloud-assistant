import { Buffer } from 'node:buffer';
import { setTimeout as sleep } from 'node:timers/promises';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { encounterTemplates } from './universe-encounter-templates.mjs';

const patches = Object.fromEntries(Object.entries(encounterTemplates).map(([name, patch]) =>
  [name, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

function seen(canvas, name, min = 0.74, xRadius = 1, yRadius = 1) {
  const patch = patches[name];
  const step = xRadius > 10 ? 2 : 1;
  for (let y = -yRadius; y <= yRadius; y += step) {
    for (let x = -xRadius; x <= xRadius; x += step) {
      if (scoreUniversePatch(canvas, patch, x, y) >= min) return true;
    }
  }
  return false;
}

function illuminatedCharge(c, left, top) {
  let purple = 0;
  for (let y = top; y < top + 13; y++) {
    for (let x = left; x < left + 11; x++) {
      const i = 3 * (y * 880 + x);
      const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
      if (b > 130 && b > g + 36 && r > g + 19) purple++;
    }
  }
  return purple >= 8;
}

export async function inspectCombatRoom(jpeg) {
  const result = { scene: 'other', layout: null, normalEnemies: [], techniquePoints: null,
    silverWolf: false, summon: false, canUseTechnique: false };
  let c;
  try { c = makeUniverseCanvas(await decodeTrainingJpeg(jpeg)); } catch { return result; }
  if (!c) return result;
  if (seen(c, 'blessing', 0.80)) return { ...result, scene: 'blessing' };
  if (seen(c, 'battleSpeed', 0.81) && seen(c, 'battleAuto', 0.78)) return { ...result, scene: 'battle' };
  if (!seen(c, 'hudExit') || !seen(c, 'hudBag') ||
      !(seen(c, 'combatTitle', 0.78, 8, 1) || seen(c, 'gymCombatTitle', 0.78, 8, 1))) return result;
  result.scene = 'combatRoom';
  result.silverWolf = seen(c, 'silverWolf', 0.72) || seen(c, 'gymSilverWolf', 0.76);
  result.summon = seen(c, 'summon', 0.76, 2, 2);
  // A zero count has empty pips. Require an illuminated purple charge as
  // independent evidence before accepting either supported positive numeral.
  if (illuminatedCharge(c, 788, 380) && (seen(c, 'pointsTwo', 0.80) || seen(c, 'pointsTwoResized', 0.82))) {
    result.techniquePoints = 2;
  } else if (illuminatedCharge(c, 808, 373) && seen(c, 'pointsFive', 0.80)) {
    result.techniquePoints = 5;
  }
  // The two recorded layouts each have distinct enemy appearances. Two
  // independent bodies or a verified target label plus body must be visible.
  for (const layout of ['street', 'gym']) {
    if (!seen(c, layout + 'Room', 0.66, 7, 5)) continue;
    const signs = [];
    if (seen(c, layout + 'Left', 0.64, 20, 8)) signs.push('left');
    if (seen(c, layout + 'Right', 0.65, 20, 8)) signs.push('right');
    if (layout === 'street' && seen(c, 'streetTarget', 0.78, 3, 1)) signs.push('target-label');
    result.layout = layout;
    result.normalEnemies = signs;
    break;
  }
  result.canUseTechnique = Boolean(result.layout && result.normalEnemies.length >= 2 &&
    result.techniquePoints > 0 && result.silverWolf && result.summon);
  return result;
}

// A one-shot encounter, started on a verified fresh game frame. Even with a
// delayed cloud frame this invocation cannot cast twice or open a refill.
// After casting, observe until battle or blessing; completing a short walk
// from a 2→1 or 5→4 counter transition has not been verified in either layout.
export async function runCombatEncounter({ observe, press, onStep, wait = sleep, now = Date.now,
  inspect = inspectCombatRoom, signal, maxFrames = 24 }) {
  const trace = [];
  let casts = 0, lastCapture = -Infinity, lastInput = -Infinity;
  // Keep the motion count in the same format as existing live reports.
  const finish = (mode, reason) => ({ mode, reason, casts, approaches: 0, trace });
  for (let step = 0; step < maxFrames; step++) {
    if (signal?.aborted) return finish('stop', 'aborted');
    const frame = await observe();
    if (['expired', 'captcha', 'remoteLogin'].includes(frame?.auth)) return finish('stop', 'authentication');
    if (frame?.auth !== 'ready' || frame.blocker !== 'none' || !frame.jpeg ||
        !Number.isSafeInteger(frame.capturedAt)) return finish('agent', 'unverified-screen');
    if (frame.capturedAt <= lastCapture || frame.capturedAt < lastInput) { await wait(350); continue; }
    lastCapture = frame.capturedAt;
    const view = await inspect(frame.jpeg);
    const entry = { step, capturedAt: lastCapture, ...view };
    trace.push(entry);
    if (onStep) await onStep(entry, frame, view);
    if (signal?.aborted) return finish('stop', 'aborted');
    if (now() - lastCapture > 15000 || now() < lastCapture) return finish('agent', 'expired-frame');
    if (view.scene === 'blessing' || view.scene === 'battle') return finish('agent', view.scene);
    if (!casts) {
      if (!view.canUseTechnique) return finish('agent', 'unverified-encounter');
      entry.action = 'e';
      await press('e', 65);
      casts++;
      lastInput = now();
    }
    await wait(450);
  }
  return finish('agent', 'outcome-unconfirmed');
}
