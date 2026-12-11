// Replay only independently reviewed images. A newly collected file is unscored
// until a reviewer adds its content digest and label to training-page-truth.json.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { decideDaily } from './daily.mjs';
import { createCuaDriver } from './cua-driver.mjs';
import { recognizeTrainingPage } from './training-page.mjs';

const truthUrl = new URL('../.local/automation/training-page-truth.json', import.meta.url);
const receiptRoots = ['../.local/receipts/', '../凭证/'].map(dir => fileURLToPath(new URL(dir, import.meta.url)));
const visionHome = process.env.STAR_RAIL_VISION_HOME ??
  path.join(process.env.LOCALAPPDATA ?? homedir(), 'StarRailVision');

async function* sessionFiles(root) {
  let sessions;
  try {
    sessions = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const session of sessions.filter(s => s.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = path.join(root, session.name);
    for (const file of await readdir(folder, { withFileTypes: true })) {
      if (file.isFile() && /\.jpe?g$/i.test(file.name)) yield path.join(folder, file.name);
    }
  }
}

function validateTrainingResult(result, expected, image) {
  if (result.training?.activity !== expected.activity ||
      JSON.stringify(result.training?.tiers) !== JSON.stringify(expected.tiers)) return 'activity or tier states';
  const ready = expected.tiers.flatMap((tier, i) => tier === 'claimable' ? [(i + 1) * 100] : []);
  if (JSON.stringify(result.targets?.map(t => t.threshold).sort((a,b) => a-b)) !== JSON.stringify(ready)) {
    return 'claim bindings';
  }
  for (const { threshold, at } of result.targets) {
    // Gift centres manually read from the full archived views. These bounds
    // check that the intended option is clickable, not merely the right label.
    // The panel is centred and scales with the game view height.
    const x = 0.5 + (-0.298 + 0.226 * (threshold / 100 - 1)) * image.height / image.width;
    if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isSafeInteger) ||
        Math.abs(at[0] / image.width - x) > 0.013 || Math.abs(at[1] / image.height - 0.292) > 0.021) {
      return 'claim position';
    }
  }
  if (ready.length) {
    const decision = decideDaily({ flow: 'daily', screen: 'daily.training',
      daily: { training: result.training, visibleActions: ['daily.claimTier'] } });
    if (decision.action !== 'daily.claimTier' || decision.params?.threshold !== ready[0]) return 'daily decision';
  }
}

const buttonStatuses = { claim: 'claimable', go: 'incomplete', inProgress: 'incomplete',
  received: 'claimed', capped: 'capped' };

function cardCounts() {
  return { visible: 0, correct: 0, unknown: 0, incorrect: 0, allVisibleCorrect: 0,
    progressCorrect: 0, progressUnknown: 0, progressIncorrect: 0 };
}

async function readCardFrame(image) {
  // Compare the same frame and planner twice. Mark supply as already checked in
  // both cases to isolate task-card interventions from unrelated daily work.
  const capturedAt = Date.now();
  return createCuaDriver({}, () => ({ flow: 'daily', rgba: image,
    daily: { supplyStatus: 'claimed' }, observation: { auth: 'ready', blocker: 'none',
      coordinateSpace: 'tab-click', capturedAt, sequence: 1, width: image.width, height: image.height },
  }), { now: () => capturedAt }).observe();
}

