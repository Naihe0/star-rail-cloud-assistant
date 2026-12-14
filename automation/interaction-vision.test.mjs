import test from 'node:test';
import assert from 'node:assert/strict';
import { roomTemplates } from './universe-room-templates.mjs';
import { inspectInteractionFrame } from './interaction-vision.mjs';

const hud = ['hudExit', 'hudIndex'];

// Construct only the independent signals under test, with no room title.
function frame(ids, pad = 0) {
  const width = 880 + pad * 2, height = 495;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const id of ids) {
    const { box: [left, top, w, h], grid: [cols, rows], pixels } = roomTemplates[id];
    const gray = Buffer.from(pixels, 'base64');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = gray[Math.floor(y * rows / h) * cols + Math.floor(x * cols / w)];
        const k = 4 * ((top + y) * width + pad + left + x);
        data.set([value, value, value, 255], k);
      }
    }
  }
  return { width, height, data };
}

test('a key and its English label work without a known room title or planned route', () => {
  for (const [id, prompt] of [
    ['doorPrompt', 'door'], ['eventPrompt', 'event'],
    ['preciousTreasurePrompt', 'wealthChest'], ['dreamySlotsPrompt', 'wealthMachine'],
  ]) {
    const ids = [...hud, 'promptKey', id];
    assert.deepEqual(inspectInteractionFrame(frame(ids, 57)),
      { kind: 'interaction', prompt, key: 'F', targets: [] }, id);
    for (const missing of ids) {
      assert.equal(inspectInteractionFrame(frame(ids.filter(name => name !== missing))), null, missing);
    }
  }
});

test('landmarks alone do not imply an F prompt or a preferred target', () => {
  const pad = 31;
  const input = frame(hud, pad);
  const pixel = (x, y, rgb) => input.data.set(rgb, 4 * (y * input.width + pad + x));
  function door(eyes) {
    for (let y = 104; y < 200; y++) {
      for (let x = 308; x < 413; x++) {
        const d = Math.min(...eyes.map(cx => Math.hypot(cx - x, y - 150)));
        const panel = Math.abs(x - 360) < 4 ? [32, 32, 32] : [222, 94, 168];
        pixel(x, y, d < 10 ? [5, 5, 5] : d < 14 ? [245, 245, 245] : panel);
      }
    }
  }
  door([330]);
  assert.equal(inspectInteractionFrame(input), null);
  door([330, 390]);
  for (const cx of [520, 580]) {
    for (let x = cx - 5; x < cx + 5; x++) {
      for (let y = 276; y < 325; y++) {
        pixel(x, y, y < 295 || y >= 315 ? [244, 195, 5] : [200, 28, 97]);
      }
    }
  }
  const result = inspectInteractionFrame(input);
  assert.equal(result.prompt, null);
  assert.equal(result.key, null);
  assert.deepEqual(result.targets.map(t => t.kind), ['door', 'wealthChest']);
  assert.ok(Math.abs(result.targets[0].x * input.width - (pad + 360)) < 1);
  assert.ok(Math.abs(result.targets[1].x * input.width - (pad + 550)) < 1);
});

test('invalid or undersized input lacks evidence', () => {
  for (const rgba of [undefined, {}, frame([]), { width: 880, height: 495, data: new Uint8Array(10) },
    { width: 320, height: 180, data: new Uint8Array(320 * 180 * 4) }]) {
    assert.equal(inspectInteractionFrame(rgba), null);
  }
});
