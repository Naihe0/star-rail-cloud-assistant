import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { homedir, platform } from 'node:os';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Buffer } from 'node:buffer';

// Run a pinned local checkpoint or the verified optional release parameters.
// The worker has no access to the tab. Allow exactly one JPEG in flight.
function localHome() {
  const env = globalThis.process?.env;
  const base = platform() === 'win32' ? join(homedir(), 'AppData', 'Local') : homedir();
  return env?.STAR_RAIL_VISION_HOME || join(env?.LOCALAPPDATA || base, 'StarRailVision');
}

export const createDuDetector = options => createDetector('du', options);
// The plugin's offline audit worker also supports the verified jade pack.
export const createJadeDetector = options => createDetector('jade', options);
export const createUiDetector = options => createDetector('ui', options);

async function createDetector(family, {
  config = new URL(`../.local/${family}/model.json`, import.meta.url),
  home = localHome(),
  python = join(home, 'venv', platform() === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
} = {}) {
  const { run, sha256 } = JSON.parse((await readFile(config, 'utf8')).replace(/^\uFEFF/, ''));
  if (typeof run !== 'string' || typeof sha256 !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(run) || !/^[a-f0-9]{64}$/.test(sha256)) throw Error(`invalid-${family}-model`);
  const child = spawn(python, ['-u', '-X', 'utf8', fileURLToPath(new URL('./du_worker.py', import.meta.url)), run, sha256, home, family], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const reader = createInterface({ input: child.stdout });
  let active, closed = false;
  function close() {
    if (closed) return;
    closed = true;
    reader.close();
    child.stdin.destroy();
    child.kill();
    active?.reject(Error(`${family}-worker-closed`));
  }
  for (const stream of [child, child.stdin, child.stdout]) stream.on('error', close);
  child.once('exit', close);
  reader.on('line', line => {
    try {
      if (!active || line.length > 8192) return close();
      active.resolve(JSON.parse(line));
    } catch { close(); }
  });
  async function exchange(timeout, bytes) {
    if (closed || active) throw Error(`${family}-worker-unavailable`);
    const timer = setTimeout(close, timeout);
    try {
      return await new Promise((resolve, reject) => {
        active = { resolve, reject };
        if (bytes) child.stdin.write(bytes.toString('base64') + '\n');
      });
    } finally {
      clearTimeout(timer);
      active = null;
    }
  }
  const ready = await exchange(45000);
  if (ready?.ready !== sha256 || ready.family !== family) { close(); throw Error(`${family}-worker-invalid`); }
  return {
    modelId: sha256, device: ready.device, close,
    async detect(jpeg) {
      if (!ArrayBuffer.isView(jpeg) || jpeg.BYTES_PER_ELEMENT !== 1 || !jpeg.length ||
          jpeg.length > 8_000_000) throw Error('invalid-jpeg');
      const result = await exchange(2500, Buffer.from(jpeg));
      if (!Array.isArray(result?.objects) || result.objects.length > 24) throw Error(`invalid-${family}-frame`);
      return result.objects;
    },
  };
}
