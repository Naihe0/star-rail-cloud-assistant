import { makeUniverseCanvas } from './universe-room-vision.mjs';
import { hasInteractionKey } from './interaction-vision.mjs';
import { distanceCaption } from './marker-distance.mjs';
import { amountHints } from './ui-amounts.mjs';

// These are review proposals only. Coordinates are relative to a compressed
// JPEG, never to the input surface. Numeric hints need a separate stroke check.
const floors = Object.freeze({
  reserve_counter: .35, power_counter: .35, action_pill: .35, mission_tracker: .35,
  objective_marker: .15, interaction_prompt: .35, notice_dot: .35, modal_dialog: .30,
  power_quote: .35, run_selector: .35, reward_overlay: .35,
});
const single = new Set(['mission_tracker', 'power_counter', 'reserve_counter', 'interaction_prompt',
  'power_quote', 'run_selector', 'reward_overlay', 'modal_dialog']);

function pixels(c, cx, cy, w, h, predicate) {
  let hits = 0, n = 0;
  for (let y = Math.max(0, Math.floor(cy-h/2)); y < Math.min(495, cy+h/2); y++) {
    for (let x = Math.max(0, Math.floor(cx-w/2)); x < Math.min(880, cx+w/2); x++) {
      const i = (y*880+x)*3;
      if (predicate(c.rgb[i], c.rgb[i+1], c.rgb[i+2])) hits++;
      n++;
    }
  }
  return hits / Math.max(1, n);
}

function region(c, x, y, w, h) {
  const left = Math.max(0, Math.floor(c.left + x*c.scale));
  const top = Math.max(0, Math.floor(c.top + y*c.scale));
  return { left, top, width: Math.min(c.width, Math.ceil(c.left + (x+w)*c.scale))-left,
    height: Math.min(c.height, Math.ceil(c.top + (y+h)*c.scale))-top };
}

const cyan = (r,g,b) => g > 100 && g-r > 12 && b-r > 20;
const purple = (r,g,b) => r > 104 && b-r > 13 && r-g > 13 && b-g > 35;
const yellow = (r,g,b) => r > 165 && g > 112 && r-b > 60;
const red = (r,g,b) => r > 140 && r-g > 65 && r-b > 45;
const light = (r,g,b) => Math.min(r,g,b) > 185 || (r > 204 && g > 136 && b < 156);
const pale = (r,g,b) => Math.min(r,g,b)>145;

// Distinct reward cards leave full-height dark gutters. Ignore those split
// layouts, but keep a single wide panel with a dark row of buttons.
function continuousPanel(c,x,y,w,h) {
  let dark = 0;
  for (let col=4;col<w-4;col+=3) {
    dark = pixels(c,x+col,y+.42*h,3,h*.76,pale) < .09 ? dark+1 : 0;
    if (dark >= 2) return false;
  }
  return true;
}

// At 1280x720 use the actual diamond, before resampling mixes its edges
// with yellow lights. A single amber pixel in this core vetoes the override.
export function blueDiamond(image) {
  if (image?.width !== 1280 || image.height !== 720 || image.data?.length !== 1280 * 720 * 4) return false;
  let blue = 0;
  for (let y = -7; y <= 7; y++)
    for (let x = -7; x <= 7; x++) {
      if (Math.abs(x) + Math.abs(y) > 7) continue;
      const k = ((197 + y) * 1280 + 38 + x) * 4;
      const r = image.data[k],
        g = image.data[k + 1],
        b = image.data[k + 2];
      if (yellow(r, g, b)) return false;
      if (g > 100 && g - r > 17 && b - r > 24) blue++;
    }
  return blue >= 60;
}

