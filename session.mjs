import { readFile } from 'node:fs/promises';
import { createWorkflow } from './automation/workflow.mjs';
import { createCuaDriver } from './automation/cua-driver.mjs';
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
      typeof captureTraining !== 'boolean') {
    throw new TypeError('请检查 browserProfile、preferredStageKinds 和 captureTraining。');
  }
  return profile;
}

// tab is a caller-bound game tab. The observer supplies the account alias and
// cycle it actually verified; the workflow independently matches them to intent.
export async function openGameSession(tab, { profileFile, captureSession, trainingHome } = {}) {
  const profile = await readProfile(profileFile);
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: profile.timeZone ?? undefined }).format(new Date());
  const record = profile.captureTraining
    ? createTrainingCapture({ session: captureSession ?? date, home: trainingHome }) : undefined;
  let busy = false;
  return {
    profile, record,
    start({ flow, sessionId, cycleId, plan = {} }) {
      const effectivePlan = flow === 'daily'
        ? { preferredStageKinds: profile.preferredStageKinds, ...plan } : plan;
      const decide = createWorkflow({ flow, sessionId, cycleId, plan: effectivePlan });
      let current;
      let sequence = 0;
      const driver = createCuaDriver(tab, async () => current, { trainingCapture: record });
      return async function step(frame) {
        if (busy) throw new Error('同一会话请逐帧执行。');
        busy = true;
        try {
          sequence++;
          current = { ...frame, flow, observation: { ...frame.observation, sequence },
            controls: (frame.controls ?? []).map(control => ({ ...control, sequence })) };
          const observed = await driver.observe();
          const decision = decide(observed);
          if (decision.mode === 'action') await driver.execute(decision, observed);
          return observed.screen === 'daily.training'
            ? { ...decision, training: observed.daily?.training, cards: observed.daily?.cards,
                cardsComplete: observed.daily?.cardsComplete } : decision;
        } finally {
          busy = false;
        }
      };
    },
  };
}
