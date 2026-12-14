import { readFile } from 'node:fs/promises';
import { createWorkflow } from './automation/workflow.mjs';
import { createCuaDriver } from './automation/cua-driver.mjs';
import { createTabObserver } from './automation/tab-observer.mjs';
import { createTrainingCapture } from './vision/capture.mjs';

const example = new URL('./config/profile.example.json', import.meta.url);
const local = new URL('./.local/profile.json', import.meta.url);
const stageKinds = new Set(['ornament', 'relic', 'calyx']);

export async function readProfile(file = local) {
  const defaults = JSON.parse(await readFile(example, 'utf8'));
  let custom;
  try {
    custom = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT' && file === local) return defaults;
    throw error;
  }
  if (!custom || typeof custom !== 'object' || Array.isArray(custom) ||
      Object.keys(custom).some(key => !Object.hasOwn(defaults, key))) {
    throw new TypeError('本机配置字段请参照 config/profile.example.json。');
  }
  const profile = { ...defaults, ...custom };
  const { timeZone, browserProfile, preferredStageKinds, captureTraining } = profile;
  if (timeZone !== null) {
    if (typeof timeZone !== 'string' || !timeZone.trim()) throw new TypeError('timeZone 需要 IANA 时区。');
    new Intl.DateTimeFormat('en', { timeZone });
  }
  if (browserProfile !== null && (typeof browserProfile !== 'string' || !browserProfile.trim()) ||
      !Array.isArray(preferredStageKinds) || preferredStageKinds.some(kind => !stageKinds.has(kind)) ||
      new Set(preferredStageKinds).size !== preferredStageKinds.length ||
      typeof captureTraining !== 'boolean' || typeof profile.screenAssist !== 'boolean' ||
      typeof profile.duObjectAssist !== 'boolean') {
    throw new TypeError('请检查 browserProfile、preferredStageKinds、captureTraining、screenAssist 和 duObjectAssist。');
  }
  if (!['hybrid', 'agent', 'default'].includes(profile.duStrategyMode)) {
    throw new TypeError('duStrategyMode 支持 hybrid、agent 或 default。');
  }
  return profile;
}

