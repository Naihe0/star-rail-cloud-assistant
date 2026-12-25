import { setTimeout as delay } from 'node:timers/promises';
import { classifyGameFrame, createFrameReader } from './observe-game.mjs';
import { isCurrencyOutcome } from './currency.mjs';

const handoff = {
  training: 'daily', assignments: 'daily', supply: 'daily', itemsObtained: 'receipt',
  battle: 'watchBattle', battleResult: 'result', planarResult: 'result', preparation: 'currency',
  currencyGuide: 'currency', currencyResult: 'result', currencyHub: 'currency', currencyBattle: 'watchBattle',
  currencyTracking: 'currency',
  currencyUnit:'currency', currencyGear:'currency', currencyBox:'choice',
  currencyNotice: 'currency', currencyIndex: 'currency',
  activityGuide: 'activity', weeklyRewards: 'weekly', interaction: 'universe',
  choice: 'choice', bossPreview: 'review', planeTransition: 'review', strategy: 'choice', field: 'field', map: 'map', missions: 'missions', story: 'story', duResult: 'receipt',
  survivalIndex: 'stage', stageSetup: 'stage', planarSetup: 'stage', party: 'stage',
};

// Keep coordinates, particle motion and timers out of training sample keys.
async function sampleKey(view) {
  const signals = view.ui && (await import('./ui-signals.mjs')).uiState(view.ui);
  return JSON.stringify([view.kind, view.family, view.stageKind, view.phase, view.jadeAmount,
    view.readyCount, view.activity, view.tiers, view.choiceKind, view.prompt, view.jade,
    view.story?.phase, view.missionTab ?? view.story?.missionTab, view.navigation ?? view.story?.navigation,
    view.optionsVisible, view.skipCandidate,
    view.shop?.offers?.map(o => [o.id, o.name, o.cost]), view.shop?.soldOut, view.shop?.freeRefresh,
    view.targets?.map(t => t.kind), view.cards?.map(c => [c.id, c.status]),
    view.candidates?.map(c => c.name), view.rows?.map(r => [r.name, r.status, r.current]), signals]);
}

export function reviewRegions(view, image) {
  if (view.ui?.covered && view.kind !== 'itemsObtained') return view.ui.reviewRegions;
  if (view.kind === 'strategy' && view.complete && view.advice?.missing?.length) {
    const ids = new Set(view.advice.candidates.filter(c => c.missing.length).map(c => c.id));
    return view.candidates.filter(c => ids.has(c.id)).map(c => c.region);
  }
  if (Array.isArray(view.reviewRegions)) {
    if (view.ui?.pairedCounters && ['stageSetup', 'planarSetup'].includes(view.kind)) {
      return [view.ui.reviewRegions[0], ...view.reviewRegions];
    }
    return view.reviewRegions;
  }
  // Reward pages use a centered 1120 x 630 layout, including on ultrawide tabs.
  function crop(x, y, w, h) {
    const scale = Math.min(image.width / 1120, image.height / 630);
    return { left: Math.round((image.width - 1120 * scale) / 2 + x * scale),
      top: Math.round((image.height - 630 * scale) / 2 + y * scale),
      width: Math.round(w * scale), height: Math.round(h * scale) };
  }
  if (image && view.kind === 'weeklyRewards' && view.unclaimedJade === null) {
    return [crop(47, 260, 1040, 190)];
  }
  if (image && view.kind === 'preparation' && view.shop?.unresolved?.length) {
    return view.shop.unresolved.filter(id => /^s[1-5]$/.test(id))
      .map(id => crop(213 + 156.7 * (Number(id[1]) - 1), 101, 146, 95));
  }
  if (view.kind === 'currencyIndex' && view.category !== 'overview' && !view.name) {
    return [view.category === 'bond' ? crop(260,68,832,512) : crop(808,63,303,494)];
  }
  if (view.kind === 'activityGuide') {
    const regions = view.rows.filter(row => row.status === 'unknown' || row.total === null).map(({ region: [left, top, width, height] }) =>
      ({ left, top, width, height }));
    if (image && view.hasUnknown && !regions.length) return [crop(212, 80, 863, 505)];
    if (image && !view.jade) regions.unshift(crop(212, 80, 863, 110));
    return regions;
  }
  if (view.ui && ['unknown', 'field', 'story', 'interaction'].includes(view.kind)) {
    return view.ui.reviewRegions;
  }
  return [];
}

