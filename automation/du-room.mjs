import { Buffer } from 'node:buffer';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { roomGlyphs } from './du-room-text.mjs';
import { dayText } from './du-daylight.mjs';
import { duplexDigits } from './du-night-street.mjs';
import { stationDigits } from './du-terminal.mjs';
import { streetText } from './du-first-street.mjs';
import { stageGlyphs } from './du-stage-boss.mjs';
import { hotelGlyphs } from './du-hotel-boss.mjs';
import { secondNumbers } from './du-second-numbers.mjs';
import { courtWealth } from './du-court-wealth.mjs';
import { autumnLabels } from './du-autumn-labels.mjs';
import { enemyRibbon } from './du-engagement.mjs';
import { avenueFlank, closePair, closeStreetPanel, findBlueReward, findDuEvent, findPairReward, hotelFlank, hotelPlacard, nearbyHotelPlacard,
  mallFlank, gardenFlank, gardenReturn, gardenStair, nearAvenueEdge, nearWaxMerchant, nearStreetMasks } from './du-room-placards.mjs';
import { pairGlyphs } from './du-reward-pair.mjs';
import { storeGlyphs } from './du-store-title.mjs';
import { avenueGlyphs } from './du-avenue.mjs';
import { makeUniverseCanvas, createRoomInspector, scoreUniversePatch, fragmentGainVisible } from './universe-room-vision.mjs';
import { roomTemplates } from './universe-room-templates.mjs';
import { findOpenDoorGeometry } from './universe-door-geometry.mjs';
import { inspectInteractionFrame } from './interaction-vision.mjs';
import { findWealthChest } from './universe-wealth-vision.mjs';

// Normalized correlation with horizontal edges reduces sensitivity to the
// scenery visible through the translucent header and thin moving highlights.
const glyphs = Object.fromEntries(Object.entries({ ...roomGlyphs, ...dayText, ...streetText, ...duplexDigits, ...stationDigits,
  ...stageGlyphs, ...hotelGlyphs, ...secondNumbers, ...pairGlyphs, ...storeGlyphs, ...avenueGlyphs }).map(([name, [width, data]]) => {
  const gray = Buffer.from(data, 'base64');
  return [name, { width, gray }];
}));
// A third-plane label spans two digits. Retain its first 1 and final 0 as
// separate glyphs so a newly seen number can still be read digit by digit.
for (const [key, patch] of Object.entries(glyphs)) {
  if (key.split('-')[0] !== '10') continue;
  for (const [name, offset, width] of [['ten', 0, 6], ['0', 6, 7]]) {
    const gray = new Uint8Array(10 * width);
    for (let j = 0; j < 10; j++) {
      const start = j * patch.width + offset;
      gray.set(patch.gray.subarray(start, start + width), j * width);
    }
    glyphs[name + '-' + key] = { gray, width };
  }
}
const variants = Object.groupBy(Object.keys(glyphs), name => name.split('-')[0]);
const digits = Object.keys(variants).filter(key => /^[1-9]$/.test(key));
const pairs = Object.keys(variants).filter(key => /^1[0-3]$/.test(key));
const planes = ['first', 'second', 'third'].filter(key => variants[key]);
const domains = ['occurrence', 'aberration', 'combat', 'boss', 'elite', 'wealth', 'reward', 'blank', 'respite', 'store'].filter(key => variants[key]);

function compare(canvas, name, x, y) {
  const { width, gray } = glyphs[name];
  let a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let j = 0, k = 0; j < 10; j++) {
    for (let i = 0; i < width; i++, k++) {
      const n = (y + j) * 880 + x + i;
      const u = gray[k], v = canvas.gray[n];
      a += u; b += v; aa += u * u; bb += v * v; ab += u * v;
      if (i > 0) {
        const du = (u - gray[k - 1]) * .65, dv = (v - canvas.gray[n - 1]) * .65;
        aa += du * du; bb += dv * dv; ab += du * dv;
      }
    }
  }
  const count = width * 10, variance = bb - b * b / count;
  if (variance < 180 * count) return 0;
  return (ab - a * b / count) / Math.sqrt((aa - a * a / count) * variance);
}

function read(canvas, names, x, y, rx = 1, ry = 1) {
  const matches = names.map(name => {
    let best = { name, score: -1 };
    for (let j = y - ry; j <= y + ry; j++) {
      for (let i = x - rx; i <= x + rx; i++) {
        for (const variant of variants[name]) {
          const score = compare(canvas, variant, i, j);
          if (score > best.score) best = { name, score, x: i, y: j };
        }
      }
    }
    return best;
  }).sort((a, b) => b.score - a.score);
  return { ...matches[0], margin: matches[0].score - (matches[1]?.score ?? 0) };
}

export function readDuHeader(canvas) {
  const plane = read(canvas, planes, 27, 8);
  if (plane.score < .65 || plane.margin < .12) return null;
  const first = plane.name === 'first';
  // Locate the denominator independently. In the third plane both the
  // plane name and the two-digit numerator move the slash and room name.
  const third = plane.name === 'third';
  const count = read(canvas, ['slash', 'sep'], first ? 95 : third ? 103 : 107, 8, third ? 5 : 1);
  if (count.score < .67) return null;
  const digit = read(canvas, third ? pairs : digits, count.x - (third ? 13 : 7), count.y, 1, 0);
  const title = read(canvas, domains, count.x + 32, count.y, 2, 0);
  let roomKind = title.score >= .64 && title.margin > .12 ? title.name : null;
  let index = null;
  if (digit.score >= .78 && digit.margin > .09 && first === (Number(digit.name) <= 4)) {
    index = Number(digit.name);
  }
  if (third) {
    const prefix = read(canvas, ['ten'], count.x - 13, count.y, 1, 0);
    const unit = read(canvas, ['0', '1', '2', '3'], count.x - 7, count.y, 1, 0);
    if (prefix.score >= .8 && unit.score >= .82 && unit.margin > .12 && Math.abs(unit.x - prefix.x - 6) <= 1) {
      const decoded = 10 + Number(unit.name);
      index = index && index !== decoded ? null : decoded;
    }
    // A bright background under the first few letters of Respite can
    // resemble the shorter Boss label. A contradictory number cannot
    // authorize a boss encounter in the third plane.
    if (roomKind === 'boss' && index !== 13) roomKind = null;
  }
  return { roomKind, index };
}