// tab is a caller-bound game tab. The observer supplies the account alias and
// cycle it actually verified; the workflow independently matches them to intent.
export async function openGameSession(tab, { profileFile, captureSession, trainingHome, screenAssist, screenModelFile,
  duObjectAssist, duModelFile } = {}) {
  const profile = await readProfile(profileFile);
  const useDu = duObjectAssist === undefined ? profile.duObjectAssist : duObjectAssist;
  if (typeof useDu !== 'boolean') throw new TypeError('duObjectAssist 应为布尔值。');
  let detector, pendingModel, duStatus = { status: useDu ? 'idle' : 'off' };
  async function prepareDuDetector() {
    if (!useDu || detector || duStatus.status === 'unavailable') return duStatus;
    if (pendingModel) return pendingModel;
    pendingModel = (async () => {
      try {
        const { createDuDetector } = await import('./vision/du-detector.mjs');
        detector = await createDuDetector({ home: trainingHome, config: duModelFile });
        duStatus = { status: 'ready', modelId: detector.modelId, device: detector.device };
      } catch (error) {
        duStatus = { status: 'unavailable', reason: error.code === 'ENOENT' ? 'missing' : 'load-failed' };
      }
      return { ...duStatus };
    })();
    try { return await pendingModel; } finally { pendingModel = undefined; }
  }
  async function closeDuDetector() {
    if (pendingModel) await pendingModel;
    detector?.close();
    detector = undefined;
    duStatus = { status: useDu ? 'idle' : 'off' };
  }
  const enabled = screenAssist === undefined ? profile.screenAssist : screenAssist;
  if (typeof enabled !== 'boolean') throw new TypeError('screenAssist 应为布尔值。');
  let predictScreen, model = { status: 'off' };
  if (enabled) {
    try {
      const { loadScreenModel } = await import('./vision/load-screen.mjs');
      const { createScreenPredictor } = await import('./vision/screen-model.mjs');
      const pack = await loadScreenModel(screenModelFile ?? new URL('./.local/vision/screen-model.bin', import.meta.url));
      predictScreen = createScreenPredictor(pack);
      model = { status: 'ready', modelId: pack.modelId };
    } catch (error) {
      model = { status: 'unavailable', reason: error?.code === 'ENOENT' ? 'missing' : 'load-failed' };
    }
  }
  const assist = options => options?.screenAssist === false ? undefined : predictScreen;
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: profile.timeZone ?? undefined }).format(new Date());
  const record = profile.captureTraining
    ? createTrainingCapture({ session: captureSession ?? date, home: trainingHome }) : undefined;
  let busy = false;
  let stopped;
  let stoppedAuth;
  function checkAuth(auth) {
    if (!stopped && ['expired', 'captcha', 'remoteLogin'].includes(auth)) {
      stoppedAuth = auth;
      stopped = Object.freeze({ mode: 'stop', reason: '登录失效、验证码或异地登录。' });
    }
    return stopped;
  }
  let afterInputAt = -Infinity;
  function readerOptions(options) {
    if (options.afterInputAt !== undefined) {
      if (!Number.isSafeInteger(options.afterInputAt) || options.afterInputAt < 0 ||
          options.afterInputAt > Date.now()) throw new TypeError('需要最近一次输入完成时的毫秒时间戳。');
      // An externally issued shortcut invalidates old frames across workflows too.
      afterInputAt = Math.max(afterInputAt, options.afterInputAt);
    }
    return { ...options, predictScreen: assist(options), record, afterInputAt };
  }
  const inputTab = {
    async pressKey(...args) {
      if (stopped) throw new Error(stopped.reason);
      try {
        return await tab.pressKey(...args);
      } finally {
        afterInputAt = Date.now();
      }
    },
    async click(point) {
      if (stopped) throw new Error(stopped.reason);
      try {
        return await tab.click(point);
      } finally {
        // A failed acknowledgement can still mean the click reached the game.
        afterInputAt = Date.now();
      }
    },
    getAXState: options => tab.getAXState(options),
  };

  async function runExclusive(run) {
    if (stopped) return stopped;
    if (busy) throw new Error('同一会话请逐帧执行。');
    busy = true;
    try {
      const result = await run();
      if (result.mode === 'stop' && !stopped) {
        // Retain the stop across workflow restarts without replaying receipts.
        stopped = Object.freeze({ mode: 'stop', reason: result.reason });
      }
      return stopped && result.mode !== 'stop' ? { ...result, ...stopped } : result;
    } catch (error) {
      if (stopped) return stopped;
      throw error;
    } finally {
      busy = false;
    }
  }
  return {
    profile, record, screenModel: Object.freeze(model),
    prepareDuDetector, closeDuDetector,
    get duModel() { return { ...duStatus }; },
    async inspectDuObjects(jpeg) {
      await prepareDuDetector();
      if (!detector) return { ...duStatus, objects: [] };
      const { candidates } = await import('./automation/du-objects.mjs');
      return { ...duStatus, objects: candidates(await detector.detect(jpeg)) };
    },
    createObserver(verify) {
      if (typeof verify !== 'function') throw new TypeError('需要当前页面核验函数。');
      const observe = createTabObserver(tab, async (...args) => {
        const evidence = await verify(...args);
        checkAuth(evidence?.auth);
        return evidence;
      });
      return async options => {
        const frame = stopped ? null : await observe(options);
        return stopped ? { observation: { auth: stoppedAuth, screenVerified: false }, ...stopped } : frame;
      };
    },
    async inspect(jpeg, options) {
      const { inspectGameFrame } = await import('./automation/observe-game.mjs');
      return inspectGameFrame(jpeg, { ...options, predictScreen: assist(options) });
    },
    async adviseChoice(frame) {
      const { adviseGameChoice } = await import('./automation/game-choices.mjs');
      return adviseGameChoice(frame);
    },
    scan(options) {
      return runExclusive(async () => {
        const { scanScreen } = await import('./automation/screen-scan.mjs');
        return scanScreen(readerOptions(options));
      });
    },
    runDuRooms(options) {
      return runExclusive(async () => {
        const { runDuRooms } = await import('./automation/du-run.mjs');
        const enabled = useDu && options.duObjectAssist !== false;
        if (enabled) await prepareDuDetector();
        const detectObjects = enabled && detector ? detector.detect : undefined;
        const result = await runDuRooms(inputTab, { ...readerOptions(options),
          strategyMode: options.strategyMode === undefined ? profile.duStrategyMode : options.strategyMode, detectObjects });
        if (enabled && (result.mode === 'stop' || result.stats?.detector?.errors)) await closeDuDetector();
        return result;
      });
    },
    runDailyClaims(options) {
      return runExclusive(async () => {
        const { runDailyClaims } = await import('./automation/daily-claims.mjs');
        return runDailyClaims(inputTab, readerOptions(options));
      });
    },
    runBattleResume(options) {
      return runExclusive(async () => {
        const { runBattleResume } = await import('./automation/battle-resume.mjs');
        return runBattleResume(inputTab, readerOptions(options));
      });
    },
    watchBattle(options) {
      return runExclusive(async () => {
        const { watchBattle } = await import('./automation/observe-game.mjs');
        return watchBattle(readerOptions(options));
      });
    },
    start({ flow, sessionId, cycleId, plan = {} }) {
      const effectivePlan = flow === 'daily'
        ? { preferredStageKinds: profile.preferredStageKinds, ...plan } : plan;
      const decide = createWorkflow({ flow, sessionId, cycleId, plan: effectivePlan });
      let current;
      let sequence = 0;
      const driver = createCuaDriver(inputTab, async () => current, { trainingCapture: record });
      return function step(frame) {
        return runExclusive(async () => {
          if (checkAuth(frame?.observation?.auth)) return stopped;
          if (frame?.observation?.capturedAt <= afterInputAt) {
            return { mode: 'agent', reason: '请使用上次点击完成之后的新截图。' };
          }
          sequence++;
          current = { ...frame, flow, observation: { ...frame.observation, sequence },
            controls: (frame.controls ?? []).map(control => ({ ...control, sequence })) };
          const observed = await driver.observe();
          const decision = decide(observed);
          if (decision.mode === 'action') await driver.execute(decision, observed);
          return observed.screen === 'daily.training'
            ? { ...decision, training: observed.daily?.training, cards: observed.daily?.cards,
                cardsComplete: observed.daily?.cardsComplete } : decision;
        });
      };
    },
  };
}
