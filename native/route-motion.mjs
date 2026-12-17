import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import { homedir, platform } from 'node:os';

function visionHome() {
  const env = globalThis.process?.env;
  const base = platform() === 'win32' ? join(homedir(), 'AppData', 'Local') : homedir();
  return env?.STAR_RAIL_VISION_HOME || join(env?.LOCALAPPDATA || base, 'StarRailVision');
}

// Pairing explicitly avoids comparing a new route with an unrelated old frame.
export async function openMotionReader({
  home = visionHome(),
  python = join(home, 'venv', platform() === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
} = {}) {
  const child = spawn(
    python,
    ['-I', '-B', '-u', fileURLToPath(new URL('../vision/route_motion.py', import.meta.url))],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
  );
  const reader = createInterface({ input: child.stdout });
  let pending,
    closed = false;
  function close() {
    if (closed) return;
    closed = true;
    reader.close();
    child.stdin.destroy();
    child.kill();
    pending?.reject(Error('motion-reader-closed'));
  }
  for (const s of [child, child.stdin, child.stdout]) s.on('error', close);
  child.once('exit', close);
  reader.on('line', (line) => {
    if (!pending || line.length > 128) return close();
    pending.resolve(line);
  });
  async function exchange(ms, line) {
    if (closed || pending) throw Error('motion-reader-unavailable');
    const timer = setTimeout(close, ms);
    try {
      return await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        if (line) child.stdin.write(line + '\n');
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }
  if ((await exchange(15000)) !== 'ready') {
    close();
    throw Error('motion-unavailable');
  }
  return {
    close,
    async compare(before, after, turn = 0) {
      if (![0, -1, 1].includes(turn)) throw Error('invalid-motion-turn');
      if (
        ![before, after].every(
          (a) =>
            a instanceof Uint8Array && a.length > 16 && a.length <= 8000000 && a[0] === 255 && a[1] === 216
        )
      )
        throw Error('invalid-motion-frames');
      const result = JSON.parse(
        await exchange(
          2500,
          turn + ' ' + Buffer.from(before).toString('base64') + ' ' + Buffer.from(after).toString('base64')
        )
      );
      if (!Array.isArray(result) || result.length !== 2) return null;
      const measured = result.filter((n) => Number.isFinite(n) && n >= 0);
      // One textured wall is enough to detect change, never to declare a stall.
      if (measured.length === 1 && measured[0] >= 1.25) return measured[0];
      return measured.length === 2 ? Math.max(...measured) : null;
    },
  };
}