// A side-on chest may lose one or both ribbon tips behind a companion.
// Seek both loops or an unbroken sequence of landmarks on the visible side.
// A lone yellow glint, the dark cabinet or the open pink door is insufficient.
function coveredChest(c) {
  const spawn = spawnChest(c);
  if (spawn) return spawn;
  const [gold, pink, red, dark] = Array.from({ length: 4 }, () => new Uint32Array(881 * 496));
  for (let y = 0; y < 446; y++) {
    let g1 = 0, p1 = 0, r1 = 0, d1 = 0;
    for (let x = 0; x < 880; x++) {
      const j = (y * 880 + x) * 3;
      const r = c.rgb[j], g = c.rgb[j + 1], b = c.rgb[j + 2];
      if (r > 178 && g > 101 && r > g + 12 && g > b + 48) g1++;
      if (r > 120 && r > g + 69 && b > g + 67) p1++;
      if (r > 142 && r > g + 85 && r > b + 50) r1++;
      if (r < 78 && g < 78 && b < 94) d1++;
      const i = (y + 1) * 881 + x + 1;
      gold[i] = g1 + gold[i - 881];
      pink[i] = p1 + pink[i - 881];
      red[i] = r1 + red[i - 881];
      dark[i] = d1 + dark[i - 881];
    }
  }
  function ratio(mask, x, y, w, h) {
    const l = Math.round(x - w / 2), r = Math.round(x + w / 2);
    const t = Math.round(y - h / 2) * 881, b = Math.round(y + h / 2) * 881;
    return (mask[b + r] + mask[t + l] - mask[t + r] - mask[b + l]) * 881 / ((r - l) * (b - t));
  }
  const candidates = [];
  const clasps = [];
  for (let gap = 41; gap < 174; gap *= 1.12) {
    const step = Math.round(.07 * gap);
    // A low, narrow strip of yellow in a raised lid is not a distant bow.
    for (let y = 135; y + gap * .7 < 425 && y < 203 + gap * .48; y += step) {
      for (let x = 223; x <= 657; x += step) {
        const left = ratio(gold, x - gap * .45, y, gap * .31, gap * .35);
        const right = ratio(gold, x + gap * .45, y, gap * .31, gap * .35);
        const centerBand = ratio(red, x, y + gap * .07, gap * .18, gap * .17);
        if (Math.max(left, right) < .34 && centerBand < .55) continue;
        // The two black tabs straddle a vertical red clasp. Confirm the
        // cabinet and a gold wing separately if a moving blade hides the hem.
        const lock = ratio(red, x, y - gap * .05, gap * .10, gap * .12);
        if (Math.max(left, right) > .4 && lock > .68) {
          const tabs = Math.min(ratio(dark, x - gap * .125, y - gap * .07, gap * .06, gap * .1),
            ratio(dark, x + gap * .125, y - gap * .07, gap * .06, gap * .1));
          const face = ratio(dark, x, y - gap * .53, gap * .35, gap * .28);
          const trim = Math.max(ratio(pink, x - gap * .7, y - gap * .12, gap * .12, gap * .32),
            ratio(pink, x + gap * .7, y - gap * .12, gap * .12, gap * .32));
          // A chest in front of the ticket gates has no dark cabinet
          // behind it. Its white stars sit inside the gold wings with
          // red fabric below and a gold foot at the lower outer edge.
          if (tabs > .45 && Math.min(left, right) > .48 && centerBand > .55 &&
              ratio(pink, x, y - gap * .20, gap * .30, gap * .09) > .28) {
            const base = ratio(red, x, y + gap * .53, gap * .60, gap * .11);
            const foot = Math.max(...[-1, 1].map(s =>
              ratio(gold, x + s * gap * .54, y + gap * .64, gap * .12, gap * .10)));
            const side = Math.round(gap * .14);
            const stars = [-1, 1].every(s => countPixels(c, Math.round(x + s * gap * .22 - side / 2),
              Math.round(y + gap * .31 - side / 2), side, side,
              (r, g, b) => r > 163 && g > 120 && b > 150) > side * side * .3);
            if (stars && base > .46 && foot > .50) {
              clasps.push({ x, y, gap, score: left + right + tabs + base + foot });
            }
          }
          if (tabs > .60 && face > .90 && Math.max(left, right) > .70 && gap < 59) {
            // At a distance a companion may cover both pink seams and one wing.
            clasps.push({ x, y, gap, score: tabs + face + lock + Math.max(left, right) });
          } else if (tabs > .40 && face > .5 && (trim > .24 || Math.min(left, right) > .4)) {
            clasps.push({ x, y, gap, score: left + right + trim + tabs + face });
          }
        }
        for (const side of [-1, 1]) {
          // At spawn the avatar can hide a whole wing. Verify the same-side
          // loop, two separate trim segments, red fabric and gold foot.
          const wing = side < 0 ? left : right;
          if (wing < .3 && centerBand < .55) continue;
          const trim = ratio(pink, x + side * gap * .70, y, gap * .09, gap * .39);
          const hem = ratio(pink, x + side * gap * .65, y + gap * .42, gap * .08, gap * .21);
          const panel = ratio(red, x + side * gap * .43, y + gap * .44, gap * .19, gap * .16);
          const foot = ratio(gold, x + side * gap * .47, y + gap * .60, gap * .17, gap * .13);
          // From the side, require every feature on the same half, from
          // the black clasp and magenta curl down to the red base and foot.
          if (wing > .65 && lock > .65 && centerBand > .66 && gap >= 59 &&
              ratio(dark, x + side * gap * .12, y - gap * .075, gap * .06, gap * .12) > .48 &&
              ratio(pink, x + side * gap * .20, y - gap * .23, gap * .22, gap * .09) > .29 &&
              ratio(gold, x + side * gap * .51, y + gap * .10, gap * .12, gap * .20) > .80) {
            const tip = ratio(gold, x + side * gap * .52, y + gap * .64, gap * .12, gap * .1);
            const seam = ratio(red, x + side * gap * .25, y + gap * .54, gap * .32, gap * .10);
            const d = Math.round(gap * .17);
            const star = countPixels(c, Math.round(x + side * gap * .22 - d / 2),
              Math.round(y + gap * .32 - d / 2), d, d, (r, g, b) => r > 163 && g > 120 && b > 150);
            if (seam > .55 && tip > .52 && star > d * d * .35) {
              clasps.push({ x, y, gap, score: wing + lock + seam + tip + star / (d * d) });
            }
          }
          if (wing >= .7 && trim >= .58 && hem >= .48 && panel >= .58 && foot >= .48) {
            candidates.push({ x, y, gap, score: .74 * (wing + trim + hem + panel + foot) });
          }
          if (trim >= .48 || hem >= .57) {
            // The companion can hide the red panel. Require the dark cabinet
            // over this particular chest plus the upper seam and yellow flap.
            const cabinet = ratio(dark, x, y - gap * .55, gap * .43, gap * .32);
            const border = Math.min(ratio(dark, x - gap * .56, y - gap * .55, gap * .2, gap * .27),
              ratio(dark, x + gap * .56, y - gap * .55, gap * .2, gap * .27));
            const flap = ratio(gold, x + side * gap * .52, y, gap * .16, gap * .31);
            const seam = ratio(pink, x + side * gap * .68, y - gap * .23, gap * .08, gap * .13);
            const top = ratio(gold, x + side * gap * .46, y - gap * .14, gap * .16, gap * .16);
            // A crossing blade can split a loop completely while the pink
            // top curl, foot, gold upper corner and red central clasp remain.
            if (centerBand >= .55 && cabinet >= .57 && border < .38 && trim > .47 &&
                top > .42 && hem > .50 && foot > .40) {
              candidates.push({ x, y, gap, score: .72 * (centerBand + cabinet + trim + top + hem + foot) });
            }
            if (border < .38 && seam >= .48 && ((cabinet >= .53 && (flap >= .61 || (hem >= .68 && foot >= .42))) ||
                (gap < 70 && cabinet > .18 && trim > .62 && wing > .71 && top > .70 && flap > .72))) {
              candidates.push({ x, y, gap, score: .87 * (wing + cabinet + seam + Math.max(hem, trim) + Math.max(flap, foot)) });
            }
          }
        }
        if (Math.min(left, right) < .55) continue;
        const middle = ratio(gold, x, y, gap * .26, gap * .33);
        if (middle > .18) continue;
        const trim = Math.max(...[-1, 1].map(s => ratio(pink, x + s * gap * .72, y, gap * .10, gap * .39)));
        if (trim < .54) continue;
        // At close range the avatar may cover the center of the fabric.
        // Require red below both loops, plus a gold foot below either side.
        if (gap > 80 && Math.min(left, right) > .64) {
          const ends = Math.min(...[-1, 1].map(s => ratio(red, x + s * gap * .48, y + gap * .47, gap * .14, gap * .12)));
          const foot = Math.max(...[-1, 1].map(s => ratio(gold, x + s * gap * .48, y + gap * .59, gap * .14, gap * .12)));
          if (ends > .6 && foot > .5) {
            candidates.push({ x, y, gap, score: left + right + trim + ends + foot - middle });
          }
        }
        const base = ratio(red, x, y + gap * .52, gap * .82, gap * .17);
        if (base < .43) continue;
        candidates.push({ x, y, gap, score: left + right + trim + base - middle });
      }
    }
  }
  // A single loop can resemble a smaller chest. A verified clasp locates
  // the true center even when the two apparent sizes conflict.
  const pool = clasps.some(p => p.score >= 2.93) ? clasps : candidates;
  const best = pool.sort((a, b) => b.score - a.score)[0];
  if (!best || best.score < (best.gap < 59 ? 2.8 : 2.93) ||
      pool.some(p => Math.abs(p.x - best.x) > best.gap * .45 || Math.abs(p.y - best.y) > best.gap * .5)) return null;
  // Adjacent small scales alternate as the companion's particle effects
  // cover the bow. Do not let this noise count as a successful forward step.
  const gap = best.gap < 59 ? 51 : best.gap;
  return { kind: 'wealthChest', scaleBasis: 'wealth-chest',
    x: (c.left + best.x * c.scale) / c.width,
    y: (c.top + (best.y + gap * .18) * c.scale) / c.height, size: gap * 1.06 / 495 };
}

