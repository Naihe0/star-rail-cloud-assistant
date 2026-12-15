// Read-only until the caller verifies a current frame. The worker independently
// verifies child session, game process, window, geometry and one-use ticket.
import { createConnection } from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import { openGameSession } from '../session.mjs';
import { createLumineWorker, movement } from './lumine/client.mjs';

// Frame ownership never crosses a JSON boundary. A new observation, including
// one from a concurrent caller, invalidates the preceding motion proof.
const stamp = Symbol('native-observation');
const motions = new WeakMap();
const preferences = new URL('../.local/native/features.json', import.meta.url);

// Separate from the shared browser profile. A file can opt into advice, never
// motion. Assist requires a deliberate choice by the live session owner.
export async function readNativeFeatures(file = preferences) {
  let settings;
  try {
    settings = JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
  } catch (error) {
    if (error.code === 'ENOENT' && file === preferences) return {};
    throw error;
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      Object.keys(settings).some(k => !['uiObjectAssist','lumineMode','pauseSteamStartup'].includes(k)) ||
      ('pauseSteamStartup' in settings && typeof settings.pauseSteamStartup !== 'boolean') ||
      ('uiObjectAssist' in settings && typeof settings.uiObjectAssist !== 'boolean') ||
      ('lumineMode' in settings && !['off','shadow'].includes(settings.lumineMode))) {
    throw TypeError('invalid-native-features');
  }
  return settings;
}

function send(pipe, line) {
  if (process.platform !== 'win32' || !/^RailLocal-[a-f0-9]{32}$/.test(pipe)) throw Error('invalid-native-pipe');
  return new Promise((resolve, reject) => {
    const socket = createConnection('\\\\.\\pipe\\' + pipe);
    const timer = setTimeout(() => socket.destroy(Error('native-request-timeout')), 8000);
    let response = '', received = false;
    socket.setEncoding('utf8');
    socket.once('connect', () => socket.write(line + '\n'));
    socket.on('data', chunk => {
      if (received) return;
      response += chunk;
      if (response.length > 12_000_000) return socket.destroy(Error('native-frame-limit'));
      if (!response.endsWith('\n')) return;
      received = true;
      socket.end('1');
      try {
        const reply = JSON.parse(response);
        if (reply.ok !== true) throw Error(reply.error || 'native-action-failed');
        resolve(reply);
      } catch (error) { reject(error); }
    });
    socket.once('close', () => {
      clearTimeout(timer);
      if (!received) reject(Error('native-channel-closed'));
    });
    socket.once('error', reject);
  });
}

function checkBinding(identity) {
  const { parent, session, pid, epoch, replay } = identity;
  if (![parent, session, pid].every(n => Number.isSafeInteger(n) && n > 0) ||
      parent === session || typeof replay !== 'boolean' || typeof epoch !== 'string' ||
      !/^\d{17,19}$/.test(epoch)) throw Error('invalid-session-binding');
  return value => value?.pid === pid && value.session === session && value.parent === parent &&
    value.epoch === epoch && value.replay === replay;
}

// The Windows encoder writes baseline JPEG. Verify the declared dimensions
// before giving any bytes to a verifier, even in the raw preview adapter.
function verifyJpeg(bytes, width, height) {
  if (bytes.length < 16 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) throw Error('not-jpeg');
  let sizeSeen = false;
  for (let i = 2; i + 4 < bytes.length - 2;) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1], length = bytes.readUInt16BE(i + 2);
    if (length < 2 || i + length + 2 >= bytes.length - 2) break;
    if (marker === 0xc0) {
      if (sizeSeen || length < 11 || bytes[i + 4] !== 8 ||
          bytes.readUInt16BE(i + 5) !== height || bytes.readUInt16BE(i + 7) !== width) break;
      sizeSeen = true;
    }
    if (marker === 0xda) {
      if (sizeSeen && length >= 8) return;
      break;
    }
    i += length + 2;
  }
  throw Error('invalid-child-frame');
}

