// The Agent writes the explicit one-step approval only after viewing the JPEG.
import { readFile } from 'node:fs/promises';
import { runReviewed } from './review.mjs';
import { observationDirectory } from './observation-directory.mjs';

const [path, mode, option, folder, ...extra] = process.argv.slice(2);
if (!path || path.startsWith('-') || !['--replay', '--live'].includes(mode) ||
    (option !== undefined && (option !== '--observation' || mode !== '--live' || !folder || extra.length))) {
  throw Error('Usage: node native/run-reviewed.mjs <private-review.json> --replay|--live [--observation <name>]');
}
const request = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const root = folder ? observationDirectory(folder) : undefined;
const result = await runReviewed(request, { replay: mode === '--replay', reviewRoot: root, observationLog: root });
console.log(JSON.stringify(result, null, 2));
if (result.mode === 'stop') process.exitCode = 2;