// A cabinet may hide everything below the eyes. The far doorway in this
// layout has an illuminated left edge and a yellow right edge in addition
// to the pupils with white rings and a dark stripe above them.
function doorBehindCabinet(c) {
  function pink(k) {
    const i = k * 3;
    return c.rgb[i] - c.rgb[i + 1] > 26 && c.rgb[i + 2] - c.rgb[i + 1] > 9;
  }
  function rim(k, radius) {
    const center = c.gray[k];
    if (center > 84) return false;
    for (const delta of [-1, 1, -880, 880]) {
      if (c.gray[k + delta] > 98) return false;
      const light = Math.max(...[-1, 0, 1].map(d => c.gray[k + delta * (radius + d)]));
      if (light < 165 || light - center < 93) return false;
    }
    return true;
  }
  let best;
  for (let y = 86; y < 215; y++) {
    for (let x = 225; x <= 655; x++) {
      const k = y * 880 + x;
      if (c.gray[k] > 84 || !rim(k, 5)) continue;
      for (let gap = 18; gap <= 28; gap++) {
        if (!rim(k + gap, Math.round(gap / 5))) continue;
        const mid = k + Math.round(gap / 2);
        let valid = 0;
        for (const factor of [.36, .44, .51, .6, .68]) {
          const row = mid - 880 * Math.round(factor * gap);
          const offset = Math.round(gap * .4);
          if (!pink(row - offset) || !pink(row + offset) ||
              Math.min(c.gray[row - offset], c.gray[row + offset]) < c.gray[row] + 25) continue;
          for (let span = Math.round(gap * .89); span <= gap * 1.16; span++) {
            const i = 3 * (row + span);
            if (c.gray[row - span] > 176 && c.rgb[i] > 195 && c.rgb[i + 1] > c.rgb[i + 2] + 41) {
              valid++;
              break;
            }
          }
        }
        if (valid < 3) continue;
        if (best && (Math.abs(best.cx - x - gap / 2) > 7 || Math.abs(best.y - y) > 7)) return null;
        if (!best || valid > best.valid) best = { cx: x + gap / 2, y, gap, valid };
      }
    }
  }
  if (!best) return null;
  return { kind: 'door', x: (c.left + best.cx * c.scale) / c.width,
    y: (c.top + best.y * c.scale) / c.height, size: 3.13 * best.gap / 495, behindCabinet: true };
}