// The companion tracker is a purple star in the same fixed HUD slot.
export function companionStar(image) {
  if (image?.width !== 1280 || image.height !== 720 || image.data?.length !== 1280 * 720 * 4) return false;
  let crown = 0, left = 0, right = 0, lower = 0;
  for (let y = -9; y <= 7; y++) for (let x = -9; x <= 9; x++) {
    const k = ((197+y)*1280 + 38+x)*4;
    if (!purple(image.data[k],image.data[k+1],image.data[k+2])) continue;
    if (y < -3 && Math.abs(x) <= 4) crown++;
    if (y >= -5 && y <= 0 && x <= -4) left++;
    if (y >= -5 && y <= 0 && x >= 4) right++;
    if (y > 0 && Math.abs(x) <= 5) lower++;
  }
  return crown >= 9 && left >= 7 && right >= 7 && lower >= 17;
}

function trackerTone(c, checkedBlue, checkedCompanion, image) {
  // A bound companion route has already matched the fixed star silhouette.
  // Yellow scenery showing through the surrounding HUD crop is less specific.
  if (checkedCompanion === true) return 'purple';
  const gold = pixels(c, 26.5, 136, 13, 12, yellow);
  if (gold >= .05) return checkedBlue === true && blueDiamond(image) ? 'blue' : 'gold';
  return pixels(c, 26.5, 136, 13, 12, cyan) >= .19 ? 'blue' : 'unknown';
}

