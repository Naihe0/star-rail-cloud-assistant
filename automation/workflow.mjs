import { decideDaily, dailyActions } from './daily.mjs';
import { decideUniverse, universeActions } from './universe.mjs';
import { decideCurrency, currencyActions } from './currency.mjs';

const flows = new Map([
  ['daily', { decide: decideDaily, actions: dailyActions }],
  ['universe', { decide: decideUniverse, actions: universeActions }],
  ['currency', { decide: decideCurrency, actions: currencyActions }],
]);

const waitFor = new Map([
  ['daily.waitForBattle', () => 3000],
  ['universe.wait', decision => decision.params.maxWaitMs],
  ['currency.waitForBattle', decision => decision.params.milliseconds],
]);
const authStops = ['expired', 'captcha', 'remoteLogin'];
const maxObservationAge = 15_000;
const maxUnchangedWait = 120_000;
const maxSteps = 40;
const agent = reason => ({ mode: 'agent', reason });
const text = value => typeof value === 'string' && value.trim().length > 0;

function withIntent(frame, intent) {
  switch (intent.flow) {
    case 'daily':
      return { ...frame, daily: { ...frame.daily, plan: intent.plan } };
    case 'universe':
      return { ...frame, task: intent.plan };
    case 'currency':
      return { ...frame, goal: intent.plan };
  }
}

export function createWorkflow(intent, { now = Date.now } = {}) {
  const flow = flows.get(intent?.flow);
  if (!flow || !text(intent.sessionId) || !text(intent.cycleId) ||
      !intent.plan || typeof intent.plan !== 'object' || Array.isArray(intent.plan)) {
    throw new TypeError('需要已确认的流程、会话标识、周期和任务授权。');
  }
  const scope = structuredClone(intent);
  let previousSequence = 0;
  let previousCapture = -Infinity;
  let lastState;
  let attempted = new Set();
  let waitTotal = 0;
  let terminal;
  const singleBatch = scope.flow === 'daily' && scope.plan.stopAfterBatch === true;
  const entryActions = new Set();
  let entryQuote;
  let exitingBatch = false;

  return function decide(frame) {
    if (terminal) return terminal;
    const end = result => { terminal = result; return result; };
    const observed = frame?.observation;
    if (authStops.includes(observed?.auth)) {
      return end({ mode: 'stop', reason: '检测到登录失效、验证码或异地登录，立即停止。' });
    }
    if (frame?.flow !== scope.flow || observed?.auth !== 'ready' ||
        observed.sessionId !== scope.sessionId || observed.cycleId !== scope.cycleId ||
        observed.screenVerified !== true || !text(observed.stateKey)) {
      return end(agent('流程、账号、周期或当前画面的证据未确认。'));
    }
    if (observed.blocker !== 'none') {
      return end(agent('界面有遮挡、补充体力弹窗或尚未判断的分支。'));
    }
    const age = now() - observed.capturedAt;
    if (!Number.isSafeInteger(observed.capturedAt) || observed.capturedAt < previousCapture ||
        !Number.isFinite(age) || age < 0 || age > maxObservationAge ||
        !Number.isSafeInteger(observed.sequence) || observed.sequence <= previousSequence) {
      return end(agent('需要新截图，当前证据已过期或曾经使用。'));
    }
    previousSequence = observed.sequence;
    previousCapture = observed.capturedAt;
    if (exitingBatch) {
      if (['daily.hud', 'daily.guide', 'daily.staminaGuide', 'daily.training', 'daily.staminaSetup'].includes(frame.screen)) {
        return end({ mode: 'done', reason: '本批挑战已结算，退出后的画面已确认。' });
      }
      return end(agent('本批已结算，需核对退出后的画面。'));
    }
    if (lastState !== observed.stateKey) {
      lastState = observed.stateKey;
      attempted = new Set();
      waitTotal = 0;
    }

    const decision = flow.decide(withIntent(frame, scope));
    if (decision.mode !== 'action') return end(decision);
    if (!flow.actions.includes(decision.action)) return end(agent('操作未列入当前流程的白名单。'));
    if (singleBatch) {
      if (decision.action === 'daily.leaveResult') exitingBatch = true;
      if (decision.action === 'daily.startStage' || decision.action === 'daily.enterStage') {
        if (entryActions.has(decision.action) || entryActions.has('daily.enterStage')) {
          return end(agent('本批已发出入场操作，需确认结算状态。'));
        }
        const { stageId, runs, cost } = decision.params;
        if (entryQuote && (entryQuote.stageId !== stageId || entryQuote.runs !== runs || entryQuote.cost !== cost)) {
          return end(agent('设置页和入场页的关卡、次数或报价发生变化。'));
        }
        entryQuote = { stageId, runs, cost };
        entryActions.add(decision.action);
      }
    }

    const wait = waitFor.get(decision.action);
    if (wait) {
      const milliseconds = wait(decision);
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 1 ||
          milliseconds > 15_000 || waitTotal + milliseconds > maxUnchangedWait) {
        return end(agent('自动战斗或载入超过观察上限，需要判断当前状态。'));
      }
      waitTotal += milliseconds;
      return { ...decision, milliseconds };
    }
    const key = JSON.stringify([decision.action, decision.params ?? null]);
    if (attempted.has(key)) return end(agent('画面未确认上次操作生效，暂停重复点击。'));
    attempted.add(key);
    return decision;
  };
}

export async function runWorkflow(intent, driver, { now = Date.now } = {}) {
  const decide = createWorkflow(intent, { now });
  const steps = [];
  for (let i = 0; i <= maxSteps; i++) {
    try {
      const frame = await driver.observe();
      if (!frame) return { steps, result: agent('缺少操作后的新画面。') };
      const decision = decide(frame);
      if (i === maxSteps && decision.mode === 'action') {
        return { steps, result: agent('已到本批操作上限，从新画面确认下一步。') };
      }
      steps.push({ sequence: frame.observation?.sequence, ...decision });
      if (decision.mode !== 'action') return { steps, result: decision };
      await driver.execute(decision, frame);
    } catch (error) {
      return { steps, result: agent(`读取或执行已暂停，请核对游戏状态。 ${error.message}`) };
    }
  }
}
