// Read-only until the caller verifies a current frame. The worker independently
// verifies child session, game process, window, geometry and one-use ticket.
import { createConnection } from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import { openGameSession } from '../session.mjs';
import { createRouteModel, movement } from './lumine/client.mjs';
import { driveAction, extended } from './lumine/continuous.mjs';

// Frame ownership never crosses a JSON boundary. A new observation, including
// one from a concurrent caller, invalidates the preceding motion proof.
const stamp = Symbol('native-observation');
const motions = new WeakMap();
import { readNativeFeatures } from './lumine-toggle.mjs';
export { readNativeFeatures } from './lumine-toggle.mjs';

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

// One contiguous, reversible gesture inside a reviewed puzzle canvas. No
// standalone button-down/up, coordinates outside the region or replay input.
function dragPoints(path, region, width, height) {
  if (
    !Array.isArray(path) ||
    path.length < 2 ||
    path.length > 16 ||
    !Array.isArray(region) ||
    region.length !== 4 ||
    !Array.from(region).every(Number.isSafeInteger)
  )
    return;
  const [left, top, w, h] = region;
  if (w < 16 || h < 16 || left < 0 || top < 0 || left + w > width || top + h > height) return;
  const coords = [];
  let previous,
    length = 0;
  for (const p of path) {
    if (!Array.isArray(p) || p.length !== 2) return;
    const [x, y] = p;
    if (
      !Number.isSafeInteger(x) ||
      !Number.isSafeInteger(y) ||
      x < left ||
      y < top ||
      x >= left + w ||
      y >= top + h
    )
      return;
    if (previous) {
      const span = Math.hypot(x - previous[0], y - previous[1]);
      if (span < 3) return;
      length += span;
    }
    coords.push(x, y);
    previous = [x, y];
  }
  if (length <= Math.min(2200, 1.5 * width)) return coords.join(' ');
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
  let navigating = false, generation = 0, holding = false;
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
  async function read(preferredWidth, captureOnly = false) {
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
      const gesture = evidence.taskDrag;
      const attack = evidence.taskAttack;
      const flight = evidence.taskFlight;
      const altitude = !replay && flight?.costFree===true && flight.reversible===true &&
        flight.objectiveVerified===true && flight.flightHud===true && flight.bothControls===true &&
        ['up','down'].includes(flight.direction) && !gesture && attack===undefined && !evidence.navigation &&
        !evidence.taskStep && !evidence.taskHotkey ? flight.direction : undefined;
      const fieldAttack = !replay && attack?.kind === 'basic' && attack.costFree === true &&
        attack.objectiveVerified === true && attack.enemyLocked === true && attack.attackIcon === true &&
        attack.inRange === true && !gesture && !evidence.navigation && !evidence.taskHotkey && !evidence.taskStep;
      const drag = !replay && gesture?.costFree===true && gesture.reversible===true
        ? dragPoints(gesture.path,gesture.region,width,height) : undefined;
      if (!captureOnly && evidence.readOnly !== true && (attack === undefined || fieldAttack) &&
          (flight===undefined || altitude)) frame = {
        ticket, width, height, capturedAt, stamp: {}, drag, fieldAttack, altitude,
        taskHotkey: evidence.taskHotkey, stride: evidence.navigation?.allowStride === true,
        continuous: evidence.navigation?.continuous === true,
        taskStep: evidence.taskStep,
      };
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
      if (current.fieldAttack && !input.startsWith('field-attack ')) throw Error('attack-only-frame');
      if (current.altitude && !input.startsWith('altitude ')) throw Error('altitude-only-frame');
      let reply;
      try { reply = await request(input); }
      catch (error) { stopped = true; throw error; }
      if (!matches(reply)) { stopped = true; throw Error('child-changed-after-input'); }
      if (input.startsWith('drive ')) return reply;
    });
  }
  const tab = Object.freeze({
    getAXState: () => exclusive(state),
    getAXStateAndScreenshot: ({ preferredWidth, captureOnly } = {}) =>
      exclusive(() => read(preferredWidth, captureOnly)),
    click: point => perform(({ width, height, ticket }) => {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isSafeInteger) ||
          point[0] < 0 || point[0] >= width || point[1] < 0 || point[1] >= height) throw Error('invalid-client-point');
      return 'click ' + ticket + ' ' + point.join(' ');
    }),
    fieldAttack: (...args) => perform(({ticket,fieldAttack,capturedAt}) => {
      if (args.length || !fieldAttack || now()-capturedAt>650) throw Error('unverified-field-attack');
      return 'field-attack ' + ticket + ' once';
    }),
    changeAltitude: (...args) => perform(({ticket,altitude,capturedAt}) => {
      if (args.length || !altitude || now()-capturedAt>650) throw Error('unverified-flight');
      return 'altitude ' + ticket + ' ' + altitude;
    }),
    drag: path => perform(({width,height,ticket,drag}) => {
      if (!drag || dragPoints(path,[0,0,width,height],width,height)!==drag) throw Error('unverified-task-drag');
      return 'drag ' + ticket + ' ' + drag;
    }),
    step: key => perform(({ticket,taskStep}) => {
      if (replay || !['A','D','S','W'].includes(key) || taskStep?.key !== key ||
          taskStep.costFree !== true || taskStep.reversible !== true) throw Error('unverified-task-step');
      return 'walk ' + ticket + ' ' + key + ' 165';
    }),
    pressKey: (target, key, options = {}) => perform(({ ticket, taskHotkey }) => {
      const taskKey = !replay && taskHotkey === key && ['R','J','M','Space'].includes(key);
      if (target !== null || (!taskKey && !['F4','Escape','V','F'].includes(key)) || Object.keys(options).length) {
        throw Error('unsupported-local-key');
      }
      return 'key ' + ticket + ' ' + key;
    }),
    stop() { frame = undefined; stopped = true; },
  });
  const move = async (value, observation) => {
    let pulse = false;
    const reply = await perform(current => {
      if (current.stamp !== observation?.[stamp]) throw Error('different-motion-frame');
      if (value?.kind === 'drive') {
        const a = driveAction(value, true);
        if (replay || !current.continuous || !a || now()-current.capturedAt > 500)
          throw Error('unsupported-local-drive');
        // Short, straight key presses need no mouse schedule. Keep the same
        // ticket, duration and focus checks and wait for the actual key-up.
        if (!holding && !a.dx && !a.start && a.ms <= 198) {
          pulse = true;
          return 'walk ' + current.ticket + ' W ' + a.ms;
        }
        // Arm cleanup before sending. Even a lost acknowledgement may mean
        // that the worker is holding W on its independent, expiring timer.
        holding = extended(a);
        return ['drive', current.ticket, a.start, a.ms, a.dx].join(' ');
      }
      if (holding) throw Error('release-before-motion');
      if (!replay && current.stride && value?.kind === 'stride' && value.ms === 396 &&
          Object.keys(value).length === 2) return 'stride ' + current.ticket + ' 396';
      const action = movement(value);
      if (action?.kind === 'walk') return 'walk ' + current.ticket + ' ' + action.key + ' ' + action.ms;
      if (action?.kind === 'look' && !replay) return 'look ' + current.ticket + ' ' + action.dx;
      throw Error('unsupported-local-motion');
    }, true);
    return pulse ? { active:false, renewed:false, transport:'walk' } : reply;
  };
  async function brake() {
    if (!holding) return;
    holding = false;
    try {
      // Release does not consume a movement ticket or authorize new input.
      const reply = await request('brake');
      if (!matches(reply) || reply.active !== false || !Number.isSafeInteger(reply.heldMs) || reply.heldMs < 0)
        throw Error('unknown-release');
      return reply;
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  motions.set(tab, {
    move,
    brake,
    freeze(value) { frozen = value; invalidate(); },
    async withMotionFrames(run) {
      if (navigating || busy || frozen || stopped) throw Error('native-not-available');
      invalidate();
      navigating = true;
      try { return await run(); }
      finally {
        try { await brake(); }
        finally { navigating = false; invalidate(); }
      }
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
  routeAssist = false, expectedTakeover, ...options } = {}) {
  if (typeof routeAssist !== 'boolean' || (routeAssist && replay)) throw Error('invalid-route-mode');
  if (['lumineMode','travelLumineMode','routeLumineMode','lumineTakeover'].some(k=>Object.hasOwn(options,k)))
    throw Error('invalid-lumine-mode: use the local takeover toggle');
  if (typeof verify !== 'function') throw new TypeError('需要核验当前客户端画面、账号和周期。');
  if (typeof replay !== 'boolean') throw TypeError('invalid-replay-option');
  const defaults = replay ? {} : await readNativeFeatures();
  const takeover = routeAssist && defaults.lumineTakeover === true;
  if (expectedTakeover !== undefined && expectedTakeover !== takeover) throw Error('lumine-toggle-changed');
  if (options.uiObjectAssist === undefined) options.uiObjectAssist = defaults.uiObjectAssist;
  const tab = await connectChild({ verify, replay });
  if (typeof nativeResize !== 'boolean') throw TypeError('Expected a boolean nativeResize option');
  const captureViewport = nativeResize ? preferredWidth =>
    tab.getAXStateAndScreenshot({ preferredWidth }) : undefined;
  if (!replay && options.captureSession === undefined) {
    options.captureSession = new Intl.DateTimeFormat('sv-SE').format(new Date()) + '-native';
  }
  const game = await openGameSession(tab, replay
    ? { ...options, captureTraining:false, currencyIndexFile:false, profileFile: new URL('../config/profile.example.json', import.meta.url) } : options);
  const observe = game.createObserver(state => {
    const { evidence, width, height, coordinateSpace } = state;
    if (evidence?.screenVerified !== true) return { ...evidence, screenVerified: false };
    return { ...evidence, width, height, coordinateSpace, [stamp]:state[stamp] };
  }, { captureViewport });
  const session = { game, tab, observe };
  if (routeAssist) {
    const { makeRouteRunner } = await import('./route-view.mjs');
    if (takeover) {
      const segment = createRouteModel({home:options.trainingHome});
      session.routeModel = { prepare:segment.prepare, close:segment.close };
      session.travel = makeRouteRunner({ game, tab, motion:motions.get(tab), home:options.trainingHome, segment });
    } else {
      session.travel = makeRouteRunner({ game, tab, motion:motions.get(tab), home:options.trainingHome });
    }
  }
  return session;
}
