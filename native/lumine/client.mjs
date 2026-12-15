// Windows native inference only. Never start this from openGameSession or the
// browser adapter. Each worker owns one local pipe, with no URL option.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { Buffer } from 'node:buffer';

export const goals = Object.freeze(['approach','align','landmark']);

// Translate a full-frame landmark into the worker's centered 16:9 crop.
export function targetHint(target,width,height) {
  if (![width,height].every(n => Number.isSafeInteger(n) && n>0) ||
      ![target?.x,target?.y].every(n => Number.isFinite(n) && n>=0 && n<=1)) return;
  const s=Math.min(width/16,height/9);
  const normalized=[.5+(target.x-.5)*width/(16*s),.5+(target.y-.5)*height/(9*s)];
  if (normalized.every(n => n>=0 && n<=1)) return normalized.map(n=>Math.round(n*100));
}

export function movement(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const length = Object.keys(value).length;
  if (length === 1 && (value.kind === 'wait' || value.kind === 'decline')) return {kind:value.kind};
  if (length === 3 && value.kind === 'walk' && ['W','A','S','D'].includes(value.key) &&
      Number.isSafeInteger(value.ms) && value.ms > 0 && value.ms <= 198 && value.ms % 33 === 0) {
    return { kind:'walk', key:value.key, ms:value.ms };
  }
  if (length === 2 && value.kind === 'look' && Number.isSafeInteger(value.dx) &&
      value.dx !== 0 && Math.abs(value.dx) <= 120) return {kind:'look', dx:value.dx};
}

export async function createLumineWorker({ home, signal } = {}) {
  if (process.platform !== 'win32') throw Error('windows-required');
  const base = join(home || process.env.STAR_RAIL_VISION_HOME ||
    join(process.env.LOCALAPPDATA, 'StarRailVision'), 'lumine2');
  const spec = JSON.parse(await readFile(new URL('./model.json',import.meta.url),'utf8'));
  const python = join(base,'upstream','server','.venv-windows','Scripts','python.exe');
  signal?.throwIfAborted();
  const child = spawn(python, ['-I','-B','-u','-X','utf8',
    fileURLToPath(new URL('./worker.py', import.meta.url)), base], {
    windowsHide:true, stdio:['pipe','pipe','ignore'], cwd:base,
  });
  const reader = createInterface({input:child.stdout});
  let closed = false, current, end;
  const exited = new Promise(resolve => { end = resolve; });
  function stop() {
    if (closed) return;
    closed = true;
    signal?.removeEventListener('abort', stop);
    reader.close();
    child.stdin.end();
    current?.reject(Error('lumine-stopped'));
  }
  async function close() {
    stop();
    const timer = setTimeout(() => child.kill(), 5000);
    try { await exited; } finally { clearTimeout(timer); }
  }
  signal?.addEventListener('abort', stop, {once:true});
  child.once('close', () => { stop(); end(); });
  for (const stream of [child,child.stdin,child.stdout]) stream.on('error', stop);
  reader.on('line', line => {
    try {
      if (!current || line.length > 1024) return stop();
      const data = JSON.parse(line);
      if (data.error) current.reject(Error(data.error === 'gpu-budget' ? 'gpu-budget' : 'lumine-rejected'));
      else current.resolve(data);
    } catch { stop(); }
  });
  async function exchange(ms, request) {
    if (closed || current) throw Error('lumine-unavailable');
    const timer = setTimeout(stop, ms);
    try {
      return await new Promise((resolve,reject) => {
        current = {resolve,reject};
        if (request) child.stdin.write(JSON.stringify(request)+'\n');
      });
    } finally {
      clearTimeout(timer);
      current = undefined;
    }
  }
  try {
    const info = await exchange(900_000);
    if (info.ready !== spec.revision || info.engine !== spec.serverRevision) throw Error('lumine-version');
    return Object.freeze({
      modelId: info.ready, engine: info.engine, loadMs:info.loadMs, peakMiB:info.peakMiB,
      close,
      async suggest(jpeg,goal,target) {
        if (!goals.includes(goal) || !ArrayBuffer.isView(jpeg) || jpeg.BYTES_PER_ELEMENT !== 1 ||
            jpeg.length > 8_000_000 || jpeg[0] !== 255 || jpeg[1] !== 216) throw Error('invalid-local-observation');
        if (target !== undefined && (!Array.isArray(target) || target.length!==2 ||
            !Array.from(target).every(n => Number.isSafeInteger(n) && n>=0 && n<=100))) throw Error('invalid-target');
        const before = performance.now();
        const data = await exchange(30_000,{goal, target, jpeg:Buffer.from(jpeg).toString('base64')});
        const proposal = movement(data.proposal);
        if (!proposal || !Number.isFinite(data.ms) || data.ms < 0) throw Error('invalid-local-proposal');
        return { proposal, engineMs:data.ms, totalMs:Math.round(performance.now()-before),
          peakMiB:data.peakMiB, readOnly:true };
      },
    });
  } catch (error) {
    await close();
    throw error;
  }
}