function cardCabinet(c) {
  // The cabinet and gate overlap completely on the moonlit court. Match
  // the skyline, the top of the gate and two exposed parts of the cabinet.
  const lunar = k => ['', 'Alt', 'Small'].some(s => visiblePatch(c, 'metro' + k + s, .81, 3));
  if ((lunar('LunarTower') && lunar('LunarDoor') || lunar('DayTower') && lunar('DayDoor')) &&
      lunar('LunarFace') && lunar('LunarButton')) {
    return { kind: 'wealthMachine', scaleBasis: 'wealth-machine', coveredPanel: true, bypass: 'central',
      x: (c.left + 447 * c.scale) / c.width, y: (c.top + 210 * c.scale) / c.height, size: 115 / 495 };
  }
  if (['EdgeGift', 'EdgeButton', 'EdgeEye', 'EdgeStripe'].every(k =>
      ['', 'Alt'].some(s => visiblePatch(c, 'metro' + k + s, .82, 4)))) {
    return { kind: 'wealthMachine', scaleBasis: 'wealth-machine', coveredPanel: true, bypass: 'edge',
      x: (c.left + 245 * c.scale) / c.width, y: (c.top + 255 * c.scale) / c.height, size: 320 / 495 };
  }
  if (['CloseMachine', 'CloseEye', 'CloseSky', 'CloseRoof'].every(k =>
      ['', 'Alt', 'Small'].some(s => visiblePatch(c, 'metro' + k + s, .78, 4)))) {
    return { kind: 'wealthMachine', scaleBasis: 'wealth-machine', coveredPanel: true, bypass: 'alongside',
      x: (c.left + 345 * c.scale) / c.width, y: (c.top + 211 * c.scale) / c.height, size: 155 / 495 };
  }
  if (['ArcadeCabin', 'ArcadePupil', 'ArcadeTip'].every(k =>
      ['', 'Alt', 'Small'].some(s => visiblePatch(c, 'metro' + k + s, .80, 4)))) {
    return { kind: 'wealthMachine', scaleBasis: 'wealth-machine', coveredPanel: true, bypass: 'right',
      x: (c.left + 363 * c.scale) / c.width, y: (c.top + 185 * c.scale) / c.height, size: 94 / 495 };
  }
  if (['BlueFront', 'ArcadeEdge', 'ArcadeRoof'].every(k => visiblePatch(c, 'metro' + k, .8, 4)) &&
      visiblePatch(c, 'metroBlueFoot', .53, 4)) {
    return { kind: 'wealthMachine', scaleBasis: 'wealth-machine', coveredPanel: true, bypass: 'right',
      x: (c.left + 403 * c.scale) / c.width, y: (c.top + 185 * c.scale) / c.height, size: 94 / 495 };
  }
  // Black card dispenser, with a gold horizontal seam and a lit vertical
  // control strip. A cabinet is an obstacle, never a reason to press F.
  let best;
  for (let y = 102; y <= 165; y += 2) {
    for (let x = 238; x <= 642; x += 2) {
      if (c.gray[y * 880 + x] < 135 || c.gray[(y + 22) * 880 + x] > 90) continue;
      for (let w = 86; w <= 154; w += 4) {
        const k = (u, v) => Math.round(y + v * w) * 880 + Math.round(x + u * w);
        let good = 0;
        for (const u of [-.34, -.24, -.14, -.04]) {
          const seam = 3 * k(u, .058);
          if (c.gray[k(u, 0)] > 145 && c.rgb[seam] > 106 && c.rgb[seam] > c.rgb[seam + 2] + 10 &&
              c.gray[k(u, .17)] < 80 && c.gray[k(u, .32)] < 84) good++;
        }
        if (good < 3) continue;
        for (const v of [.08, .15, .25, .36]) {
          if (c.gray[k(.36, v)] > 145 && c.gray[k(.18, v)] < 110 && c.gray[k(-.44, v)] > 95) good++;
        }
        if (good < 6 || best?.good >= good) continue;
        best = { x, y, w, good };
      }
    }
  }
  if (!best) return null;
  let coveredPanel = false;
  for (let dx = -.24; dx <= .24; dx += .02) {
    const x = best.x + dx * best.w;
    let rows = 0;
    for (const dy of [.1, .13, .16, .19]) {
      const k = Math.round(best.y - dy * best.w) * 880 + Math.round(x);
      const d = Math.round(best.w * .14);
      const magenta = i => c.rgb[3 * i] > c.rgb[3 * i + 1] + 27 &&
        c.rgb[3 * i + 2] > c.rgb[3 * i + 1] + 14;
      if (magenta(k - d) && magenta(k + d) && c.gray[k] + 23 <
          Math.min(c.gray[k - d], c.gray[k + d])) rows++;
    }
    if (rows >= 3) { coveredPanel = true; break; }
  }
  return { kind: 'wealthMachine', scaleBasis: 'wealth-machine',
    coveredPanel,
    x: (c.left + best.x * c.scale) / c.width,
    y: (c.top + (best.y + best.w * .58) * c.scale) / c.height,
    size: best.w * 1.16 / 495 };
}

const patches = Object.fromEntries(['hudExit', 'hudIndex', 'promptKey', 'eventKey', 'doorPrompt', 'eventPrompt']
  .map(name => [name, { ...roomTemplates[name], pixels: Buffer.from(roomTemplates[name].pixels, 'base64') }]));
for (const [name, sample] of Object.entries({ ...courtWealth, autumnRoom: autumnLabels.autumnRoom })) {
  patches[name] = { ...sample, pixels: Buffer.from(sample.pixels, 'base64') };
}

// A companion can obscure the centre clasp. At the original court spawn
// the two cabinets frame both gold wings. Never bind F from this evidence.
function courtLayout(c, stage) {
  return visiblePatch(c, 'courtBlue' + stage, .79, 4) && visiblePatch(c, 'courtBlack' + stage, .84, 4) &&
    visiblePatch(c, 'courtEyes' + stage, .81, 4);
}

function countPixels(c, x, y, w, h, test) {
  let sum = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    const k = 3 * (880 * j + i);
    if (test(c.rgb[k], c.rgb[k + 1], c.rgb[k + 2])) sum++;
  }
  return sum;
}

