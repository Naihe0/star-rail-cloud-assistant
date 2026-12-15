// Convert a local sequence of reviewed screenshots into an isolated test fixture.
// No input or OS actions are performed here.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';

const [manifest] = process.argv.slice(2);
if (!manifest || process.platform !== 'win32') throw Error('Use a local Windows replay manifest.');
const base = join(process.env.LOCALAPPDATA, 'StarRailNative', 'active');
for (const file of ['replay.json', 'pipe.json']) {
  const exists = await access(join(base, file)).then(() => true, error => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  });
  if (exists) throw Error('Stop the current worker first.');
}
const entries = JSON.parse((await readFile(manifest, 'utf8')).replace(/^\uFEFF/, ''));
if (!Array.isArray(entries) || !entries.length || entries.length > 100 || entries.at(-1).next !== 'end') {
  throw Error('Provide 1–100 JPEG frames. The last one must end the replay.');
}
const steps = [], images = [];
for (const [i, { file, next, x, y, key }] of entries.entries()) {
  if (!['click','frame','walk','end'].includes(next) || next === 'end' && i !== entries.length - 1) throw Error('Invalid step');
  if (next === 'walk' && !['W','A','S','D'].includes(key)) throw Error('Invalid walk key');
  const jpeg = await readFile(resolve(dirname(manifest), file));
  if (jpeg.length > 8_000_000 || jpeg.readUInt16BE(0) !== 0xffd8) throw Error('Expected a compressed JPEG');
  const { width, height } = await decodeTrainingJpeg(jpeg);
  if (width < 768 || height < 400 || width > 1920 || height > 1080) throw Error('Unsupported size');
  if (next === 'click' && (![x, y].every(Number.isSafeInteger) || x < 0 || x >= width || y < 0 || y >= height)) {
    throw Error('Use the expected point in pixels of the corresponding replay JPEG.');
  }
  images.push(jpeg);
  steps.push(next === 'click' ? { next, x, y } : next === 'walk' ? { next, key } : { next });
}
const folder = join(base, 'replay');
await mkdir(folder, { recursive: true });
await writeFile(join(folder, 'steps.json'), '[]');
for (const [index, data] of images.entries()) await writeFile(join(folder, index + '.jpg'), data);
await writeFile(join(folder, 'steps.json'), JSON.stringify(steps));
console.log('Prepared %d isolated frames', steps.length);
