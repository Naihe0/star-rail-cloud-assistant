import { Buffer } from 'node:buffer';
import { roomTemplates } from './universe-room-templates.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { findOpenDoorGeometry } from './universe-door-geometry.mjs';
import { findWealthChest } from './universe-wealth-vision.mjs';

const prompts = {
  door: 'doorPrompt',
  event: 'eventPrompt',
  wealthChest: 'preciousTreasurePrompt',
  wealthMachine: 'dreamySlotsPrompt',
};
const ids = ['hudExit', 'hudIndex', 'promptKey', 'eventKey', ...Object.values(prompts)];
const patches = Object.fromEntries(ids.map(id => {
  const patch = roomTemplates[id];
  return [id, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }];
}));

function visible(canvas, id, min, radius) {
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      if (scoreUniversePatch(canvas, patches[id], x, y) >= min) return true;
    }
  }
  return false;
}

// The keycap alone does not identify an object or a universe room.
export function hasInteractionKey(canvas, min = .82) {
  return visible(canvas, 'promptKey', min, 2) || visible(canvas, 'eventKey', min, 2);
}

// Read-only evidence for an unfamiliar layout. Both HUD anchors are required:
// ordinary world chests can have the very same F + Precious Treasure strip.
// A label identifies the text only (both picture colors say Occurrence). The
// targets are independent landmarks in full-frame fractions, never click points.
export function inspectInteractionFrame(rgba, sharedCanvas, { includeRoom = false } = {}) {
  const { width, height, data } = rgba ?? {};
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
      !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 || data.length !== 4 * width * height) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas || !visible(canvas, 'hudExit', 0.82, 1) || !visible(canvas, 'hudIndex', 0.82, 1)) return null;

  let prompt = null;
  if (hasInteractionKey(canvas)) {
    const matches = Object.keys(prompts).filter(kind => visible(canvas, prompts[kind], 0.84, 2));
    // An unknown or conflicting prompt can belong to a different nearby object.
    if (matches.length !== 1) return null;
    [prompt] = matches;
  }

  const targets = [];
  const door = findOpenDoorGeometry(canvas);
  if (door) targets.push({ kind: 'door', ...door });
  const chest = findWealthChest(canvas);
  if (chest) targets.push(chest);
  if (!prompt && !targets.length) return includeRoom ? { kind: 'field', family: 'universe' } : null;
  return { kind: 'interaction', prompt, key: prompt ? 'F' : null, targets };
}