function spawnChest(c) {
  const count = (...args) => countPixels(c, ...args);
  const gold = (r, g, b) => r > 175 && g > 105 && g > b + 65 && r > b + 85;
  const ribbon = (r, g, b) => r > 130 && r > g + 80 && b > g + 48;
  const fabric = (r, g, b) => r > 158 && r > g + 100 && r > b + 53;
  function chest(x, y, h) {
    return { kind: 'wealthChest', scaleBasis: 'wealth-chest', x: (c.left + c.scale * x) / c.width,
      y: (c.top + c.scale * y) / c.height, size: h / 495 };
  }
  // In the station the character often hides the left side of the gift.
  // This authorizes approaching the closed box, never opening it.
  if (visiblePatch(c, 'metroTrain', .85, 3) && visiblePatch(c, 'metroDoor', .82, 4) &&
      visiblePatch(c, 'metroBox', .82, 4) && visiblePatch(c, 'metroBlue', .76, 4) &&
      count(451, 196, 20, 26, gold) >= 130 && count(492, 198, 24, 26, gold) >= 225 &&
      count(467, 192, 39, 19, ribbon) >= 50 && count(459, 228, 53, 16, fabric) >= 110) {
    return chest(481, 218, 56);
  }
  if (courtLayout(c, '') && count(395, 193, 24, 27, gold) >= 215 &&
      count(454, 192, 17, 32, gold) >= 145 && count(387, 187, 16, 24, ribbon) >= 45 &&
      count(400, 225, 72, 19, fabric) >= 62) return chest(430, 215, 61);
  if (count(361, 180, 24, 90, ribbon) < 140 || count(368, 188, 47, 52, gold) < 280 ||
      count(445, 188, 46, 52, gold) < 410 || count(372, 227, 110, 50, fabric) < 100) return null;
  if (courtLayout(c, 'Near')) return chest(426, 225, 79);
  if (courtLayout(c, 'Mid')) return chest(424, 232, 98);
  return null;
}
function visiblePatch(canvas, name, threshold = .82, radius = 1) {
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      if (scoreUniversePatch(canvas, patches[name], x, y) >= threshold) return true;
    }
  }
  return false;
}

// Do not match the rings on the equation list, party portraits or the
// avatar's wings. All three can appear in front of a closed exit.
function visibleDoor(t) {
  return t && t.y < .5 && t.x > .22 && t.x < .8;
}

// The summon's blue field raises both pupils above the usual absolute
// black threshold. At this spawn check local rim contrast on all four
// axes and the dark vertical stripe, never infer an open door from a win.
function autumnExit(c, room) {
  if (room?.roomKind !== 'combat' || !room.index || enemyRibbon(c) ||
      !visiblePatch(c, 'autumnRoom', .81, 4)) return null;
  function eye(x) {
    const k = 176 * 880 + x;
    const center = (c.gray[k] + c.gray[k - 880] + c.gray[k + 880]) / 3;
    return center < 132 && [-880, 880, -1, 1].every(d => {
      const rim = Math.max(c.gray[k + 3*d], c.gray[k + 4*d], c.gray[k + 5*d]);
      return rim > 153 && rim > center + 56 && c.gray[k + d] < center + 37;
    });
  }
  if (!eye(404) || !eye(423)) return null;
  let bands = 0;
  for (const y of [168, 169, 184, 187]) {
    const k = y * 880 + 414;
    if (c.gray[k] + 20 <= Math.min(c.gray[k - 9], c.gray[k + 9])) bands++;
  }
  if (bands < 2) return null;
  return { kind: 'door', x: (c.left + 414 * c.scale) / c.width,
    y: (c.top + 176 * c.scale) / c.height, size: 60 / 495 };
}

// On the moonlit court a moving summon may cover the lower or left
// half of the exit. Locate the thin gold divider and brighter outer rail
// above the eyes, then require a dark pupil with its remaining white rim.
// Steering uses the landmark. F also requires the unique named door prompt.
function moonCourtExit(c, header) {
  if (header?.roomKind !== 'wealth') return null;
  if (header.index === 11 && ['Roof', 'Eye', 'Left', 'Right'].every(part =>
      ['', 'Alt', 'Small'].some(s => visiblePatch(c, 'metroPair' + part + s, .8, 3)))) {
    return { kind: 'door', x: (c.left + 412 * c.scale) / c.width,
      y: (c.top + 155 * c.scale) / c.height, size: 3.13 * 30 / 495, partial: true };
  }
  if (![3, 7, 11].includes(header.index)) return null;
  function line(x, rail) {
    let count = 0;
    for (let y = 110; y < 139; y += 3) {
      const i = 3 * (880 * y + x);
      const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
      if (r >= (rail ? 221 : 149) && g > 109 && r > g + (rail ? 31 : 12) && g > b + 37) count++;
    }
    return count >= 7;
  }
  function eye(x, gap) {
    const r = gap * .19;
    for (let y = 155; y <= 176; y++) {
      const k = 880 * y + x;
      const dark = Math.min(c.gray[k], c.gray[k - 880]);
      if (dark > 126) continue;
      const edge = d => {
        if (c.gray[k + d * Math.round(r * .52)] > dark + 48) return false;
        for (let t = Math.floor(.82*r); t <= Math.ceil(1.23*r); t++) {
          if (c.gray[k+d*t] > Math.max(178, dark + 78)) return true;
        }
        return false;
      };
      if (edge(-1) && edge(1) && edge(-880)) return y;
    }
  }
  // After passing the blue cabinet the left pupil can sit under the
  // party's equation list. Match the exposed pupil, divider, coloured
  // panel and glowing right rail. The cabinet can continue hiding that
  // pupil until the party walks forward past the machine.
  for (let end = 243; end <= 495; end++) {
    if (!line(end, true)) continue;
    for (let gap = 34; gap <= 52; gap++) {
      const center = end - Math.round(1.09 * gap);
      const y = eye(center + Math.round(gap / 2), gap);
      if (!y) continue;
      let valid = 0;
      for (let dy = 13; dy <= 32; dy += 3) {
        const mid = (y - dy) * 880 + center, j = mid + Math.round(.48 * gap);
        if (c.gray[mid] + 25 < c.gray[j] && c.rgb[3*j] > c.rgb[3*j+1] + 37 &&
            c.rgb[3*j+2] > c.rgb[3*j+1] + 13 && c.gray[mid + Math.round(.35 * gap)] > c.gray[mid] + 18) valid++;
      }
      if (valid >= 5) return { kind: 'door', x: (c.left + center * c.scale) / c.width,
        y: (c.top + y * c.scale) / c.height, size: 3.13 * gap / 495, partial: true };
    }
  }
  for (let x = 405; x <= 451; x++) {
    if (!line(x, false)) continue;
    for (let end = x + 48; end <= x + 118; end++) {
      if (!line(end, true)) continue;
      const gap = Math.round((end - x) / .89);
      const center = x - Math.round(.20 * gap);
      let pink = 0;
      for (let y = 110; y < 138; y += 3) {
        const i = 880 * y + x + Math.round(gap * .23);
        if (c.rgb[i*3] > c.rgb[i*3+1] + 37 && c.rgb[i*3+2] > c.rgb[i*3+1] + 13 &&
            c.gray[880*y+x-6] + 22 < c.gray[i]) pink++;
      }
      if (pink < 6) continue;
      const y = eye(center + Math.round(gap/2), gap) ?? eye(center - Math.round(gap/2), gap);
      if (y) return { kind: 'door', x: (c.left + center * c.scale) / c.width,
        y: (c.top + y * c.scale) / c.height, size: 3.13 * gap / 495, partial: true };
    }
  }
  return null;
}