// Use the last verified frame only. Never latch a box across a fresh capture,
// promote unknown pages, synthesize controls, or replace a rule's text check.
async function enrichReview(frame, view, options, stats, matched) {
  if (!options.inspectUi || frame.observation.screenVerified !== true ||
      (matched && options.uiObjectAssist !== true &&
        !['field', 'story', 'interaction', 'stageSetup', 'planarSetup'].includes(view.kind))) return view;
  const before = performance.now();
  const metrics = stats.ui = { calls: 0, errors: 0, proposals: 0 };
  try {
    const ui = await options.inspectUi(frame.jpeg, frame.rgba);
    metrics.status = ui.status;
    if (ui.status !== 'ready' || !ui.readOnly) return view;
    metrics.calls++;
    const age = (options.now ?? Date.now)() - frame.observation.capturedAt;
    if (!Number.isFinite(age) || age < 0 || age > 15_000) {
      metrics.status = 'stale';
      return view;
    }
    metrics.proposals = ui.objects.length;
    return { ...view, ui };
  } catch {
    metrics.errors++;
    metrics.status = 'unavailable';
    return view;
  } finally {
    metrics.ms = Math.round((performance.now()-before)*10)/10;
  }
}

// A title often becomes readable before the numbers, flags or card text.
// Retry once at another width. Never merge fields from different frames.
function missingDetail(view) {
  if (view.kind === 'activityGuide') return view.hasUnknown;
  if (view.kind === 'weeklyRewards') return view.unclaimedJade === null;
  if (view.kind === 'currencyIndex') return view.category !== 'overview' && !view.name;
  if (view.kind === 'strategy') return !view.complete;
  if (view.kind === 'preparation' && view.shop) return !view.shop.complete;
  return false;
}

// Build a single compact, vertically stacked JPEG. Region metadata is for
// reviewing text only and cannot be used as an input control.
export async function reviewJpeg(image, regions) {
  if (!regions.length || regions.length > 10) throw new RangeError('需要 1 至 10 个复核区域。');
  for (const { left, top, width, height } of regions) {
    if (![left, top, width, height].every(Number.isSafeInteger) || left < 0 || top < 0 ||
        width < 1 || height < 1 || left + width > image.width || top + height > image.height) {
      throw new RangeError('复核区域超出当前画面。');
    }
  }
  const width = Math.max(...regions.map(r => r.width));
  const height = regions.reduce((sum, r) => sum + r.height + 4, -4);
  if (width * height > 4_000_000) throw new RangeError('复核区域过大。');
  const data = new Uint8Array(width * height * 4);
  let y = 0;
  for (const r of regions) {
    for (let j = 0; j < r.height; j++, y++) {
      const from = 4 * ((r.top + j) * image.width + r.left);
      data.set(image.data.subarray(from, from + r.width * 4), y * width * 4);
    }
    y += 4;
  }
  const { default: codec } = await import('jpeg-js');
  return codec.encode({ width, height, data }, 89).data;
}

