// The Agent writes the explicit one-step approval only after viewing the JPEG.
import { readFile } from 'node:fs/promises';
import { runReviewed } from './review.mjs';

const [path, mode, ...extra] = process.argv.slice(2);
if (!path || path.startsWith('-') || extra.length || !['--replay', '--live'].includes(mode)) {
  throw Error('Usage: node native/run-reviewed.mjs <private-review.json> --replay|--live');
}
const request = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const result = await runReviewed(request, { replay: mode === '--replay' });
console.log(JSON.stringify(result, null, 2));
if (result.mode === 'stop') process.exitCode = 2;