// At the street shop the avatar may hide the left pupil at spawn.
// Only the approach is bound. The shopkeeper is never an F target.
function streetShopExit(c, room) {
  if (room?.roomKind !== 'store' || !room.index) return null;
  const store = (part, min) => ['', 'Alt', 'Small'].some(s => visiblePatch(c, 'metroStore' + part + s, min, 4));
  if (!store('Eye', .75) || !store('Frame', .75) || !store('Right', .75)) return null;
  // The skyline changes at dusk. Confirm two nearer, stationary landmarks.
  if (!store('City', .75) && !(store('Signal', .82) && store('Green', .82))) return null;
  return { kind: 'door', x: (c.left + 453 * c.scale) / c.width,
    y: (c.top + 173 * c.scale) / c.height, size: 74 / 495 };
}

// An open door has two round dark eyes with white rims, a central band
// and pink panels on both sides. Scan only the portion clear of the HUD.
function doorway(c, minimumGap = 0) {
  const rim = (k, radius) => {
    if (c.gray[k] > 93) return false;
    let rays = 0;
    for (const d of [-1, 1, -880, 880]) {
      if (c.gray[k + d * Math.round(radius * .55)] > 115) return false;
      for (let t = Math.floor(radius); t <= Math.ceil(radius * 1.65); t++) {
        if (c.gray[k + d * t] > 167) { rays++; break; }
      }
    }
    return rays === 4;
  };
  const pink = i => c.rgb[i * 3] > c.rgb[i * 3 + 1] + 22 && c.rgb[i * 3 + 2] > c.rgb[i * 3 + 1] + 4;
  let best;
  for (let y = 68; y <= 214; y += 2) {
    let start = -1, eye = null;
    for (let x = 142; x < 738; x++) {
      const row = y * 880;
      if (c.gray[row + x] < 105) {
        if (start < 0) start = x;
        continue;
      }
      if (start < 0) continue;
      const radius = (x - start) / 2, cx = Math.floor((start + x) / 2);
      start = -1;
      if (radius < 2.5 || radius > 38 || !rim(row + cx, radius)) continue;
      const left = eye;
      eye = { cx, radius };
      if (!left || Math.min(radius, left.radius) < .68 * Math.max(radius, left.radius)) continue;
      const gap = cx - left.cx, r = (radius + left.radius) / 2;
      if (gap < minimumGap || gap < 4 * r || gap > 7.8 * r) continue;
      const center = Math.round(cx - gap / 2), side = Math.round(.38 * gap);
      if (center < 194 || center > 700) continue;
      let bands = 0;
      for (const f of [-.44, -.34, -.27, .34, .43]) {
        const k = (y + Math.round(f * gap)) * 880 + center;
        if (pink(k - side) && pink(k + side) &&
            Math.min(c.gray[k - side], c.gray[k + side]) > c.gray[k] + 24) bands++;
      }
      if (bands < 3) continue;
      if (best && Math.abs(best.center - center) > 9) return null;
      if (!best || bands + r > best.score) best = { center, y, gap, score: bands + r };
    }
  }
  return best ? { kind: 'door', x: (c.left + best.center * c.scale) / c.width,
    y: (c.top + best.y * c.scale) / c.height, size: Math.min(1, 3.13 * best.gap / 495) } : null;
}

// A merchant can obscure either pupil. Near the vendor check the same
// geometry in both street layouts: gold borders around the dark stripe,
// pink side panels, luminous left rail and one complete rim. The merchant
// prompt still prevents interaction. This only supplies an approach pose.
function merchantDoor(c) {
  const gold = k => {
    const i = k * 3;
    return c.rgb[i] > 155 && c.rgb[i + 1] > 95 && c.rgb[i] > c.rgb[i + 2] + 46 &&
      c.rgb[i + 1] > c.rgb[i + 2] + 20;
  };
  const pink = k => c.rgb[k * 3] > c.rgb[k * 3 + 1] + 23 && c.rgb[k * 3 + 2] > c.rgb[k * 3 + 1] + 6;
  function pupil(x) {
    for (let y = 170; y <= 176; y++) for (let dx = -2; dx <= 2; dx++) {
      const k = 880 * y + x + dx;
      if (c.gray[k] > 93) continue;
      if ([-1, 1, -880, 880].every(d => c.gray[k + 3 * d] < 116 &&
          [6, 7, 8, 9].some(r => c.gray[k + r * d] > 168))) return y;
    }
  }
  let matched;
  for (let x = 382; x <= 506; x++) {
    let bands = 0;
    for (let y = 139; y <= 155; y += 2) {
      const k = 880 * y + x;
      if (c.gray[k] < 117 && pink(k - 19) && pink(k + 19) &&
          [6, 7, 8, 9].some(i => gold(k - i)) && [6, 7, 8, 9].some(i => gold(k + i)) &&
          [30, 31, 32, 33, 34, 35, 36].some(i => c.gray[k - i] > 171 && c.rgb[(k - i) * 3 + 2] > 210)) bands++;
    }
    if (bands < 5) continue;
    const y = pupil(x - 18) ?? pupil(x + 18);
    if (!y) continue;
    if (matched && Math.abs(matched.x - x) > 5) return null;
    if (!matched || matched.bands < bands) matched = { x, y, bands };
  }
  return matched && { kind: 'door', x: (c.left + matched.x * c.scale) / c.width,
    y: (c.top + matched.y * c.scale) / c.height, size: 113 / 495, partial: true };
}

// A merchant, Reviver or Workbench can be in range. The named prompt and
// open door must both be visible. Only the door is a navigation target.
function sidePrompt(canvas, roomKind) {
  if (!['store', 'boss', 'respite'].includes(roomKind)) return null;
  if (read(canvas, ['sideKey'], 498, 277, 2, 2).score < .78 ||
      !visiblePatch(canvas, 'hudExit') || !visiblePatch(canvas, 'hudIndex')) return null;
  const label = read(canvas, ['reviver', 'workbench', 'vendor'], 531, 276, 2, 2);
  if (label.score < .82 || label.margin < .12 || (label.name === 'vendor') !== (roomKind === 'store')) return null;
  let door = doorway(canvas) ?? findOpenDoorGeometry(canvas);
  if (!visibleDoor(door) && label.name === 'vendor') door = merchantDoor(canvas);
  if (!visibleDoor(door)) return null;
  return { prompt: label.name, targets: [{ ...door, kind: 'door' }] };
}

