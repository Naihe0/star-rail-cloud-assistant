import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { runWorkflow } from './workflow.mjs';

const file = process.argv[2];
if (!file || process.argv.length !== 3) {
  process.stderr.write('用法：node automation/replay.mjs <场景.json>\n');
  process.exitCode = 2;
} else {
  try {
    const { intent, frames, expected, expectedResult } = JSON.parse(await readFile(file, 'utf8'));
    if (!Array.isArray(frames) || !frames.length) throw new Error('缺少演练画面。');
    let i = 0;
    let decisionAt;
    const { steps, result } = await runWorkflow(intent, {
      async observe() {
        const recorded = frames[i++];
        if (!recorded) return;
        decisionAt = recorded.decisionAt ?? recorded.observation?.capturedAt;
        return recorded;
      },
      async execute() {
        // Replaying the supplied observations is deliberately the only effect.
      },
    }, { now: () => decisionAt });
    const actions = steps.filter(step => step.mode === 'action').map(step => step.action);
    process.stdout.write(`${JSON.stringify({ actions, steps, result }, null, 2)}\n`);
    if ((expected !== undefined && !isDeepStrictEqual(actions, expected)) ||
        (expectedResult !== undefined && result.mode !== expectedResult)) {
      process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