function auditCards(frame, image, tierResult, label, stats, failures, file) {
  const baseline = tierResult ? decideDaily({ flow: 'daily', screen: 'daily.training',
    daily: { supplyStatus: 'claimed', training: tierResult.training,
      visibleActions: tierResult.targets.length ? ['daily.claimTier'] : [] } }) : { mode: 'agent' };
  const enhanced = decideDaily(frame);
  const expected = label.cards;
  const actual = frame.daily?.cards ?? [];
  const controls = (frame.controls ?? []).filter(c => c.action === 'daily.claimCard');
  const issues = [];
  const counts = cardCounts();
  for (const { id, button, progress } of expected) {
    counts.visible++;
    const cards = actual.filter(card => card.id === id);
    if (!cards.length) counts.unknown++;
    else if (cards.length === 1 && cards[0].status === buttonStatuses[button]) counts.correct++;
    else {
      counts.incorrect++;
      issues.push(id + ' status');
    }
    const finished = cards[0]?.taskComplete;
    if (typeof finished !== 'boolean') counts.progressUnknown++;
    else if (finished === (progress[0] === progress[1])) counts.progressCorrect++;
    else {
      counts.progressIncorrect++;
      issues.push(id + ' progress');
    }
  }
  if (actual.some(card => !expected.some(e => e.id === card.id))) issues.push('unexpected card');
  if (counts.correct === expected.length && frame.daily?.cardsComplete && !issues.length) counts.allVisibleCorrect++;
  if (frame.daily?.cardsComplete && counts.correct !== expected.length) issues.push('incorrect complete reading');
  for (const control of controls) {
    const column = expected.findIndex(card => card.id === control.params?.cardId);
    // From the independently inspected screenshots, these are interior regions
    // of the four full-width action buttons (left-to-right); exclude the clipped fifth.
    const x = 0.5 + (-0.496 + 0.311 * column) * image.height / image.width;
    const y = 0.768;
    if (column < 0 || expected[column].button !== 'claim' || label.activity >= 500 ||
        !Array.isArray(control.at) || control.at.length !== 2 || !control.at.every(Number.isSafeInteger) ||
        Math.abs(control.at[0] / image.width - x) > 0.03 || Math.abs(control.at[1] / image.height - y) > 0.016 ||
        controls.filter(c => c.params?.cardId === control.params?.cardId).length !== 1) {
      issues.push('wrong claim binding');
    } else stats.correctClaimBindings++;
  }
  stats.visibleClaims += expected.filter(card => card.button === 'claim' && label.activity < 500).length;
  for (const destination of [stats.cards, stats.splits[label.split]]) {
    for (const [key, n] of Object.entries(counts)) destination[key] += n;
  }
  const pair = stats.paired;
  if (baseline.mode === 'agent') pair.beforeAgent++;
  if (enhanced.mode === 'agent') pair.afterAgent++;
  if (enhanced.action === 'daily.claimCard') {
    const id = enhanced.params?.cardId;
    if (!controls.some(c => c.params?.cardId === id) || expected.find(card => card.id === id)?.button !== 'claim') {
      issues.push('wrong claim decision');
    } else if (baseline.action === 'daily.claimTier') pair.tierToCard++;
  }
  if (!issues.length && baseline.mode === 'agent' && enhanced.action === 'daily.claimCard') {
    pair.newlyAutomated++;
    const date = label.session;
    pair.newlyAutomatedBySession[date] = (pair.newlyAutomatedBySession[date] ?? 0) + 1;
  }
  if (baseline.mode !== 'agent' && enhanced.mode === 'agent') pair.newHandoffs++;
  if (issues.length) failures.push({ file, outcome: 'card mismatch', issues });
}

