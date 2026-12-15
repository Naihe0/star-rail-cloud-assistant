import { Buffer } from 'node:buffer';
import { calyxTemplates } from './calyx-templates.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';

const patches = Object.fromEntries(Object.entries(calyxTemplates).map(([name, patch]) =>
  [name, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

// Read-only result summaries. No counts, resource costs or input positions
// are inferred from a completed challenge.
export function inspectCalyxResult(rgba, sharedCanvas) {
  const { width, height, data } = rgba ?? {};
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
      !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 || data.length !== 4 * width * height) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas) return null;
  const visible = (name, shift = 0, min = 0.78) => {
    for (let y = -2; y <= 2; y++) {
      for (let x = -3; x <= 3; x++) {
        if (scoreUniversePatch(canvas, patches[name], x, y + shift) >= min) return true;
      }
    }
    return false;
  };

  // Exit and One More Time also occur on relic and planar results. Require
  // the cycle count label, outstanding build requirements and team toggle.
  if (['', 'Zh'].some(lang => visible('exit' + lang) && visible('repeat' + lang) &&
      visible('cycle' + lang) && visible('build' + lang) && visible('lineup' + lang) &&
      visible('completed' + lang, 0, 0.84))) {
    return { kind: 'battleResult', family: 'calyx', victory: true };
  }

  // Trials can show Next Challenge or a single centered Exit. Extra goals
  // above Rewards move the title and rewards row in opposite directions.
  const solo = visible('soloExit');
  const paired = !solo && visible('pairedExit') && visible('next') && visible('unlock');
  if ((solo || paired) && ((visible('rewards') && visible('completed', 40, 0.84)) ||
      (solo && visible('unlock') && visible('rewards', 44) && visible('completed', -3, 0.84)))) {
    return { kind: 'battleResult', family: 'challenge', victory: true };
  }
  return null;
}
