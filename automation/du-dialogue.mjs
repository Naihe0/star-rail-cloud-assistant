import { Buffer } from 'node:buffer';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { timeBankLabels } from './du-dialogue-labels.mjs';

const labels = Object.fromEntries(Object.entries(timeBankLabels).map(([id, sample]) =>
  [id, { ...sample, pixels: Buffer.from(sample.pixels, 'base64') }]));

function seen(canvas, id, cutoff) {
  for (const dy of [0, -1, 1, -2, 2]) {
    for (const dx of [0, -1, 1, -2, 2]) {
      if (scoreUniversePatch(canvas, labels[id], dx, dy) >= cutoff) return true;
    }
  }
  return false;
}

export function emptyOptions(canvas, verifiedConfirmCursor = false) {
  // The Select button replaces the tiny continue glyph. Veto option labels or
  // borders anywhere below the text even if the glyph is still fading out.
  let bright = 0;
  for (let y = 323; y < 445; y++) {
    for (let x = 617; x < 836; x++) {
      if (y < 347 && x >= 712 && x <= 737) continue;
      if (verifiedConfirmCursor === 'life' && y <= 352 && x >= 767 && x <= 790) continue;
      if (verifiedConfirmCursor === 'meal' && y >= 424 && x >= 763 && x <= 793) continue;
      if (canvas.gray[y * 880 + x] > 100 && ++bright > 12) return false;
    }
  }
  return true;
}

// Read-only allowlist for Time Bank (I) in an already verified DU room.
// Stable IDs 1..5 are the introduction, 6 is the closing line. Decisions
// between 5 and 6 are deliberately excluded. Consume each ID once per room.
export function inspectDuDialogue(rgba, sharedCanvas) {
  const { width, height, data } = rgba ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 768 || height < 432 || !ArrayBuffer.isView(data) ||
      data.BYTES_PER_ELEMENT !== 1 || data.length !== width * height * 4) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas || canvas.width !== width || canvas.height !== height || canvas.gray?.length !== 880 * 495 ||
      !seen(canvas, 'occurrence', .80) || !seen(canvas, 'timeBank', .80) ||
      !seen(canvas, 'partOne', .84) || !seen(canvas, 'arrow', .80) || !emptyOptions(canvas)) return null;
  const matches = [1, 2, 3, 4, 5, 6].filter(id =>
    seen(canvas, 'line' + id, .76) && seen(canvas, 'prior' + id, .76));
  if (matches.length !== 1) return null;
  const at = [(canvas.left + canvas.scale * 725) / width, (canvas.top + canvas.scale * 334) / height];
  if (!at.every(v => Number.isFinite(v) && v > 0 && v < 1)) return null;
  return { kind: 'dialogue', phase: 'timeBank', signature: 'timeBank:' + matches[0], at };
}