export function createChildAdapter(identity, request, { now = Date.now, verify } = {}) {
  const { parent, session, pid, epoch, replay } = identity;
  const matches = checkBinding(identity);
  let busy = false, frame, stopped = false, account, cycle, frozen = false;
  let navigating = false, generation = 0;
  function invalidate() { generation++; frame = undefined; }
  const defined = value => typeof value === 'string' && value.trim().length > 0;
  const check = data => {
    if (!matches(data)) { stopped = true; throw Error('wrong-native-window'); }
  };
  async function exclusive(fn) {
    if (busy || stopped || frozen) throw Error(stopped ? 'native-stopped' : frozen ? 'native-paused' : 'native-busy');
    busy = true;
    try { return await fn(); }
    catch (e) { frame = undefined; throw e; }
    finally { busy = false; }
  }
  async function state() {
    const result = await request('status');
    check(result);
    if (result.status !== 'active') throw Error(result.status || 'wrong-native-window');
    return { ...result, backend: 'child', parent, epoch };
  }
  async function read(preferredWidth) {
    invalidate();
    const requested = generation;
    if (preferredWidth !== undefined && (!Number.isSafeInteger(preferredWidth) ||
        preferredWidth < 768 || preferredWidth > 4096)) throw Error('invalid-request-width');
    const capturedAt = now();
    const data = await request(preferredWidth === undefined ? 'frame' : 'frame ' + preferredWidth);
    check(data);
    const { width, height, ticket } = data;
    const jpegWidth = Math.min(preferredWidth ?? width, width);
    const jpegHeight = Math.round(height * jpegWidth / width);
    if (![width, height].every(Number.isSafeInteger) ||
        data.jpegWidth !== jpegWidth || data.jpegHeight !== jpegHeight ||
        width < 768 || width > 4096 || height < 400 || height > 2400 ||
        typeof ticket !== 'string' || !/^[a-f0-9]{32}$/.test(ticket) ||
        typeof data.jpeg !== 'string' || data.jpeg.length > 11_000_000) {
      throw Error('invalid-child-frame');
    }
    const screenshot = Buffer.from(data.jpeg, 'base64');
    verifyJpeg(screenshot, jpegWidth, jpegHeight);
    const info = Object.freeze({ backend: 'child', parent, session, pid, epoch, replay,
      width, height, jpegWidth, jpegHeight, capturedAt,
      captureMs: data.elapsed, coordinateSpace: 'tab-click' });
    const evidence = await verify?.(info, Buffer.from(screenshot));
    if (['expired', 'captcha', 'remoteLogin'].includes(evidence?.auth)) stopped = true;
    if (!stopped && requested !== generation) throw Error('native-frame-cancelled');
    if (!stopped && !frozen && evidence?.auth === 'ready' && evidence.blocker === 'none' &&
        evidence.screenVerified === true && defined(evidence.sessionId) && defined(evidence.cycleId)) {
      account ??= evidence.sessionId;
      cycle ??= evidence.cycleId;
      if (account !== evidence.sessionId || cycle !== evidence.cycleId) {
        stopped = true;
        throw Error('native-account-or-cycle-changed');
      }
      if (evidence.readOnly !== true) frame = { ticket, width, height, capturedAt, stamp: {} };
    }
    return { state: { ...info, [stamp]:frame?.stamp, evidence: evidence && Object.freeze({ ...evidence }) }, screenshot };
  }
  function perform(action, motion = false) {
    return exclusive(async () => {
      if (navigating !== motion) throw Error('input-owner-changed');
      const current = frame;
      frame = undefined;
      const age = current && now() - current.capturedAt;
      if (!current || !Number.isSafeInteger(age) || age < 0 || age > 3000) throw Error('missing-or-expired-verification');
      const input = action(current);
      let reply;
      try { reply = await request(input); }
      catch (error) { stopped = true; throw error; }
      if (!matches(reply)) { stopped = true; throw Error('child-changed-after-input'); }
    });
  }
  const tab = Object.freeze({
    getAXState: () => exclusive(state),
    getAXStateAndScreenshot: ({ preferredWidth } = {}) => exclusive(() => read(preferredWidth)),
    click: point => perform(({ width, height, ticket }) => {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isSafeInteger) ||
          point[0] < 0 || point[0] >= width || point[1] < 0 || point[1] >= height) throw Error('invalid-client-point');
      return 'click ' + ticket + ' ' + point.join(' ');
    }),
    pressKey: (target, key, options = {}) => perform(({ ticket }) => {
      if (target !== null || !['F4','Escape','V','F'].includes(key) || Object.keys(options).length) {
        throw Error('unsupported-local-key');
      }
      return 'key ' + ticket + ' ' + key;
    }),
    stop() { frame = undefined; stopped = true; },
  });
  const move = (value, observation) => perform(current => {
    if (current.stamp !== observation?.[stamp]) throw Error('different-motion-frame');
    const action = movement(value);
    if (action?.kind === 'walk') return 'walk ' + current.ticket + ' ' + action.key + ' ' + action.ms;
    if (action?.kind === 'look' && !replay) return 'look ' + current.ticket + ' ' + action.dx;
    throw Error('unsupported-local-motion');
  }, true);
  motions.set(tab, {
    move,
    freeze(value) { frozen = value; invalidate(); },
    async withMotionFrames(run) {
      if (navigating || busy || frozen || stopped) throw Error('native-not-available');
      invalidate();
      navigating = true;
      try { return await run(); }
      finally { navigating = false; invalidate(); }
    },
  });
  return tab;
}

