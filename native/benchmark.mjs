// Use a single, static 'end' frame in the isolated replay. No input methods.
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { openNativeSession } from './client.mjs';

const [scope = 'stage', count = '16'] = process.argv.slice(2);
if (!['stage', 'daily', 'battle'].includes(scope) || !/^([4-9]|[1-4]\d|50)$/.test(count)) {
  throw Error('Use a view scope and 4–50 pairs of frames.');
}
const sessions = [], rows = [[], []], seen = new Map();
let transfer;
for (const nativeResize of [false, true]) {
  sessions.push(await openNativeSession({ replay: true, nativeResize,
    verify({ replay, width, height, captureMs }, jpeg) {
      if (replay !== true) throw Error('replay required');
      const fingerprint = createHash('sha256').update(jpeg).digest('hex');
      if (seen.has(nativeResize) && seen.get(nativeResize) !== fingerprint) throw Error('replay changed');
      seen.set(nativeResize, fingerprint);
      transfer = { width, height, captureMs, bytes: jpeg.length };
      return { auth: 'ready', sessionId: 'replay', cycleId: 'benchmark', screenVerified: true, blocker: 'none' };
    }
  }));
}
for (let i = -2; i < Number(count); ++i) {
  for (const index of (i % 2 ? [0, 1] : [1, 0])) {
    const { observe, game } = sessions[index];
    const start = performance.now();
    const frame = await observe({ preferredWidth: 1200 });
    const observed = performance.now();
    const view = await game.inspect(frame.jpeg, { scope, screenAssist: false });
    const end = performance.now();
    if (i >= 0) rows[index].push({ ...transfer, observeMs: observed - start, totalMs: end - start,
      kind: view.kind, stageKind: view.stageKind });
  }
}
function summarize(rows) {
  const { width, height, kind, stageKind } = rows[0];
  const summary = { count: rows.length, width, height, kind, stageKind };
  for (const key of ['captureMs', 'bytes', 'observeMs', 'totalMs']) {
    const values = rows.map(row => row[key]).sort((a, b) => a - b);
    const n = values.length;
    summary[key] = { median: +((values[(n-1)>>1] + values[n>>1])/2).toFixed(1),
      p95: +values[Math.ceil(.95*n)-1].toFixed(1) };
  }
  return summary;
}
const views = new Set(rows.flat().map(r => JSON.stringify([r.kind, r.stageKind, r.width, r.height])));
if (views.size !== 1) throw Error('Recognition or viewport changed between runs');
console.log(JSON.stringify({ scope, baseline: summarize(rows[0]), nativeResize: summarize(rows[1]) }, null, 2));