export function readChestOutcome(rgba, index, credited) {
  const c = makeUniverseCanvas(rgba);
  if (!c) return null;
  const room = inspectDuRoom(rgba, c);
  if (!room || room.index !== index || room.roomKind !== 'wealth' || room.prompt) return null;
  if (!credited) {
    // Four-digit balances move the green popup relative to the coin.
    const large = ['', 'Alt'].some(s => visiblePatch(c, 'metroPayout500' + s, .85, 2) &&
      visiblePatch(c, 'metroCoin500' + s, .81, 2)) && countPixels(c, 135, 204, 37, 17,
        (r, g, b) => g > 112 && g > r + 24 && g > b + 6) >= 26;
    return large || fragmentGainVisible(c, true) ? 'credited' : null;
  }
  if (room.chest || findWealthChest(c, true)) return null;
  return 'cleared';
}

export function inspectDuRoom(rgba, sharedCanvas, eventObjective, previousEvent) {
  if (!Number.isSafeInteger(rgba?.width) || !Number.isSafeInteger(rgba.height) ||
      rgba.width < 572 || rgba.height < 322 || !ArrayBuffer.isView(rgba.data) ||
      rgba.data.BYTES_PER_ELEMENT !== 1 || rgba.data.length !== rgba.width * rgba.height * 4) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas || canvas.width !== rgba.width || canvas.height !== rgba.height ||
      canvas.gray?.length !== 880 * 495 || canvas.rgb?.length !== 880 * 495 * 3) return null;
  const header = readDuHeader(canvas);
  if (!header) return null;
  const signals = sidePrompt(canvas, header.roomKind) ||
    inspectInteractionFrame(rgba, canvas, { includeRoom: true });
  if (!signals) return null;
  const door = signals.targets?.find(t => t.kind === 'door' && visibleDoor(t)) ??
    // For 18–28 px eyes in Wealth, the cabinet detector must confirm
    // both illuminated edges. The general matcher cannot bypass it.
    (header.roomKind === 'wealth' ? doorBehindCabinet(canvas) ?? doorway(canvas, 29) ??
      ((!signals.prompt || signals.prompt === 'door') && !signals.targets?.some(t => t.kind === 'wealthChest')
        ? moonCourtExit(canvas, header) : null) :
      doorway(canvas) ?? autumnExit(canvas, header) ?? streetShopExit(canvas, header));
  const regular = signals.targets?.find(t => t.kind === 'wealthChest');
  const chest = header.roomKind === 'wealth' ?
    regular ?? (findWealthChest(canvas, true) ? null : coveredChest(canvas)) : null;
  const blockingMachine = !chest && header.roomKind === 'wealth' ? cardCabinet(canvas) : null;
  const streetSide = header.roomKind === 'occurrence' && !signals.prompt && !door &&
    avenueFlank(canvas, header.index);
  let event = null;
  if (!door && streetSide !== 'choices-right' && (!signals.prompt || signals.prompt === 'event')) {
    if (header.roomKind === 'occurrence' || header.roomKind === 'aberration') {
      if (signals.prompt === 'event' && header.index && (!eventObjective || eventObjective === 'goldEvent')) {
        event = nearWaxMerchant(canvas);
      }
      if (signals.prompt === 'event' && header.index && (!eventObjective || eventObjective === 'event')) {
        if (!previousEvent || previousEvent.variant === 'masks') event ??= nearStreetMasks(canvas);
        event ??= nearAvenueEdge(canvas);
        if (!previousEvent || previousEvent.variant === 'jim' || previousEvent.modelProposal) {
          event ??= closeStreetPanel(canvas);
        }
      }
      event ??= findDuEvent(canvas, eventObjective, previousEvent);
    }
    if (header.roomKind === 'reward' && header.index && signals.prompt === 'event') {
      event = nearbyHotelPlacard(canvas) ?? closePair(canvas, previousEvent?.variant);
    }
    if (!event && header.roomKind === 'reward' && eventObjective === 'event') {
      event = findBlueReward(canvas, previousEvent) ?? findPairReward(canvas, previousEvent);
    } else if (header.roomKind === 'reward' && header.index && !signals.prompt) {
      event = hotelPlacard(canvas);
    }
  }
  return { kind: 'room', ...header, prompt: signals.prompt ?? null, chest, door, event,
    ...(header.roomKind === 'reward' && !signals.prompt && !event
      ? { stair: gardenStair(canvas, door) ?? undefined } : {}),
    ...(header.roomKind === 'occurrence' && !signals.prompt && !door && !event
      ? { remainingFrame: streetSide || undefined } : {}),
    ...(header.roomKind === 'reward' && !signals.prompt && !door && !event
      ? { remainingFrame: hotelFlank(canvas) ? 'theatre' : mallFlank(canvas) ? 'mall-right' :
        gardenFlank(canvas) ? 'garden-left' : gardenReturn(canvas) ? 'garden-return' : undefined } : {}),
    ...(header.roomKind === 'wealth' && door && !chest && !signals.prompt &&
      courtLayout(canvas, 'Empty') && countPixels(canvas, 280, 198, 250, 173,
        (r, g, b) => r > 190 && r > b + 90 && (r > g + 85 || g > b + 62)) < 100
      ? { clearedCourt: true } : {}),
    ...(header.roomKind === 'wealth' && door && !chest && !signals.prompt &&
      ['Base', 'Eyes', 'Right', 'Ticket'].every(k => visiblePatch(canvas, 'metro' + k, .85, 4)) &&
      countPixels(canvas, 320, 198, 302, 173,
        (r, g, b) => r > 175 && r > b + 85 && (r > g + 85 || g > b + 62)) < 100
      ? { clearedStation: true } : {}),
    blockingMachine, doorOccluded: Boolean(blockingMachine?.coveredPanel && !door),
    occluded: Boolean(chest && !regular) };
}

