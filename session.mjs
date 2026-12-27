import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createWorkflow } from './automation/workflow.mjs';
import { createCuaDriver } from './automation/cua-driver.mjs';
import { createTabObserver } from './automation/tab-observer.mjs';
import { createTrainingCapture } from './vision/capture.mjs';

const example = new URL('./config/profile.example.json', import.meta.url);
const local = new URL('./.local/profile.json', import.meta.url);
const stageKinds = new Set(['ornament', 'relic', 'calyx']);
const extensionLocks = new WeakMap();

// A platform extension shares the regular observation/input lock and the
// latest input timestamp. It receives no tab, buttons or browser capabilities.
export function runSessionExtension(game, work) {
  const run = extensionLocks.get(game);
  if (!run || typeof work !== 'function') throw TypeError('invalid-session-extension');
  return run(work);
}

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
      typeof profile.duObjectAssist !== 'boolean' || typeof profile.uiObjectAssist !== 'boolean') {
    throw new TypeError('请检查 browserProfile、preferredStageKinds、captureTraining、screenAssist、uiObjectAssist 和 duObjectAssist。');
  }
  if (!['hybrid', 'agent', 'default'].includes(profile.duStrategyMode)) {
    throw new TypeError('duStrategyMode 支持 hybrid、agent 或 default。');
  }
  return profile;
}

// Each model owns a serial local pipe. Resolve lazy starts once per session,
// including a missing checkpoint, so a broken optional model never stalls a loop.
function localDetector(enabled, family, home, config) {
  let worker, pending;
  let calls=0, errors=0;
  let status = { status: enabled ? 'idle' : 'off' };
  async function prepare() {
    if (!enabled || worker || status.status === 'unavailable') return { ...status };
    if (pending) return pending;
    pending = (async () => {
      try {
        const { createDuDetector, createUiDetector } = await import('./vision/du-detector.mjs');
        worker = await (family === 'ui' ? createUiDetector : createDuDetector)({ home, config });
        status = { status: 'ready', modelId: worker.modelId, device: worker.device };
      } catch (error) {
        status = { status: 'unavailable', reason: error.code === 'ENOENT' ? 'missing' : 'load-failed' };
      }
      return { ...status };
    })();
    try { return await pending; } finally { pending = undefined; }
  }
  async function close() {
    if (pending) await pending;
    worker?.close();
    worker = undefined;
    status = { status: enabled ? 'idle' : 'off' };
  }
  const detect=async jpeg=>{
    try { const boxes=await worker.detect(jpeg); calls++; return boxes; }
    catch(e){ errors++; throw e; }
  };
  return { prepare, close, get model() { return { ...status }; }, get detect() { return worker && detect; },
    usage:()=>({calls,errors,status:status.status}) };
}

