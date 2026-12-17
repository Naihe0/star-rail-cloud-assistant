// No input capability is requested. Keep the preview outside the training inbox.
import { writeFile, mkdir } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { connectChild } from './client.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { observationDirectory } from './observation-directory.mjs';

const [mode, option, folder, ...extra] = process.argv.slice(2);
if ((mode !== undefined && !['--replay','--route'].includes(mode)) ||
    (option !== undefined && (option !== '--observation' || mode !== '--route' || !folder || extra.length))) {
  throw Error('Expected --replay or --route [--observation <name>]');
}
const dir = folder ? observationDirectory(folder) : new URL('../.local/native/', import.meta.url);
const tab = await connectChild({ replay: mode === '--replay' });
try {
  const { state, screenshot } = await tab.getAXStateAndScreenshot({ preferredWidth: mode === '--route' ? 1280 : 1200 });
  const image = await decodeTrainingJpeg(screenshot);
  if (image.width !== state.jpegWidth || image.height !== state.jpegHeight) throw Error('Window size changed');
  await mkdir(dir, { recursive: true });
  const name = state.replay ? 'replay' : 'preview';
  const preview = new URL(name + '.jpg', dir);
  const reviewId = randomBytes(12).toString('hex');
  await writeFile(preview, screenshot);
  await writeFile(new URL(name + '.json', dir), JSON.stringify({ ...state, reviewId,
    sha256: createHash('sha256').update(screenshot).digest('hex') }));
  console.log(JSON.stringify({ ...state, reviewId, preview: fileURLToPath(preview), bytes: screenshot.length }));
} finally { tab.stop(); }
