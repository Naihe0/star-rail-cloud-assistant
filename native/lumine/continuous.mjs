// Six slots at the model boundary. The actuator alone may extend a full
// forward hold, within the lifetime of a fresh visual confirmation.
const tick = n => Number.isSafeInteger(n) && n >= 0 && n % 33 === 0;
export const continuousMode = mode => mode === 'continuous' || mode === 'native';
export const extended = a => a?.kind === 'drive' && a.ms > 198;

export function driveAction(a, issued = false) {
  if (a?.kind !== 'drive' || a.key !== 'W' || Array.isArray(a) ||
      Object.keys(a).sort().join() !== 'dx,key,kind,ms,start' ||
      !tick(a.ms) || !a.ms || !tick(a.start) ||
      !Number.isSafeInteger(a.dx) || Math.abs(a.dx) > 120) return;
  if (a.start + a.ms > 198 && !(issued && a.start === 0 &&
      [330, 462, 594, 660].includes(a.ms) && Math.abs(a.dx) <= 48)) return;
  return {kind:'drive', key:'W', start:a.start, ms:a.ms, dx:a.dx};
}

export function curvePossible(v, n) {
  const error = Math.abs(v.x - .5);
  return v.score >= .72 && v.y < .78 && !v.ambiguous && !v.bearingOnly && !v.passage && !v.prompt &&
    !v.bystander && error >= .023 && error <= .132 && (n === undefined || n >= 6);
}

export function timeLimit(v, n, stopDistance, progress) {
  const left = n - stopDistance;
  // Give guided W the same four-tick start as the pulse controller near
  // the interaction. fitDrive still preserves shorter native proposals.
  if (Number.isSafeInteger(left) && left <= 5) return Math.max(132, left * 33);
  if (v.prompt || v.bystander || v.passage || v.score < .78 || v.y >= .77 ||
      n === undefined || Math.abs(v.x - .5) > .06) return 198;
  if (left < 8 || !progress) return 198;
  if (left < 11) return 330;
  if (left < 15) return 462;
  return left < 22 ? 594 : 660;
}

// No synthesized turn, direction reversal or automatic re-press. The
// model must have explicitly selected W and the sign of every steering arc.
export function fitDrive(a, v, cap, gain, native) {
  const full = a.ms === 198 && a.start === 0;
  const distance = Math.abs(v.x - .5);
  const maxTurn = Math.max(1, Math.min(108, Math.round(distance * .78 / gain)));
  const dx = !a.dx ? 0 : Math.sign(a.dx) * (native ? Math.min(Math.abs(a.dx), maxTurn) : maxTurn);
  const ms = full && Math.abs(dx) <= 48 ? cap : Math.min(a.ms, cap);
  return { ...a, ms, dx };
}

export function driveRefusal(action, v, context, n, cap) {
  if (!driveAction(action, true)) return 'invalid-drive';
  if (!['follow','curve'].includes(context.phase) || v.bearingOnly || v.passage || v.y >= .85 ||
      v.prompt || v.bystander || !Number.isFinite(v.x)) return 'drive-unsafe';
  if (action.ms > cap) return 'drive-too-long';
  if (action.dx) {
    if ((v.x - .5) * action.dx <= 0) return 'opposite-turn';
    if (!curvePossible(v, n) && !(context.phase === 'follow' && n > 5 &&
          Math.abs(v.x - .5) <= .023 && Math.abs(action.dx) <= 24)) return 'unsafe-curve';
  } else if (Math.abs(v.x - .5) > .055) return 'turn-only';
}
