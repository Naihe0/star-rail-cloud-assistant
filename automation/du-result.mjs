import { Buffer } from 'node:buffer';
import { resultLabels } from './du-result-labels.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';

const labels = Object.fromEntries(Object.entries(resultLabels).map(([name, patch]) =>
  [name, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

// The end screen is a receipt. Never choose between returning to the menu
// and saving over a planar ornament file on the user's behalf.
export function inspectDuResult(rgba, sharedCanvas) {
  if (!Number.isSafeInteger(rgba?.width) || !Number.isSafeInteger(rgba.height) ||
      rgba.width < 768 || rgba.height < 432 || !ArrayBuffer.isView(rgba.data) ||
      rgba.data.BYTES_PER_ELEMENT !== 1 || rgba.data.length !== rgba.width * rgba.height * 4) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas || canvas.width !== rgba?.width || canvas.height !== rgba?.height ||
      canvas.gray?.length !== 880 * 495) return null;
  const match = (name, min) => {
    for (const dy of [0, -1, 1]) for (const dx of [0, -1, 1]) {
      if (scoreUniversePatch(canvas, labels[name], dx, dy) >= min) return true;
    }
    return false;
  };
  if (!match('success', .86) || !match('report', .82)) return null;
  const receipt = ['', 'Alt', 'Wide', 'WideAlt', 'Fit1200', 'Fit1120', 'Fit960'].some(suffix => {
    const row = suffix.startsWith('Wide') ? suffix : '';
    return match('cycle' + suffix, .82) && match('thirteen' + suffix, suffix === 'Alt' ? .81 : .84) &&
      match('menu' + row, .82) && match('save' + row, .82);
  });
  const ordinary = match('menu', .82) && match('save', .82) && [1200, 1120, 960].some(width =>
    match('ordinary' + width, .84) && match('end' + width, .84));
  if (ordinary === receipt) return null;
  return { kind: 'duResult', phase: 'success', index: 13,
    signature: ordinary ? 'ordinary:13/13' : 'cyclical:13/13' };
}