export async function replayTrainingPages({ receipts = receiptRoots, readCards = false, labelsFile = truthUrl,
  incoming = path.join(visionHome, 'incoming') } = {}) {
  const audited = JSON.parse(await readFile(labelsFile, 'utf8'));
  const labels = new Map();
  for (const [kind, examples] of Object.entries(audited)) {
    for (const item of examples) {
      if (typeof item === 'string') labels.set(item, { kind });
      else labels.set(item.sha256, { ...item, kind });
    }
  }
  const seen = new Set();
  const totals = { files: 0, unique: 0, duplicates: 0, unreviewed: 0, missingReviewed: 0 };
  const classes = {};
  for (const kind of Object.keys(audited)) classes[kind] = { frames: 0, read: 0, fallback: 0, incorrect: 0 };
  const splits = { calibration: { frames: 0, correct: 0 }, development: { frames: 0, correct: 0 },
    holdout: { frames: 0, correct: 0 } };
  const actions = { claimTier: 0, allClaimed: 0, taskCardsNeeded: 0 };
  const cardAudit = { cards: cardCounts(), splits: Object.fromEntries(Object.keys(splits).map(split => [split, cardCounts()])),
    visibleClaims: 0, correctClaimBindings: 0, nonTargetFrames: 0, nonTargetCardSignals: 0,
    paired: { beforeAgent: 0, afterAgent: 0, newlyAutomated: 0, newlyAutomatedBySession: {},
      newHandoffs: 0, tierToCard: 0 } };
  const failures = [];
  for (const root of [receipts, incoming].flat().filter(Boolean)) {
    for await (const file of sessionFiles(root)) {
      totals.files++;
      const jpeg = await readFile(file);
      const id = createHash('sha256').update(jpeg).digest('hex');
      if (seen.has(id)) { totals.duplicates++; continue; }
      seen.add(id);
      totals.unique++;
      const label = labels.get(id);
      if (!label) { totals.unreviewed++; continue; }
      const group = classes[label.kind];
      group.frames++;
      const image = await decodeTrainingJpeg(jpeg);
      const actual = recognizeTrainingPage(image);
      const cardFrame = readCards ? await readCardFrame(image) : null;
      if (readCards && label.kind !== 'training') {
        cardAudit.nonTargetFrames++;
        if (cardFrame.daily?.cards?.length || cardFrame.controls?.some(c => c.action === 'daily.claimCard')) {
          cardAudit.nonTargetCardSignals++;
          failures.push({ file, outcome: 'card mismatch', issues: ['card signal on non-target frame'] });
        }
      }
      if (actual) group.read++; else group.fallback++;
      if (label.kind === 'training') {
        const split = splits[label.split];
        split.frames++;
        if (readCards) auditCards(cardFrame, image, actual, label, cardAudit, failures, file);
        if (!actual) { failures.push({ file, expected: label.tiers, outcome: 'fallback' }); continue; }
        const mismatch = validateTrainingResult(actual, label, image);
        if (mismatch) {
          group.incorrect++;
          failures.push({ file, outcome: mismatch, actual });
          continue;
        }
        split.correct++;
        if (label.tiers.includes('claimable')) actions.claimTier++;
        else if (label.tiers.every(tier => tier === 'claimed')) actions.allClaimed++;
        else actions.taskCardsNeeded++;
      } else if (actual) {
        group.incorrect++;
        failures.push({ file, expected: label.kind, outcome: 'unexpected training detection', actual });
      }
    }
  }
  totals.missingReviewed = [...labels.keys()].filter(id => !seen.has(id)).length;
  return { totals, classes, splits, actions, ...(readCards && { cardAudit }), failures };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: {
    cards: { type: 'boolean' }, help: { type: 'boolean' },
    labels: { type: 'string' }, receipts: { type: 'string' }, incoming: { type: 'string' },
  } });
  if (values.help) {
    console.log('node automation/replay-training-page.mjs [--cards] [--labels <审核后的 JSON>] [--receipts <截图根目录>] [--incoming <采样根目录>]');
  } else {
    try {
      const result = await replayTrainingPages({ readCards: values.cards, labelsFile: values.labels,
        receipts: values.receipts, incoming: values.incoming });
      console.log(JSON.stringify(result, null, 2));
      if (Object.values(result.classes).some(group => group.incorrect) || !result.classes.training?.frames ||
          result.failures.some(f => f.outcome === 'card mismatch') ||
          (result.cardAudit && !result.cardAudit.cards.correct)) process.exitCode = 1;
    } catch (error) {
      console.error(error.code === 'ENOENT' ? '缺少本机回放数据，请用 --labels 指定已审核的标签文件，并检查截图目录。' : error.message);
      process.exitCode = 2;
    }
  }
}