// Door geometry and the prompt are independent anchors. A visible door in
// an unobstructed room does not require scanning for the blue slot machine.
export function createDuRoomInspector({ objective, initialTarget, expectedIndex }) {
  const base = createRoomInspector({ objective });
  if (objective === 'door') {
    let previous;
    return async jpeg => {
      let rgba;
      try { rgba = await decodeTrainingJpeg(jpeg); } catch { previous = null; return base(jpeg); }
      const canvas = makeUniverseCanvas(rgba);
      if (!canvas || !visiblePatch(canvas, 'hudExit', .79) || !visiblePatch(canvas, 'hudIndex', .79)) {
        previous = null;
        return base(jpeg);
      }
      const room = readDuHeader(canvas);
      const uncertain = { scene: 'other', target: null, prompt: null, uiKind: 'unverifiedInteraction' };
      if (!room?.index || !visiblePatch(canvas, 'hudExit') || !visiblePatch(canvas, 'hudIndex')) {
        previous = null;
        return uncertain;
      }
      if (previous && (previous.index !== room.index || room.roomKind && previous.roomKind !== room.roomKind)) previous = null;
      // Only carry a name across a translucent title animation, never a
      // previous target or F prompt. Require the same number and door again.
      let current;
      if (!room.roomKind) {
        if (!previous) return uncertain;
        current = doorway(canvas) ?? findOpenDoorGeometry(canvas);
        if (!visibleDoor(current) || Math.abs(previous.x - current.x) > .12 ||
            current.size < previous.size * .75 || current.size > previous.size * 2) return uncertain;
        room.roomKind = previous.roomKind;
      }
      const result = { scene: 'room', roomKind: room.roomKind, target: null, prompt: null };
      const side = sidePrompt(canvas, room.roomKind);
      if (side) return { ...result, target: side.targets[0], sidePrompt: side.prompt };
      if (visiblePatch(canvas, 'promptKey', .79, 2) || visiblePatch(canvas, 'eventKey', .79, 2)) {
        if (!visiblePatch(canvas, 'doorPrompt', .82, 2) || visiblePatch(canvas, 'eventPrompt', .82, 2)) return uncertain;
        return { ...result, prompt: 'door' };
      }
      const target = current ?? doorway(canvas) ?? findOpenDoorGeometry(canvas) ??
        autumnExit(canvas, room) ?? streetShopExit(canvas, room);
      if (visibleDoor(target)) previous = { ...room, x: target.x, size: target.size };
      return visibleDoor(target) ? { ...result, target } : result;
    };
  }
  if (objective === 'event' || objective === 'goldEvent') {
    let previous = initialTarget;
    return async jpeg => {
      let room;
      try { room = inspectDuRoom(await decodeTrainingJpeg(jpeg), undefined, objective, previous); }
      catch { previous = null; return base(jpeg); }
      if (room?.event) previous = room.event;
      if (room?.roomKind === 'reward' && ['blue', 'purple', 'green', 'flame', 'moon', 'theatre'].includes(initialTarget?.variant)) {
        if (room.door || room.chest || (room.prompt && (room.prompt !== 'event' ||
            room.event?.variant !== initialTarget.variant || room.event.size < .24 || Math.abs(room.event.x - .5) > .14))) {
          return { scene: 'other', target: null, prompt: null, uiKind: 'unverifiedInteraction' };
        }
        return { scene: 'room', roomKind: 'reward', target: room.event, prompt: room.prompt };
      }
      if (room?.roomKind !== 'occurrence' && room?.roomKind !== 'aberration') {
        const fallback = await base(jpeg);
        if (fallback.scene === 'choice' || room?.roomKind === 'reward') return fallback;
        // A noisy translucent room name is not a disappearing F prompt.
        // With a known event layout and number, observe again without a
        // target. No previous position, prompt or label is copied forward.
        if (room?.index && !room.roomKind && initialTarget?.kind === 'event' &&
            !room.prompt && !room.door && !room.chest && !fallback.prompt && !fallback.uiKind) {
          return { scene: 'room', roomKind: null, target: null, prompt: null };
        }
        return { scene: 'other', target: null, prompt: null, uiKind: 'unverifiedInteraction' };
      }
      const target = room.event;
      const reach = target?.variant === 'masks' && target.close && target.size >= .65 ? .15 : .14;
      if (room.prompt && (room.prompt !== 'event' || target?.kind !== objective ||
          target.size < .27 || Math.abs(target.x - .5) > reach)) {
        return { scene: 'other', target: null, prompt: null, uiKind: 'unverifiedInteraction' };
      }
      return { scene: 'room', roomKind: 'gymOccurrence', target, prompt: room.prompt ? objective : null };
    };
  }
  if (!['wealthDoor', 'wealthChest'].includes(objective)) return base;
  const inspect = async jpeg => {
    const view = await base(jpeg);
    if (objective === 'wealthDoor' && view.target && !visibleDoor(view.target)) {
      return { ...view, target: null, prompt: null };
    }
    return view;
  };
  return async jpeg => {
    if (objective === 'wealthDoor') {
      let room;
      try { room = inspectDuRoom(await decodeTrainingJpeg(jpeg)); } catch { return inspect(jpeg); }
      if (room?.roomKind === 'wealth' && room.index === expectedIndex && expectedIndex &&
          !room.chest && !room.prompt && !room.door) {
        return { scene: 'room', roomKind: 'wealth', target: null, prompt: null,
          blockingMachine: room.blockingMachine };
      }
      if (room?.roomKind === 'wealth' && room.door && !room.chest &&
          (!room.prompt || (room.prompt === 'door' && room.door.size >= .35))) {
        return { scene: 'room', roomKind: 'wealth', blockingMachine: room.blockingMachine,
          target: { ...room.door, kind: 'wealthDoor' }, prompt: room.prompt ? 'wealthDoor' : null };
      }
      return inspect(jpeg);
    }
    const view = await inspect(jpeg);
    const coveredPrompt = view.scene === 'other' && view.roomKind === 'wealth' &&
      view.uiKind === 'unverifiedWealthInteraction';
    if (view.scene === 'choice' || (view.uiKind && !coveredPrompt) || view.target || view.prompt) return view;
    let room;
    try { room = inspectDuRoom(await decodeTrainingJpeg(jpeg)); } catch { return view; }
    // The first plane places Wealth farther left than the generic title.
    // Recover only on the requested floor with the full DU header, both
    // HUD anchors and a unique named prompt. Never borrow a previous box.
    const aligned = view.scene === 'other' && !view.uiKind && Number.isInteger(expectedIndex) &&
      room?.index === expectedIndex && room.roomKind === 'wealth';
    if (aligned && !room.prompt && !room.chest) {
      return { scene: 'room', roomKind: 'wealth', target: null, prompt: null };
    }
    if (coveredPrompt || aligned && room.prompt) {
      if (room?.roomKind !== 'wealth' || !room.index || (coveredPrompt && !room.occluded) ||
          (expectedIndex != null && room.index !== expectedIndex) || room.prompt !== 'wealthChest' ||
          !(room.chest?.size >= .25 && Math.abs(room.chest.x - .5) <= .16)) return view;
      return { scene: 'room', roomKind: 'wealth', target: room.chest, prompt: 'wealthChest' };
    }
    if (!room?.chest || room.prompt) return view;
    return { ...view, scene: 'room', roomKind: 'wealth', target: room.chest };
  };
}