async function endpoint(replay) {
  if (process.platform !== 'win32') throw Error('windows-required');
  const file = join(process.env.LOCALAPPDATA, 'StarRailNative', 'active', replay ? 'replay.json' : 'pipe.json');
  const identity = JSON.parse(await readFile(file,'utf8'));
  if (identity.replay !== replay) throw Error('wrong-native-mode');
  checkBinding(identity);
  return identity;
}

export async function connectChild({ verify, replay = false } = {}) {
  const identity = await endpoint(replay);
  return createChildAdapter(identity, cmd => send(identity.pipe, cmd), { verify });
}

export async function disconnectChild({ replay = false, closeGame = false, expected } = {}) {
  if (typeof closeGame !== 'boolean' || (replay && closeGame)) throw Error('invalid-close-mode');
  const identity = await endpoint(replay);
  if (expected && !checkBinding(expected)(identity)) throw Error('native-binding-changed');
  if (closeGame && !expected) throw Error('explicit-game-binding-required');
  const status = await send(identity.pipe, 'status');
  if (!checkBinding(identity)(status)) throw Error('wrong-native-window');
  if (closeGame && status.status !== 'active') throw Error('game-not-active');
  return send(identity.pipe, closeGame ? 'close-game' : 'stop');
}

export async function openNativeSession({ verify, replay = false, nativeResize = false,
  lumineMode, ...options } = {}) {
  if (typeof verify !== 'function') throw new TypeError('需要核验当前客户端画面、账号和周期。');
  if (typeof replay !== 'boolean') throw TypeError('invalid-replay-option');
  const defaults = replay ? {} : await readNativeFeatures();
  if (lumineMode === undefined) lumineMode = defaults.lumineMode ?? 'off';
  if (options.uiObjectAssist === undefined) options.uiObjectAssist = defaults.uiObjectAssist;
  if (!['off','shadow','assist'].includes(lumineMode)) throw TypeError('invalid-lumine-mode');
  const tab = await connectChild({ verify, replay });
  if (typeof nativeResize !== 'boolean') throw TypeError('Expected a boolean nativeResize option');
  const captureViewport = nativeResize ? preferredWidth =>
    tab.getAXStateAndScreenshot({ preferredWidth }) : undefined;
  if (!replay && options.captureSession === undefined) {
    options.captureSession = new Intl.DateTimeFormat('sv-SE').format(new Date()) + '-native';
  }
  const game = await openGameSession(tab, replay
    ? { ...options, captureTraining:false, profileFile: new URL('../config/profile.example.json', import.meta.url) } : options);
  const observe = game.createObserver(state => {
    const { evidence, width, height, coordinateSpace } = state;
    if (evidence?.screenVerified !== true) return { ...evidence, screenVerified: false };
    return { ...evidence, width, height, coordinateSpace, [stamp]:state[stamp] };
  }, { captureViewport });
  if (lumineMode === 'off') return { game, tab, observe };
  const { createNativeNavigator } = await import('./navigator.mjs');
  const navigation = createNativeNavigator({ game, observe, mode:lumineMode, replay,
    ...motions.get(tab), home: options.trainingHome, startWorker:createLumineWorker });
  return { game, tab, observe, navigation };
}