function proposal(c, row, image, checkedBlue, checkedCompanion) {
  const { kind, score, box } = row ?? {};
  if (typeof kind !== 'string' || !Object.hasOwn(floors, kind) ||
      !Number.isFinite(score) || score < floors[kind] || score > 1 ||
      !Array.isArray(box) || box.length !== 4 ||
      !Array.from(box).every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return;
  const [x1,y1,x2,y2] = box;
  const x = (x1*c.width-c.left)/c.scale, y = (y1*c.height-c.top)/c.scale;
  const w = (x2-x1)*c.width/c.scale, h = (y2-y1)*c.height/c.scale;
  const cx = x+w/2, cy = y+h/2;
  if (w < 3 || h < 3 || x < -8 || y < -8 || x+w > 888 || y+h > 503) return;
  const info = { kind, score, box: [...box], region: region(c, x-5, y-4, w+10, h+8) };
  switch (kind) {
    case 'notice_dot':
      if (w > 23 || h > 23 || (cy > 38 && (cx > 155 || cy > 125)) ||
          pixels(c, cx, cy, 10, 10, red) < .25) return;
      info.region = region(c, cx-32, cy-10, 44, 43);
      break;
    case 'mission_tracker':
      if (x > 55 || cy < 105 || cy > 230 || w < 108 || w > 339 || h < 20 || h > 128) return;
      info.tone = trackerTone(c, checkedBlue, checkedCompanion, image);
      break;
    case 'objective_marker':
      if (w < 7 || h < 7 || w > 30 || h > 30 || w/h < .58 || w/h > 1.65 ||
          cx < 10 || cx > 870 || cy < 24 || cy > 464 ||
          (cx < 126 && cy < 125) || (cx < 48 && cy < 155) ||
          pixels(c, cx, cy, 14, 14, checkedCompanion ? purple : cyan) < .12) return;
      info.direction = cx < 396 ? 'left' : cx > 484 ? 'right' : 'center';
      info.region = region(c, cx-30, cy-15, 60, 46);
      info.distanceRegion = region(c, cx-24, cy+7, 48, 18);
      info.meters = distanceCaption(image, (x1+x2)*c.width/2, (y1+y2)*c.height/2, c.scale)?.meters ?? null;
      break;
    case 'interaction_prompt':
      if (cx < 490 || cx > 750 || cy < 178 || cy > 364 || w < 64 || w > 346 || h > 66) return;
      if (x > 510 || x+w < 515 || y > 284 || y+h < 281 || !hasInteractionKey(c, .74)) return;
      info.keyVerified = true;
      break;
    case 'modal_dialog':
      if (Math.abs(cx-440) > 88 || Math.abs(cy-248) > 72 || w < 128 || w > 731 || h < 50 || h > 420) return;
      if (score < .90 && !continuousPanel(c,x,y,w,h)) return;
      info.region = region(c, x-15, y-24, w+30, h+67);
      break;
    case 'reward_overlay':
      if (Math.abs(cx-440) > 70 || Math.abs(cy-248) > 90 || w < 210 || h < 70 || w > 690 || h > 305) return;
      info.region = region(c, Math.min(x, 155), 30, Math.max(w, 570), 366);
      break;
    case 'reserve_counter':
    case 'power_counter':
      if (cx < 315 || cy > 120 || w < 30 || w > 173 || h < 9 || h > 52) return;
      break;
    case 'power_quote':
      if (cx < 369 || cy < 355 || w < 24 || w > 114 || h < 11 || h > 50) return;
      break;
    case 'run_selector':
      if (cx < 480 || cy < 285 || cy > 438 || w < 118 || w > 395 || h < 24 || h > 125) return;
      break;
    case 'action_pill':
      if (cy < 249 || w < 108 || w > 451 || h < 14 || h > 60 || w < 3.7*h ||
          pixels(c, cx, cy, w, h, light) < .53) return;
      break;
  }
  return info;
}

function joinRegions(objects) {
  const left = Math.min(...objects.map(o => o.region.left));
  const top = Math.min(...objects.map(o => o.region.top));
  return { left, top, width: Math.max(...objects.map(o => o.region.left+o.region.width))-left,
    height: Math.max(...objects.map(o => o.region.top+o.region.height))-top };
}

// A slider can be proposed twice with slightly different vertical padding.
// Suppress only highly overlapping crops on this same frame. Distinct rows
// stay ambiguous, and no numeric/resource value is inferred from the box.
function sameSelector(a,b) {
  if (a.kind !== 'run_selector' || b.kind !== a.kind) return false;
  const [x,y,u,v] = a.box, [l,t,r,d] = b.box;
  const common = Math.max(0, Math.min(u,r)-Math.max(x,l)) * Math.max(0, Math.min(v,d)-Math.max(y,t));
  return common / ((u-x)*(v-y)+(r-l)*(d-t)-common) >= .55;
}

// A detector sometimes returns both the full task panel and just its text
// column. Only merge a distinctly weaker, nested duplicate after independent
// verification of the current account, title, objective and tracker icon.
function nestedTracker(inner, outer, tone) {
  if (inner.kind !== 'mission_tracker' || outer.kind !== inner.kind ||
      outer.tone !== tone || inner.tone !== tone || outer.score < .8 ||
      outer.score-inner.score < .18 || inner.score > .68) return false;
  const [x,y,u,v] = inner.box, [l,t,r,b] = outer.box;
  return Math.abs(x-l) < .008 && Math.abs(y-t) < .018 && Math.abs(v-b) < .018 &&
    u <= r+.006 && u-x > (r-l)*.52;
}

// Deduplicate by the kind of evidence, not by the frame's score, timer or
// exact location. A new side of the screen merits one additional sample.
export function uiState(ui) {
  if (!ui?.readOnly || ui.status !== 'ready' || !Array.isArray(ui.objects)) return;
  const tags = ui.objects.map(o => {
    if (o.kind === 'objective_marker') {
      return [o.kind, o.direction, Number.isFinite(o.meters)];
    }
    return [o.kind, o.tone];
  });
  return [Boolean(ui.covered), Boolean(ui.hasKey), [...new Set(tags.map(t => JSON.stringify(t)))].sort()];
}

export function inspectUiSignals(rgba, rows, { checkedBlue, checkedCompanion, matchedTaskHeader, segmentHeader } = {}) {
  const empty = { readOnly: true, objects: [], reviewRegions: [] };
  const { width, height, data } = rgba ?? {};
  if (!Array.isArray(rows) || !rows.length || rows.length > 24 ||
      ![width,height].every(n => Number.isSafeInteger(n) && n > 0) ||
      width*height > 16_000_000 || !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 ||
      data.length !== width*height*4) return empty;
  const c = makeUniverseCanvas(rgba);
  if (!c) return empty;
  checkedCompanion = checkedCompanion === true && companionStar(rgba);
  const mergeTone = segmentHeader === true &&
    (checkedCompanion ? 'purple' : checkedBlue === true && blueDiamond(rgba) && 'blue');
  const valid = rows.map(r => proposal(c, r, rgba, checkedBlue, checkedCompanion)).filter(Boolean).sort((a,b) => b.score-a.score)
    .filter((o,i,all) => !all.slice(0,i).some(other => sameSelector(o,other) ||
      (mergeTone && nestedTracker(o,other,mergeTone))));
  const byKind = k => valid.filter(o => o.kind === k);
  const unique = k => byKind(k).length === 1 ? byKind(k)[0] : undefined;
  const reserve = unique('reserve_counter'), power = unique('power_counter');
  const pair = Boolean(reserve && power && reserve.box[0] < power.box[0] &&
    power.box[0]-reserve.box[2] >= -.015 && power.box[0]-reserve.box[2] <= .065 &&
    Math.abs(reserve.box[1]+reserve.box[3]-power.box[1]-power.box[3]) < .04);
  // A similarly shaped button may display a shop or draw price. Require
  // corroborating counters AND a surrounding light action pill on this frame.
  const withinPill = quote => byKind('action_pill').find(p => p.box[0] < quote.box[0]+.02 &&
    p.box[2] > quote.box[2] && Math.abs(p.box[1]-quote.box[1]) < .035);
  const price = unique('power_quote');
  const pill = pair && price && withinPill(price);
  const tracker = unique('mission_tracker'), prompt = unique('interaction_prompt');
  // A preselected native route can independently compare the full task
  // header with its reviewed frame. Never fabricate a detector box, promote
  // a weak marker, or override an ambiguous/conflicting tracker.
  const candidateHeaders = rows.filter(r => r?.kind === 'mission_tracker' && r.score >= .35);
  const tone = checkedCompanion ? 'purple' : 'blue';
  const weakHeader = tracker?.tone === tone && tracker.score < .50 && candidateHeaders.length === 1;
  const fallback = matchedTaskHeader === true && (checkedCompanion || (checkedBlue === true && blueDiamond(rgba))) &&
    (weakHeader || (!tracker && !candidateHeaders.length));
  const objects = valid.filter(o => (!single.has(o.kind) || unique(o.kind)) &&
    (o.kind !== 'objective_marker' || (tracker?.tone === tone && tracker.score >= .50) ||
      fallback) &&
    (pair || !['power_counter','reserve_counter'].includes(o.kind)) &&
    (pill || !['power_quote','run_selector'].includes(o.kind)));
  const overlays = valid.filter(o => o.kind === 'modal_dialog' || o.kind === 'reward_overlay');
  if (overlays.length) {
    const reviewRegions = overlays.length === 1 ? [overlays[0].region] : [];
    return { readOnly: true, objects: overlays, covered: true, reviewRegions };
  }
  const reviewRegions = [];
  const markers = objects.filter(o => o.kind === 'objective_marker');
  const quote = pill && price, selector = pill && unique('run_selector');
  if (pair) reviewRegions.push(joinRegions([reserve, power]));
  if (quote || selector) {
    // Retain the surrounding label and refill switch, not just the price icon.
    const context = [selector, quote, pill].filter(Boolean);
    reviewRegions.push(joinRegions(context));
  }
  if (tracker) reviewRegions.push(tracker.region);
  if (prompt) reviewRegions.push(prompt.region);
  for (const o of markers.slice(0, 3)) reviewRegions.push(o.region);
  const amounts = pair ? amountHints(rgba,objects,c.scale) : undefined;
  return { readOnly: true, objects, covered: false, reviewRegions, pairedCounters: pair, amounts,
    trackerTone: tracker?.tone, ...(fallback ? { matchedTaskHeader: true } : {}),
    markerCount: markers.length, hasKey: prompt?.keyVerified === true };
}