// tab is a caller-bound game tab. The observer supplies the account alias and
// cycle it actually verified; the workflow independently matches them to intent.
export async function openGameSession(tab, { profileFile, captureTraining, captureSession, trainingHome, screenAssist, screenModelFile,
  duObjectAssist, duModelFile, uiObjectAssist, uiModelFile, currencyIndexFile, storageHome } = {}) {
  const profile = await readProfile(profileFile);
  if (captureTraining !== undefined) {
    if (typeof captureTraining !== 'boolean') throw new TypeError('captureTraining 应为布尔值。');
    profile.captureTraining = captureTraining;
  }
  const useDu = duObjectAssist === undefined ? profile.duObjectAssist : duObjectAssist;
  if (typeof useDu !== 'boolean') throw new TypeError('duObjectAssist 应为布尔值。');
  const useUi = uiObjectAssist === undefined ? profile.uiObjectAssist : uiObjectAssist;
  if (typeof useUi !== 'boolean') throw new TypeError('uiObjectAssist 应为布尔值。');
  const du = localDetector(useDu, 'du', trainingHome, duModelFile);
  const ui = localDetector(useUi, 'ui', trainingHome, uiModelFile);
  const { prepare: prepareDuDetector, close: closeDuDetector } = du;
  async function inspectUiObjects(jpeg, rgba, options) {
    await ui.prepare();
    if (!ui.detect) return { ...ui.model, readOnly: true, objects: [] };
    const { inspectUiSignals } = await import('./automation/ui-signals.mjs');
    if (!rgba) {
      const { decodeTrainingJpeg } = await import('./automation/decode-jpeg.mjs');
      rgba = await decodeTrainingJpeg(jpeg);
    }
    return { ...ui.model, ...inspectUiSignals(rgba, await ui.detect(jpeg), options) };
  }
  const enabled = screenAssist === undefined ? profile.screenAssist : screenAssist;
  if (typeof enabled !== 'boolean') throw new TypeError('screenAssist 应为布尔值。');
  let predictScreen, screenCalls=0, model = { status: 'off' };
  if (enabled) {
    try {
      const { loadScreenModel } = await import('./vision/load-screen.mjs');
      const { createScreenPredictor } = await import('./vision/screen-model.mjs');
      const pack = await loadScreenModel(screenModelFile ?? new URL('./.local/vision/screen-model.bin', import.meta.url));
      const predict = createScreenPredictor(pack);
      predictScreen = image => { const result=predict(image); screenCalls++; return result; };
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
    return { ...options, predictScreen: assist(options), record, afterInputAt,
      currencyIndex:currencyIndexFile===false ? undefined : currencyIndex };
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
    async click(point, options) {
      if (stopped) throw new Error(stopped.reason);
      try {
        return await (options ? tab.click(point,options) : tab.click(point));
      } finally {
        // A failed acknowledgement can still mean the click reached the game.
        afterInputAt = Date.now();
      }
    },
    ...Object.fromEntries(['drag','move'].filter(k=>typeof tab[k]==='function').map(k=>[k,async (...args)=>{
      if (stopped) throw new Error(stopped.reason);
      try { return await tab[k](...args); }
      finally { afterInputAt=Date.now(); }
    }])),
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
  const indexes=new Map();
  let runMemory;
  async function currencyRun(request) {
    if (!runMemory) {
      const {createCurrencyMemory}=await import('./automation/currency-memory.mjs');
      const module=await import('./automation/currency-index.mjs');
      const folder=currencyIndexFile===false ? null :
        dirname(currencyIndexFile ?? module.currencyIndexFile(profileFile ?? local,storageHome));
      runMemory??=createCurrencyMemory(folder);
    }
    return runMemory(request);
  }
  async function currencyIndex(request) {
    const module = await import('./automation/currency-index.mjs');
    if (!module.supportsCurrencyIndex(request)) throw Error('unverified-currency-season');
    const version=request.version;
    if (!indexes.has(version)) {
      const file=currencyIndexFile===false ? null :
        currencyIndexFile ?? module.currencyIndexFile(profileFile ?? local,storageHome,version);
      indexes.set(version,module.createCurrencyIndex(file,version));
    }
    return indexes.get(version)(request);
  }
  async function currencyContext(scope) {
    const { supportsCurrencyIndex } = await import('./automation/currency-index.mjs');
    if (supportsCurrencyIndex(scope)) {
      // Keep observations usable when a local journal needs repair. Never
      // replace an unreadable file or use it to break a scoring tie.
      return currencyIndex({version:scope.version,season:scope.season,op:'context',
        runMode:scope.runMode,kind:scope.kind}).catch(()=>null);
    }
  }
  const game = {
    currencyIndex, currencyRun,
    profile, record, screenModel: Object.freeze(model),
    get modelUsage() { return {screen:{calls:screenCalls,status:model.status},du:du.usage(),ui:ui.usage()}; },
    prepareDuDetector, closeDuDetector,
    get duModel() { return du.model; },
    prepareUiDetector: ui.prepare, closeUiDetector: ui.close,
    get uiModel() { return ui.model; },
    inspectUiObjects: jpeg => inspectUiObjects(jpeg),
    async inspectDuObjects(jpeg) {
      await prepareDuDetector();
      if (!du.detect) return { ...du.model, objects: [] };
      const { candidates } = await import('./automation/du-objects.mjs');
      return { ...du.model, objects: candidates(await du.detect(jpeg)) };
    },
    createObserver(verify, options) {
      if (typeof verify !== 'function') throw new TypeError('需要当前页面核验函数。');
      const observe = createTabObserver(tab, async (...args) => {
        const evidence = await verify(...args);
        checkAuth(evidence?.auth);
        return evidence;
      }, options);
      return async options => {
        const frame = stopped ? null : await observe(options);
        return stopped ? { observation: { auth: stoppedAuth, screenVerified: false }, ...stopped } : frame;
      };
    },
    async inspect(jpeg, options) {
      const { inspectGameFrame } = await import('./automation/observe-game.mjs');
      return inspectGameFrame(jpeg, { ...options, predictScreen: assist(options) });
    },
    async currencyFunding(options) {
      const {currencyFunding}=await import('./automation/currency-coins.mjs');
      return currencyFunding(options);
    },
    async checkCurrencyPlacement(options) {
      const {checkCurrencyPlacement} = await import('./automation/currency-roles.mjs');
      return checkCurrencyPlacement(options);
    },
    async inspectCurrencyRoster(roster, options) {
      const { inspectCurrencyRoster } = await import('./automation/currency-advisor.mjs');
      return inspectCurrencyRoster(roster, options);
    },
    async adviseChoice(frame) {
      if (frame?.family === 'currency') {
        const { adviseCurrency } = await import('./automation/currency-advisor.mjs');
        const extra = await currencyContext(frame);
        const advice = adviseCurrency(frame, extra ?? []);
        if (extra && currencyIndexFile!==false && frame.observed===true) {
          const { reviewedCurrencyOptions } = await import('./automation/currency-index.mjs');
          const seen=reviewedCurrencyOptions(frame);
          if(seen.length){
            const {version,season}=frame;
            const indexStatus=await currencyIndex({version,season,op:'observe',seen})
              .catch(()=>({readOnly:true,next:'review-storage'}));
            return {...advice,indexStatus};
          }
        }
        return extra === null ? { ...advice, indexStatus:{readOnly:true,next:'review-storage'} } : advice;
      }
      const { adviseGameChoice } = await import('./automation/game-choices.mjs');
      return adviseGameChoice(frame);
    },
    scan(options) {
      return runExclusive(async () => {
        const { scanScreen } = await import('./automation/screen-scan.mjs');
        const inspectUi = useUi && options.uiObjectAssist !== false ? inspectUiObjects : undefined;
        const strategy = options.strategy;
        const onCurrencyView = strategy?.family === 'currency' && currencyIndexFile!==false && (async view => {
          const { currencySightings, supportsCurrencyIndex } = await import('./automation/currency-index.mjs');
          if(!supportsCurrencyIndex(strategy))return;
          return currencyIndex({op:'observe', version:strategy.version, season:strategy.season, seen:currencySightings(view)});
        });
        const result = await scanScreen({ ...readerOptions(options), inspectUi, onCurrencyView });
        if (inspectUi && (result.mode === 'stop' || result.stats?.ui?.errors)) await ui.close();
        return result;
      });
    },
    runDuRooms(options) {
      return runExclusive(async () => {
        const { runDuRooms } = await import('./automation/du-run.mjs');
        const enabled = useDu && options.duObjectAssist !== false;
        if (enabled) await prepareDuDetector();
        const detectObjects = enabled ? du.detect : undefined;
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
    ensureBattleControls(options) {
      return runExclusive(async () => {
        const { ensureBattleControls } = await import('./automation/battle-setup.mjs');
        return ensureBattleControls(inputTab, readerOptions(options));
      });
    },
    runBattleResume(options) {
      return runExclusive(async () => {
        const { runBattleResume } = await import('./automation/battle-resume.mjs');
        return runBattleResume(inputTab, readerOptions(options));
      });
    },
    runCurrencyPreparation(options) {
      return runExclusive(async () => {
        const { runCurrencyPreparation } = await import('./automation/currency-run.mjs');
        return runCurrencyPreparation(inputTab, readerOptions({...options,readRun:currencyRun}));
      });
    },
    runCurrencyResults(options) {
      return runExclusive(async () => {
        const { runCurrencyResults } = await import('./automation/battle-resume.mjs');
        return runCurrencyResults(inputTab, readerOptions(options));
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
          if (flow === 'currency' && sequence === 1 && plan.runMode &&
              decision.mode !== 'stop' && frame?.observation?.screenVerified === true &&
              frame.observation.auth === 'ready' && frame.observation.blocker === 'none' &&
              frame.observation.sessionId === sessionId && frame.observation.cycleId === cycleId) {
            const { supportsCurrencyIndex } = await import('./automation/currency-index.mjs');
            if (supportsCurrencyIndex(frame)) {
              // A metadata failure must never replay an input.
              const indexStatus = await currencyIndex({version:frame.version, season:frame.season})
                .catch(() => ({readOnly:true,next:'review-storage'}));
              return {...decision,indexStatus};
            }
          }
          return observed.screen === 'daily.training'
            ? { ...decision, training: observed.daily?.training, cards: observed.daily?.cards,
                cardsComplete: observed.daily?.cardsComplete } : decision;
        });
      };
    },
  };
  extensionLocks.set(game, work => runExclusive(() => work({
    readerOptions, inspectUiObjects, noteInput() { afterInputAt = Math.max(afterInputAt, Date.now()); },
  })));
  return game;
}
