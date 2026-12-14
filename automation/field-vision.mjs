import { Buffer } from 'node:buffer';
import { fieldTemplates } from './field-templates.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';

const patches = Object.fromEntries(Object.entries(fieldTemplates).map(([name, patch]) =>
  [name, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

// A page label is only a hint for the observer. It cannot establish the
// tracked mission, storyline, destination or permission to interact.
export function inspectFieldFrame(rgba, sharedCanvas) {
  const { width, height, data } = rgba ?? {};
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
      !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 || data.length !== 4 * width * height) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas) return null;
  const visible = (name, min = 0.82) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (scoreUniversePatch(canvas, patches[name], dx, dy) >= min) return true;
      }
    }
    return false;
  };

  // Inventory has a similar top-left title, but lacks the Fate's Atlas button.
  if ((visible('missions', 0.87) || visible('missionsLight', 0.87)) &&
      (visible('atlas', 0.77) || visible('atlasWide', 0.77))) return { kind: 'missions' };
  if (visible('navigation') && visible('mapIcons')) return { kind: 'map' };

  // Team and inventory icons persist inside the universe. Check the Enter
  // chat control separately. Loot receipts can leave all HUD corners visible.
  if (!visible('chat') || !(visible('phone', 0.78) || (visible('team') && visible('bag')))) return null;
  if (visible('receipt', 0.70) || visible('closeText', 0.70)) return null;
  return { kind: 'field' };
}
