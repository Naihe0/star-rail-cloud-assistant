// Paired JPEG replay. Use a manifest independently checked by ui_signals.py
// evaluate. No input, capture, private screenshots in the report, or browser.
import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { openGameSession } from '../session.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { summarizeScans } from './replay-assist.mjs';

function iou(a,b) {
  const area = box => (box[2]-box[0])*(box[3]-box[1]);
  const xy = [0,1].map(i => Math.max(0, Math.min(a[i+2], b[i+2])-Math.max(a[i], b[i])));
  const overlap = xy[0]*xy[1];
  return overlap / (area(a)+area(b)-overlap);
}

// Single-use matches, also counted separately from the model-only Python report.
export function scoreRegions(items) {
  const counts = new Map();
  function count(kind, key) {
    if (!counts.has(kind)) counts.set(kind, { tp:0, fp:0, fn:0 });
    counts.get(kind)[key]++;
  }
  for (const { truth, objects } of items) {
    const remaining = [...truth];
    for (const {kind,box} of [...objects].sort((a,b) => b.score-a.score)) {
      const scores = remaining.map(([name,...coords]) => name === kind ? iou(coords,box) : 0);
      const best = Math.max(0,...scores);
      if (best >= .5) {
        remaining.splice(scores.indexOf(best),1);
        count(kind, 'tp');
      } else count(kind, 'fp');
    }
    for (const [kind] of remaining) count(kind, 'fn');
  }
  return Object.fromEntries(counts);
}

// null is an explicitly absent amount. Omitted fields are not part of the
// review. Keep values private and count wrong readings separately from misses.
export function scoreAmounts(items) {
  const keys = ['reserve','power','capacity','quote','runs','maximum'];
  const report = {};
  for (const {expected,amounts} of items) {
    if (expected === undefined) continue;
    if (!expected || typeof expected !== 'object' || Array.isArray(expected)) throw Error('invalid-amount-labels');
    for (const [key,value] of Object.entries(expected)) {
      if (!keys.includes(key) || (value !== null && (!Number.isSafeInteger(value) || value < 0))) {
        throw Error('invalid-amount-labels');
      }
      const result = report[key] ??= {present:0,correct:0,missed:0,wrong:0,absent:0,unexpected:0};
      const observed = key === 'capacity' ? amounts?.power?.capacity :
        key === 'maximum' ? amounts?.runs?.maximum : amounts?.[key]?.value;
      if (value === null) {
        result.absent++;
        if (observed !== undefined) result.unexpected++;
      } else {
        result.present++;
        result[observed === undefined ? 'missed' : observed === value ? 'correct' : 'wrong']++;
      }
    }
  }
  return report;
}

async function scan(game, frame, enabled) {
  const { jpeg, width, height } = frame;
  const identity = { sessionId: 'jpeg', cycleId: 'offline' };
  let bytes = 0, cropped = false;
  const start = performance.now();
  const result = await game.scan({ ...identity, maxFrames: 1, uiObjectAssist: enabled,
    observe: () => ({ jpeg, observation: { ...identity, auth: 'ready', blocker: 'none',
      screenVerified: true, coordinateSpace: 'tab-click', capturedAt: Date.now(), width, height } }),
    onReview(image, {regions}) { bytes = image.length; cropped = regions.length > 0; } });
  if (!result.view || result.mode !== 'agent' || (enabled !== false && result.stats.ui?.errors)) {
    throw Error('回放失败，请检查本机模型和输入。');
  }
  return { ...result, calls: result.stats.ui?.calls ?? 0, ms: performance.now()-start, bytes, cropped };
}

export async function replayUi({ frames, root, model, home, screen, evaluation }) {
  const load = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  const rows = await load(frames);
  const dir = await realpath(root);
  const metrics = await load(resolve(evaluation, 'metrics.json'));
  const hashes = (await load(resolve(evaluation, 'predictions.json'))).map(r => r.id);
  if (!rows.length || rows.length !== metrics.images || rows.length !== hashes.length) throw Error('复测数量不符。');
  const classes = new Set(metrics.classes.map(r => r.class));
  if (rows.some(r => r.reviewed === false || ('source_sha256' in r && r.reviewed !== true) ||
      (r.review_classes && (r.review_classes.length !== classes.size ||
        r.review_classes.some(k => !classes.has(k)))))) throw Error('请先核对复测清单及标注范围。');
  const game = await openGameSession({}, { profileFile: new URL('../config/profile.example.json', import.meta.url),
    uiObjectAssist: true, uiModelFile: model, trainingHome: home,
    screenAssist: Boolean(screen), screenModelFile: screen });
  const start = performance.now();
  const status = await game.prepareUiDetector();
  const loadMs = Math.round(performance.now()-start);
  const rules = [], selective = [], forced = [], matches = [], seen = new Set();
  try {
    if (status.status !== 'ready' || status.modelId !== metrics.sha256 ||
        (screen && game.screenModel.status !== 'ready')) throw Error('本地模型与复测报告不匹配。');
    for (const [i,row] of rows.entries()) {
      const path = await realpath(resolve(dir,row.file));
      const rel = relative(dir,path);
      if (isAbsolute(rel) || rel.split(sep)[0] === '..') throw Error('样本目录无效。');
      const jpeg = await readFile(path);
      const digest = createHash('sha256').update(jpeg).digest('hex');
      if (digest !== hashes[i] || seen.has(digest)) throw Error('样本重复或与复测报告不一致。');
      seen.add(digest);
      const {width,height} = await decodeTrainingJpeg(jpeg);
      const frame = {jpeg,width,height};
      // Rotate order to reduce runtime warmup bias.
      const variants = [false, undefined, true];
      for (let j = 0; j < 3; j++) {
        const k = (i+j)%3;
        [rules, selective, forced][k].push(await scan(game,frame,variants[k]));
      }
      const ui = forced[i].view.ui;
      if (!ui || !ui.readOnly) throw Error('缺少只读复测结果。');
      matches.push({expected:row.amounts,amounts:ui.amounts,truth: row.boxes.filter(([k]) => classes.has(k)),
        objects:ui.objects.filter(o => classes.has(o.kind))});
      if ([selective[i],forced[i]].some(v => v.view.kind !== rules[i].view.kind ||
          (v.next !== rules[i].next && v.next !== 'review'))) throw Error('可选辅助改变了主流程授权。');
    }
    const summary = list => {
      const ms = list.flatMap(r => r.calls ? [r.stats.ui.ms] : []).sort((a,b) => a-b);
      return { ...summarizeScans(list), modelMedianMs: ms[Math.floor(ms.length*.5)],
        modelP95Ms: ms[Math.ceil(ms.length*.95)-1],
        extraReview: list.filter((r,i) => r.next === 'review' && rules[i].next !== 'review').length,
        localized: list.filter((r,i) => r.cropped && !rules[i].cropped).length };
    };
    return { status, loadMs, screenAssist: game.screenModel.status, rules: summary(rules),
      selective: summary(selective), forced: summary(forced), regions: scoreRegions(matches),
      amounts:scoreAmounts(matches) };
  } finally {
    await game.closeUiDetector();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = Object.fromEntries(['frames','root','model','home','screen','evaluation']
    .map(key => [key, {type: 'string'}]));
  console.log(JSON.stringify(await replayUi(parseArgs({options}).values),null,2));
}
