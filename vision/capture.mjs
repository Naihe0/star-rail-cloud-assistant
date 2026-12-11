import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import path from 'node:path';
import { types } from 'node:util';

const reasons = new Set(['screen-change', 'unfamiliar-ui', 'action-result', 'hard-negative']);
const sessionPattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:-[a-z0-9_-]{1,48})?$/;

// jpeg is the compressed full game view used for this observation. An explicit
// trainingSample can still select a different frame or a specific sampling reason.
export function withTrainingCapture(observe, record, onError = error => console.warn(error.message)) {
  return async tab => {
    const frame = await observe(tab);
    if (!frame?.trainingSample && !frame?.jpeg) return frame;
    const { trainingSample, jpeg, ...observationFrame } = frame;
    const meta = observationFrame.observation;
    if (meta?.auth !== 'ready' || meta.screenVerified === false ||
        (meta.blocker !== undefined && meta.blocker !== 'none')) return observationFrame;

    const screen = frame.screen ?? frame.view?.screen;
    const stateKey = meta.stateKey;
    if (typeof stateKey !== 'string' || !stateKey.trim()) return observationFrame;
    if (trainingSample || (meta.screenVerified === true && meta.blocker === 'none' &&
        typeof screen === 'string' && screen.trim())) {
      try {
        await record({ jpeg: trainingSample?.jpeg ?? jpeg, auth: meta.auth,
          reason: trainingSample?.reason ?? 'screen-change',
          stateKey: trainingSample ? stateKey : JSON.stringify([screen, stateKey]) });
      } catch (error) {
        onError(error);
      }
    }
    return observationFrame;
  };
}

function defaultTrainingHome() {
  // The CUA REPL exposes node:os but has no global process or node:process.
  const env = globalThis.process?.env;
  if (env?.STAR_RAIL_VISION_HOME) return env.STAR_RAIL_VISION_HOME;
  if (!env && platform() === 'win32') {
    return path.join(homedir(), 'AppData', 'Local', 'StarRailVision');
  }
  return path.join(env?.LOCALAPPDATA ?? homedir(), 'StarRailVision');
}

// Call from the existing screenshot observer after compression. No additional
// capture, model inference or game input takes place here.
export function createTrainingCapture({ session, home = defaultTrainingHome(), limit = 60 } = {}) {
  if (!sessionPattern.test(session) || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('无效的采样会话或上限。');
  }
  const folder = path.join(home, 'incoming', session);
  const seen = new Set();
  let tail = Promise.resolve();

  async function save({ jpeg, auth, reason, stateKey }) {
    if (auth !== 'ready' || !reasons.has(reason) || typeof stateKey !== 'string' || !stateKey.trim()) return 'skipped';
    const key = reason + '/' + stateKey;
    if (seen.has(key)) return 'skipped';
    if (!types.isUint8Array(jpeg) || jpeg.length < 4 ||
        jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg.at(-2) !== 0xff || jpeg.at(-1) !== 0xd9) {
      throw new Error('训练样本需要已压缩的完整 JPEG。');
    }
    await mkdir(folder, { recursive: true });
    if ((await readdir(folder)).filter(name => name.endsWith('.jpg')).length >= limit) return 'limit';
    const id = createHash('sha256').update(jpeg).digest('hex');
    const temp = path.join(folder, randomUUID() + '.part');
    await writeFile(temp, jpeg, { flag: 'wx' });
    try {
      await link(temp, path.join(folder, id + '.jpg'));
      seen.add(key);
      return 'saved';
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      seen.add(key);
      return 'duplicate';
    } finally {
      await unlink(temp);
    }
  }
  return sample => {
    const pending = tail.then(() => save(sample));
    tail = pending.catch(() => {});
    return pending;
  };
}