// Read-only, bounded and attached to the same session lock as the input
// workflows. A handoff label never authorizes a click, movement or keypress.
export async function scanScreen(options) {
  const { expect, maxFrames = expect ? 5 : 3, intervalMs = 240, record, onReview, signal, afterInputAt } = options;
  const wanted = expect === undefined ? [] : Array.isArray(expect) ? [...expect] : [expect];
  if ((expect !== undefined && !wanted.length) ||
      wanted.some(k => typeof k !== 'string' || !Object.hasOwn(handoff, k))) {
    throw new RangeError('请指定可识别的目标页面。');
  }
  if (!Number.isSafeInteger(maxFrames) || maxFrames < 1 || maxFrames > 5 ||
      !Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 1500) {
    throw new RangeError('观察次数应为 1 至 5 次，间隔为 100 至 1500 毫秒。');
  }
  const read = createFrameReader(options);
  const stats = { observations: 0, repeats: 0, skipped: 0, reviews: 0, reviewBytes: 0 };
  let view = { kind: 'unknown' }, current;
  let recheckKind, interruptedBy;
  const preferSmall = options.scope === 'activity' || wanted.includes('activityGuide');
  const index = wanted.includes('currencyIndex') || options.strategy?.family === 'currency' && options.strategy.kind === 'index';
  const widths = index ? [1280,1200] : preferSmall ? [1120, 1200] : [1200, 1120];
  try {
    for (let i = 0; i < maxFrames; i++) {
      signal?.throwIfAborted();
      if (i || afterInputAt === Date.now()) await delay(i ? intervalMs : 16, undefined, { signal });
      const frame = await read(widths[i % 2]);
      stats.observations++;
      if (frame.mode === 'agent' || frame.mode === 'stop') return { ...frame, stats };
      signal?.throwIfAborted();
      if (frame.mode === 'repeat') {
        stats.repeats++;
        continue;
      }
      current = frame;
      view = await classifyGameFrame(frame.rgba, options, stats);
      // A battle observer may be looking for a choice when the final boss
      // ends the run. Surface the result now, without claiming the requested
      // page matched. After a click the previous page may linger on screen.
      if (options.scope === 'battle' && isCurrencyOutcome(view) &&
          wanted.length && !wanted.includes(view.kind) &&
          (afterInputAt === undefined || frame.observation.capturedAt - afterInputAt >= 1500)) {
        interruptedBy=view.kind;
        break;
      }
      if (view.kind !== 'unknown' && (!wanted.length || wanted.includes(view.kind))) {
        if (!missingDetail(view) || recheckKind === view.kind || i + 1 === maxFrames) break;
        recheckKind = view.kind;
      }
      stats.skipped++;
    }
    signal?.throwIfAborted();
    const known = view.kind !== 'unknown';
    const matched = known && (!wanted.length || wanted.includes(view.kind));
    view = await enrichReview(current, view, options, stats, matched);
    signal?.throwIfAborted();
    const covered = view.ui?.covered && view.kind !== 'itemsObtained';
    const partial = covered || missingDetail(view) || !!view.advice?.missing?.length;
    const extraReview = !matched || covered || options.reviewUi === true ||
      !['field', 'story', 'interaction'].includes(view.kind);
    const regions = extraReview ? reviewRegions(view, current.rgba) : (view.reviewRegions ?? []);
    if (record && (known || current.observation.screenVerified === true)) {
      try {
        await record({ jpeg: current.jpeg, auth: 'ready', reason: known ? 'screen-change' : 'unfamiliar-ui',
          stateKey: await sampleKey(view) });
      } catch (error) {
        console.warn(error.message);
      }
    }
    if (onReview && (regions.length || (!matched && current.observation.screenVerified === true))) {
      const crop = regions.length ? await reviewJpeg(current.rgba, regions) : undefined;
      const jpeg = crop && (!view.ui || crop.length < current.jpeg.length) ? crop : current.jpeg;
      signal?.throwIfAborted();
      await onReview(jpeg, { kind: view.kind, regions: jpeg === crop ? regions : [] });
      stats.reviews = 1;
      stats.reviewBytes = jpeg.byteLength;
    }
    let indexStatus;
    if (matched && !covered && !view.assist && current.observation.screenVerified === true &&
        options.onCurrencyView && (view.family === 'currency' || view.kind === 'currencyHub' ||
          view.kind === 'strategy' && view.choiceKind === 'investment')) {
      indexStatus = await options.onCurrencyView(view).catch(()=>({readOnly:true,next:'review-storage'}));
    }
    return { mode: 'agent', ...(indexStatus ? {indexStatus} : {}), ...(interruptedBy ? {interruptedBy} : {}),
      next: (matched || interruptedBy) && !partial ? handoff[view.kind] : 'review', matched, view, stats,
      reason: covered ? '检测到可能遮挡当前页面的弹窗，请核对内容。' :
        interruptedBy ? '货币战争已出现战果，停止等待原目标页并核对本场结果。' :
        !matched ? '未确认目标界面，请核对最新压缩截图。' : view.assist
        ? '模型提示后，规则已在同一帧确认页面。仅供定位，操作前重新读取原画面。' : partial
        ? '已识别页面，仍需复核缺失的细节或本局条件。' : '已识别当前界面，请按任务范围续接。' };
  } catch (error) {
    return { mode: 'agent', reason: error.message, stats };
  }
}
