import { Buffer } from 'node:buffer';
import { roomTemplates } from './universe-room-templates.mjs';
import { streetPair, streetNear } from './du-street-pair.mjs';
import { culinary } from './du-culinary.mjs';
import { redFrame } from './du-red-frame.mjs';
import { blueFrame, skyTitle } from './du-blue-frame.mjs';
import { pairColors } from './du-reward-pair.mjs';
import { hotelPictures, hotelRewards } from './du-hotel-rewards.mjs';
import { jimColors, streetTitle } from './du-street-panel.mjs';
import { avenueLabels } from './du-avenue-frames.mjs';
import { scoreUniversePatch, verifyGoldPainting } from './universe-room-vision.mjs';

const patterns = ['gymEventFrame', 'gymGoldFrame'].map((id, i) => {
  const { grid: [cols, rows], pixels, box } = roomTemplates[id];
  return { cols, rows, colors: Buffer.from(pixels, 'base64'),
    ratio: box[3] / box[2], kind: i ? 'goldEvent' : 'event' };
});

const red = { cols: 17, rows: 23, colors: Buffer.from(redFrame, 'base64'),
  ratio: 168 / 128, kind: 'event' };
const streetFrames = Object.entries(streetPair).map(([variant, data]) => ({ variant,
  colors: Buffer.from(data, 'base64'), cols: 17, rows: 23, ratio: 80 / 62, kind: 'event' }));
const nearStreet = Object.entries(streetNear).map(([variant, data]) => ({ variant,
  colors: Buffer.from(data, 'base64'), cols: 17, rows: 23, ratio: 136 / 103, kind: 'event' }));
const blue = { cols: 17, rows: 23, colors: Buffer.from(blueFrame, 'base64'),
  ratio: 96 / 74, kind: 'event' };
const sky = { box: [458,64,84,12], grid: [84,12], pixels: Buffer.from(skyTitle, 'base64') };
const jim = { cols: 21, rows: 18, colors: Buffer.from(jimColors, 'base64') };
const jimTitles = Object.values(streetTitle).map(p => ({ ...p, pixels: Buffer.from(p.pixels, 'base64') }));

// The leader covers the lower half of a walk-up event on the street.
// Measure the visible upper panel at the proposed scale, then find
// its independent name just above it. A title alone cannot authorize F.
function streetEvent(c, hint) {
  const cx = (hint.x * c.width - c.left) / c.scale;
  const cy = (hint.y * c.height - c.top) / c.scale;
  if (!(hint.size >= .14 && hint.size < .70 && cx > 240 && cx < 640)) return null;
  let best = .71, pose;
  for (const z of [.94, 1, 1.065, 1.14, 1.23, 1.34, 1.46, 1.55, 1.65, 1.76]) {
    const h = hint.size * 495 * z, w = h * 81 / 108;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -5; dy <= 8; dy++) {
      const x = cx - w / 2 + dx * w * .036, y = cy - h / 2 + dy * h * .034;
      if (y < 1 || y + h > 494 || x < 3 || x + w > 877) continue;
      const value = score(c, jim, x, y, w, h * 60 / 108);
      if (value > best) { best = value; pose = { x: x + w / 2, y, h }; }
    }
  }
  if (!pose) return null;
  const x = Math.round(pose.x - 454);
  for (let y = Math.max(0, Math.round(pose.y) - 66); y <= Math.round(pose.y) - 17; y++) {
    for (let i = x - 7; i <= x + 7; i++) {
      if (jimTitles.some(t => scoreUniversePatch(c, t, i + 396 - t.box[0], y - t.box[1]) > .78)) {
        return { kind: 'event', variant: 'jim', scaleBasis: 'gym-full-frame',
          x: (c.left + c.scale * pose.x) / c.width,
          y: (c.top + c.scale * (pose.y + pose.h / 2)) / c.height, size: pose.h / 495 };
      }
    }
  }
  return null;
}
const ratios = { purple: 78/59, flame: 205/147, green: 79/63, moon: 79/60, theatre: 81/62 };
const paired = Object.entries({ ...pairColors, ...hotelPictures }).map(([variant, bytes]) => ({ variant, kind: 'event',
  cols: 17, rows: 23, colors: Buffer.from(bytes, 'base64'), ratio: ratios[variant] }));
const hotelPatches = Object.fromEntries(Object.entries(hotelRewards).map(([k, v]) =>
  [k, { ...v, pixels: Buffer.from(v.pixels, 'base64') }]));
const landmarks = [hotelPatches.hotelLogo, hotelPatches.hotelSteps];
const avenue = Object.fromEntries(Object.entries(avenueLabels).map(([id, patch]) =>
  [id, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

// A sleeping door and the edge of the remaining picture only justify
// bringing that picture into view. F still needs its own prompt and target.
export function avenueFlank(c, index) {
  const hit = (key, dy) => ['', 'Alt'].some(s => [0, -1, 1].some(dx =>
    scoreUniversePatch(c, avenue[key + s], dx, dy) >= .78));
  const shifts = [0, -2, 2, -4, 4, -6, 6, -8, 8];
  if (index >= 5 && index <= 8 && hit('openWindow', 0) &&
      (hit('openLamp', 0) || hit('openStreet', 0)) && hit('openPanel', 0)) return 'choices-exit';
  if (index >= 5 && index <= 8 && hit('backShop', 0) && hit('backLights', 0) &&
      shifts.some(dy => hit('backEdge', dy))) return 'choices-back';
  if (index >= 5 && index <= 8 && hit('choiceShop', 0) && hit('choiceFar', 0) &&
      hit('choiceCat', 0) && shifts.some(dy => hit('choiceDormant', dy) || hit('choiceEye', dy))) return 'choices-right';
  if (hit('sleep', 0) && hit('rail', 0) &&
      shifts.some(dy => hit('right', dy) && hit('base', dy))) return 'avenue-right';
  if (hit('side', 0) && hit('wax', 0) && shifts.some(dy => hit('fire', dy))) return 'wax-right';
  if (hit('eye', 0) && hit('branch', 0) && hit('grass', 0) && hit('pole', 0)) return 'avenue-left';
  if (hit('thirdGate', 0) && hit('streetlight', 0) &&
      shifts.some(dy => hit('ruby', dy) && hit('corner', dy))) return 'red-right';
  if (index === 10 && scoreUniversePatch(c, avenue.nightRoof, 0, 0) > .88 &&
      scoreUniversePatch(c, avenue.nightRail, 0, 0) > .71 &&
      shifts.some(dy => scoreUniversePatch(c, avenue.nightGate, 0, dy) > .71)) return 'night-right';
  return null;
}

// At arm's length the floating title leaves the viewport. Require the
// independent Occurrence prompt before testing this larger artwork.
export function closeStreetPanel(c) {
  let best = .81, pose;
  for (let x = 340; x <= 540; x += 5) {
    for (let h = 208; h <= 264; h += 8) {
      const w = .75 * h;
      for (let y = 4; y <= 64; y += 4) {
        const similarity = score(c, jim, x - w / 2, y, w, h * 60 / 108);
        if (similarity > best) {
          best = similarity;
          pose = { kind: 'event', variant: 'jim', scaleBasis: 'gym-full-frame',
            x: (c.left + c.scale * x) / c.width,
            y: (c.top + c.scale * (y + h / 2)) / c.height, size: h / 495 };
        }
      }
    }
  }
  return pose ?? null;
}

// After the second painting the gate may be behind the party HUD. Both
// eyes, the central stripe and the steps must match for one lateral step.
// Reacquire the actual target near centre before moving forward or using F.
export function gardenReturn(c) {
  return ['gardenSteps', 'gardenStripe', 'gardenRimL', 'gardenRimR'].every(k =>
    ['', 'Alt', 'Sun', 'SunAlt'].some(s => [0, -1, 1, -2, 2].some(y => [0, -1, 1, -2, 2].some(x =>
      scoreUniversePatch(c, avenue[k + s], x, y) >= .78))));
}

// Parallel step edges on both sides of the avatar. Ignore a flat wall
// even if the glowing door directly behind it is strongly detected.
function hasStairs(c, x) {
  let edges = 0, last = -1;
  for (let y = 196; y < 296; y++) {
    if (y - last < 10) continue;
    const i = y * 880 + x;
    let rise = 0;
    for (let dx = -9; dx <= 9; dx++) rise += c.gray[i + dx + 880] - c.gray[i + dx - 880];
    if (rise > 19 * 23) {
      last = y;
      if (++edges >= 4) return true;
    }
  }
  return false;
}

export function gardenStair(c, door) {
  const pose = label => ['West', 'East', 'Column'].every(part =>
    ['', 'Alt'].some(s => [0, -1, 1, -2, 2, -3, 3].some(y => [0, -1, 1, -2, 2, -3, 3].some(x =>
      scoreUniversePatch(c, avenue[label + part + s], x, y) >= .77))));
  if (!door) return pose('gardenBack') ? 'gardenBack' : pose('gardenTop') ? 'gardenTop' : null;
  if (door.y > .34) return null;
  if (door.x > 0.47 && door.x < 0.56 && door.size > 0.22 && door.size < 0.31 &&
      pose('gardenWall')) return 'gardenWall';
  if (door.x > 0.65 && door.x < 0.74 && door.size > 0.21 && door.size < 0.29 &&
      pose('gardenFoot')) return 'gardenFoot';
  if (door.x >= .64 && door.x <= .78 && door.size > .20 && door.size < .30 &&
      door.y > .18 && door.y < .28 && [365, 550, 600, 660].every(x => hasStairs(c, x))) return 'gardenFoot';
  // GARDEN
  return null;
}

export function gardenFlank(c) {
  if (!['gardenGate', 'gardenStand', 'gardenBanner'].every(k => ['', 'Alt'].some(s =>
    [0, -1, 1].some(dx => scoreUniversePatch(c, avenue[k + s], dx, 0) >= .8)))) return false;
  let red = 0;
  for (let y = 119; y < 221; y++) for (let x = 0; x < 12; x++) {
    const i = (880 * y + x) * 3;
    if (c.rgb[i] > 75 && c.rgb[i] > c.rgb[i + 1] + 45 && c.rgb[i] > c.rgb[i + 2] + 30) red++;
  }
  return red >= 100;
}

export function mallFlank(c) {
  const hit = (key, y = 0) => ['', 'Alt'].some(s => [0, -1, 1].some(dx =>
    scoreUniversePatch(c, avenue[key + s], dx, y) >= .76));
  return hit('mall') && hit('mallGate') && hit('mallSign') &&
    [0, -2, 2, -4, 4, -6, 6].some(y => hit('edge', y));
}

// At the right-hand painting the title can leave the screen. Only run
// this test under an independently verified Occurrence interaction.
export function nearStreetMasks(c) {
  for (let y = -16; y <= 16; y++) {
    const seen = k => ['', 'Alt'].some(s => scoreUniversePatch(c, avenue[k + s], 0, y) >= .80);
    if (seen('twinsArt') && (seen('twinsLeft') || seen('masksCorner')) &&
        (seen('twinsRight') || seen('masksRim'))) {
      return { kind: 'event', variant: 'masks', scaleBasis: 'gym-full-frame', close: true,
        x: (c.left + 582 * c.scale) / c.width, y: (c.top + (146 + y) * c.scale) / c.height, size: 366 / 495 };
    }
  }
  return null;
}

export function nearWaxMerchant(c) {
  const hit = (key, min, dy = 0) => ['', 'Alt'].some(s => [0, -1, 1].some(dx =>
    scoreUniversePatch(c, avenue[key + s], dx, dy) >= min));
  if (!hit('merchant', .82) || !hit('gate', .76) ||
      ![0, -2, 2, -4, 4, -6, 6, -8, 8, -10, 10].some(dy => hit('flame', .77, dy))) return null;
  return { kind: 'goldEvent', variant: 'wax', scaleBasis: 'gym-full-frame',
    x: (c.left + 373 * c.scale) / c.width, y: (c.top + 163 * c.scale) / c.height, size: 190 / 495 };
}

// Seen edge-on, the red picture fills almost the full height and its
// subject disappears. Verify the narrow continuous edge, gate and tree.
// Only the named Occurrence prompt can activate this close-range check.
export function nearAvenueEdge(c) {
  if (!['redGate', 'redTree'].every(key => ['', 'Alt'].some(s =>
      scoreUniversePatch(c, avenue[key + s], 0, 0) > .81))) return null;
  const red = (x, y) => {
    const i = (y * 880 + x) * 3;
    const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
    return r > 70 && r < 180 && r > g * 1.85 && r - b > 45 && Math.abs(b - g) < 27;
  };
  if (![39, 88, 154, 216, 331, 397, 427].every(y =>
    red(480, y) && red(497, y) && !red(454, y) && !red(523, y))) return null;
  return { kind: 'event', variant: 'red-edge', scaleBasis: 'gym-full-frame',
    x: (c.left + 488 * c.scale) / c.width, y: (c.top + 225 * c.scale) / c.height, size: 450 / 495 };
}

// After sailing the HUD hides the top half of the remaining picture.
// This landmark only allows a single lateral reposition, never F.
export function hotelFlank(c) {
  const hit = (name, y) => ['', 'Alt'].some(s => [0,-1,1].some(x =>
    scoreUniversePatch(c, hotelPatches['slope' + name + s], x, y) > .78));
  return hit('Door', 0) && hit('Steps', 0) &&
    [0, 2, -2, 4, -4, 6, -6, 8, -8].some(y => hit('Left', y) && hit('Frame', y));
}

// The title stays fixed above the frame while the painting floats.
// The caller independently checks the room header and F prompt.
export function nearbyHotelPlacard(c) {
  const matches = (part, dx, dy, min) => ['', 'Alt', 'Large'].some(s =>
    scoreUniversePatch(c, hotelPatches['sailing' + part + s], dx, dy) >= min);
  const fixed = part => [0, -1, 1].some(y => [0, -1, 1].some(x => matches(part, x, y, .82)));
  if (!fixed('Key') || !fixed('Prompt')) return null;
  for (let d = 0; d < 110; d++) for (const dx of d ? [d, -d] : [0]) {
    if (![0, -1, 1].some(y => matches('Title', dx, y, .81))) continue;
    for (let y = -14; y <= 14; y += 2) {
      if (!matches('Moon', dx, y, .75) || !matches('Hull', dx, y, .78)) continue;
      return { kind: 'event', variant: 'moon', entrance: 'hotel', title: 'Sailing in the Nether Realm',
        x: (c.left + (484 + dx) * c.scale) / c.width, y: (c.top + (164 + y) * c.scale) / c.height,
        size: 200 / 495, scaleBasis: 'gym-full-frame' };
    }
  }
  return null;
}

// The dormant gate is between the two events. A companion can cover
// either rail. Recheck the complete artwork before every movement.
export function hotelPlacard(c) {
  let offset;
  // A short strafe moves the nearer placard farther than the hotel logo.
  for (let d = 0; d <= 68 && offset == null; d += 2) {
    for (const dx of d ? [d, -d] : [0]) {
      if (landmarks.every((p, i) => [0, -1, 1].some(dy => [0, -1, 1].some(x =>
          scoreUniversePatch(c, p, Math.round(dx * (i ? 1 : .85)) + x, dy) >= .76)))) {
        offset = dx;
        break;
      }
    }
  }
  if (offset == null) return null;
  const list = [['moon', 549, 79], ['theatre', 315, 81]];
  if (offset > 5) list.reverse();
  for (const [variant, x, h] of list) {
    const target = findPairReward(c, { kind: 'event', variant, x: (c.left + (x + offset * 1.28) * c.scale) / c.width,
      y: (c.top + 181 * c.scale) / c.height, size: h / 495 });
    if (target) return { ...target, entrance: 'hotel' };
  }
  return null;
}

// A companion can obscure the lower corner. Accept a partial picture only
// with a fresh model proposal and its own "Conquer the Sky" name above it.
function skyAbove(c, pose) {
  const x = Math.round(pose.cx - 500), y = Math.round(pose.cy - pose.h / 2 - 99);
  if (x < -410 || x > 300 || y < -55) return false;
  for (let j = y-6; j <= y+6; j++) {
    for (let i = x-10; i <= x+10; i++) if (scoreUniversePatch(c, sky, i, j) > .81) return true;
  }
  return false;
}

// Exclude transient particles from the correlation, but charge for the
// excluded area. Check both rails and the artwork inside them together.
function score(c, p, x, y, w, h) {
  let a = 0, b = 0, aa = 0, bb = 0, ab = 0, n = 0, error = 0;
  let left = 0, right = 0;
  for (let j = 0, k = 0; j < p.rows; j++) {
    const row = Math.floor(y + (j + .5) * h / p.rows) * 880;
    for (let i = 0; i < p.cols; i++, k += 3) {
      const t = 3 * (row + Math.floor(x + (i + .5) * w / p.cols));
      const r = c.rgb[t], g = c.rgb[t + 1], blue = c.rgb[t + 2];
      const d = Math.abs(r - p.colors[k]) + Math.abs(g - p.colors[k + 1]) +
        Math.abs(blue - p.colors[k + 2]);
      if (d > 165) continue;
      const u = p.colors[k] + 2 * p.colors[k + 1] + p.colors[k + 2];
      const v = r + 2 * g + blue;
      a += u; b += v; aa += u * u; bb += v * v; ab += u * v; n++; error += d;
      if (i === 0) left++;
      if (i === p.cols - 1) right++;
    }
  }
  const fraction = n / (p.cols * p.rows);
  if (fraction < .67 || Math.min(left, right) < .45 * p.rows) return 0;
  const norm = Math.sqrt((aa - a * a / n) * (bb - b * b / n));
  return norm ? (ab - a * b / n) / norm - error / (1500 * n) - .45 * (1 - fraction) : 0;
}

function match(c, p, previous) {
  const gold = p.kind === 'goldEvent';
  let best = .50, pose;
  function sample(x, y, w, h) {
    const s = score(c, p, x, y, w, h);
    if (s > best) { best = s; pose = { cx: x + w / 2, cy: y + h / 2, w, h }; }
  }
  // The previous pose only proposes search windows. The new frame has to
  // pass the same complete picture test before the navigator sees a target.
  if (previous?.kind === p.kind) {
    const cx = (previous.x * c.width - c.left) / c.scale;
    const cy = (previous.y * c.height - c.top) / c.scale;
    const street = Object.hasOwn(streetPair, p.variant) || p.variant === 'culinary';
    const zooms = street ? [1, .96, 1.05, 1.13, 1.21, 1.29, 1.37, 1.45, 1.54] :
      p === blue ? [1, .94, .88, 1.075, 1.16, 1.27] : [1, .94, 1.075, 1.16, 1.27];
    for (const zoom of zooms) {
      const h = previous.size * 495 * zoom, w = h / p.ratio;
      const hotel = Object.hasOwn(hotelPictures, p.variant);
      const reach = street ? 18 : hotel || p.variant === 'flame' ? 9 : 2;
      for (let i = -reach; i <= reach; i++) {
        for (let j = hotel || street ? -3 : -1; j <= 1; j++) {
          const x = cx + (.05 * i - .5) * w, y = cy + (.05 * j - .5) * h;
          if (x >= 24 && y > 0 && x + w < 856 && y + h < 494) sample(x, y, w, h);
        }
      }
    }
  }
  if (best < .72 && p !== red && p !== blue && !p.variant) {
    // Scan horizontal runs of the artwork color once. A run supplies both
    // center and scale proposals. Never use it directly as navigation evidence.
    const scales = gold ? [1.16, 1.32, 1.5, 1.7, 2, 2.4] : [1.09, 1.23, 1.36, 1.49, 1.64];
    for (let cy = 87; cy <= 235; cy += 4) {
      let start = -1, end = -1;
      const row = cy * 880;
      for (let col = 80; col < 802; col += 2) {
        const t = 3 * (row + col), r = c.rgb[t], g = c.rgb[t + 1], b = c.rgb[t + 2];
        if (gold ? r > g + 12 && g > b + 6 : b > g + 24 && r > g + 4) {
          if (start < 0) start = col;
          end = col;
        } else if (start >= 0 && col - end > 4) {
          const span = end - start + 2, cx = (start + end) / 2;
          start = -1;
          if (span < 18 || span > 240 || (cx < 215 && cy < 170) || cx > 720) continue;
          for (const scale of scales) {
            const w = span * scale, h = w * p.ratio;
            const x = cx - w / 2, y = cy - h / 2;
            if (w < 28 || w > 278 || x < 24 || y < 4 || x + w > 856 || y + h > 494) continue;
            sample(x, y, w, h);
            sample(x - w * .05, y, w, h);
            sample(x + w * .05, y, w, h);
          }
        }
      }
    }
  }
  if (!pose) return null;
  const coarse = pose;
  for (const zoom of [.95, .975, 1, 1.025, 1.05]) {
    const w = zoom * coarse.w, h = zoom * coarse.h;
    const radius = Math.min(3, Math.max(2, Math.ceil(w * .023)));
    for (let i = -radius; i <= radius; i++) {
      for (let j = -radius; j <= radius; j++) {
        const x = coarse.cx - w / 2 + i, y = coarse.cy - h / 2 + j;
        if (x >= 0 && y >= 0 && x + w < 880 && y + h < 495) sample(x, y, w, h);
      }
    }
  }
  // The gold corner of the equation list can resemble a tiny painting.
  if (gold && !verifyGoldPainting(c, pose.cx - pose.w / 2, pose.cy - pose.h / 2, pose.w, pose.h)) return null;
  if (best < (p === red || p === blue ? .74 : .70) &&
      !(p === blue && previous?.modelProposal && best >= .59 && skyAbove(c, pose))) return null;
  return { kind: p.kind, x: (c.left + pose.cx * c.scale) / c.width,
    y: (c.top + pose.cy * c.scale) / c.height, size: pose.h / 495, scaleBasis: 'gym-full-frame',
    ...(p === red ? { variant: 'red' } : p === blue ? { variant: 'blue' } : {}) };
}

export function findBlueReward(canvas, previous) {
  return previous?.variant === 'blue' ? match(canvas, blue, previous) : null;
}

export function findPairReward(c, hint) {
  if (!hint || hint.kind !== 'event') return null;
  const p = paired.find(v => v.variant === hint.variant);
  const target = p && match(c, p, hint);
  return target ? { ...target, variant: hint.variant } : null;
}

// A delayed step can change the scale by more than the tracking window
// allows. Only reacquire on the named F prompt, using a close picture
// with both rails in range. Distinct matches make the prompt ambiguous.
export function closePair(c, variant) {
  const results = [];
  for (const id of ['purple', 'green', 'flame']) {
    if (variant && variant !== id) continue;
    for (const dx of [0, -60, 60, -105, 105]) {
      for (const h of [205, 161, 135]) {
        const t = findPairReward(c, { kind: 'event', variant: id,
          x: (c.left + (440 + dx) * c.scale) / c.width, y: (c.top + 162 * c.scale) / c.height, size: h / 495 });
        if (!t || t.size < .27 || Math.abs(t.x - .5) > .12) continue;
        if (!results.some(v => v.variant === t.variant && Math.abs(v.x - t.x) < .035)) results.push(t);
      }
    }
  }
  return results.length === 1 ? { ...results[0], entrance: 'pair', close: true } : null;
}

// The avatar and summon can cover the bottom of the painting. Locate its
// title using high-contrast strokes, then verify the entire title and both
// rails of the upper painting on the same frame.
const lifeArt = { ...nearStreet[0], rows: 12 };
const lifeNames = ['lifeTitle', 'lifeTitleAlt', 'lifeSide', 'lifeSideAlt'].map(k => {
  const t = avenue[k], offsets = [];
  for (let i = 0; i < t.pixels.length; i++) {
    if (t.pixels[i] < 165) continue;
    offsets.push(Math.floor((i % t.grid[0] + .5) * t.box[2] / t.grid[0]) + 880 * Math.floor(i / t.grid[0]));
  }
  // Reject uniformly bright areas before the more expensive correlation.
  const dark = [];
  for (let i = 0; i < t.pixels.length; i += 3) {
    if (t.pixels[i] > 68 || i % 11 > 1) continue;
    dark.push(Math.floor((i % t.grid[0] + .5) * t.box[2] / t.grid[0]) + 880 * Math.floor(i / t.grid[0]));
  }
  return { t, dark, offsets: offsets.filter((_, i) => i % Math.ceil(offsets.length / 16) === 0) };
});
function namedStreetPainting(c, variant) {
  if (variant && variant !== 'cluster') return null;
  for (const { t, offsets, dark } of lifeNames) {
    for (let y = 0; y <= 91; y++) for (let x = 270; x < 495; x++) {
      let missed = 0;
      for (const offset of offsets) {
        if (c.gray[880*y + x + offset] < 123 && ++missed > offsets.length * .42) break;
      }
      if (missed > offsets.length * .42) continue;
      missed = 0;
      for (const offset of dark) {
        if (c.gray[880*y + x + offset] > 112 && ++missed > dark.length * .34) break;
      }
      if (missed > dark.length * .34 || scoreUniversePatch(c, t, x - t.box[0], y - t.box[1]) < .79) continue;
      let best = .68, pose;
      for (let h = 118; h <= 232; h += 3) {
        const w = h / lifeArt.ratio;
        for (let cx = x + 43; cx <= x + 52; cx++) {
          for (let top = y + 26; top < y + 68; top += 2) {
            if (Math.abs(top + h / 2 - 165) > 23) continue;
            const value = score(c, lifeArt, cx - w / 2, top, w, h * 12 / 23);
            if (value > best) { best = value; pose = { cx, top, h }; }
          }
        }
      }
      return pose && { kind: 'event', variant: 'cluster', entrance: 'street', scaleBasis: 'gym-full-frame',
        x: (c.left + c.scale * pose.cx) / c.width, y: (c.top + c.scale * (pose.top + pose.h / 2)) / c.height,
        size: pose.h / 495 };
    }
  }
  return null;
}

// Start only when both distinct paintings are in their doorway positions.
// Subsequent observations must match the same artwork, including its frame.

function streetEntrance(c) {
  if (!['lifeRoof', 'lifeCrossing', 'lifeDoor'].every(k => ['', 'Alt'].some(s =>
    scoreUniversePatch(c, avenue[k+s], 0, 0) >= .71))) return null;
  const pair = streetFrames.map((pattern, i) => match(c, pattern, { kind: 'event',
    x: (c.left + (i ? 549 : 312) * c.scale) / c.width, y: (c.top + 175 * c.scale) / c.height, size: 80 / 495 }));
  if (!pair.every(Boolean) || pair[0].x >= .43 || pair[1].x <= .55 ||
      Math.abs(pair[0].y - pair[1].y) > .03 || Math.abs(pair[0].size - pair[1].size) > .02) return null;
  return { ...pair[0], variant: 'cluster', entrance: 'street' };
}

const kitchen = Object.values(culinary).map(({ colors, rect, head }) => ({
  kind: 'event', variant: 'culinary', colors: Buffer.from(colors, 'base64'), cols: 17, rows: 23,
  head: head.map(p => ({ ...p, pixels: Buffer.from(p.pixels, 'base64') })),
  rect, ratio: rect[3] / rect[2],
}));

function culinaryPainting(c, previous) {
  // Title + art at a known pose may initialize tracking. Subsequent views
  // must retain the artwork. Neither cue authorizes a dialogue choice.
  for (const p of kitchen) {
    const [x, y, w, h] = p.rect;
    const named = p.head.some(label => [-1, 0, 1].some(dy =>
      scoreUniversePatch(c, label, 0, dy) >= .79));
    if (!named && !previous) continue;
    const hint = named ? { kind: 'event', x: (c.left + (x + w / 2) * c.scale) / c.width,
      y: (c.top + (y + h / 2) * c.scale) / c.height, size: h / 495 } : previous;
    const target = match(c, p, hint);
    if (target) return { ...target, variant: p.variant };
  }
  return null;
}

export function findDuEvent(canvas, objective, previous) {
  if ((!objective || objective === 'event') && (!previous || previous.variant === 'culinary')) {
    const kitchen = culinaryPainting(canvas, previous);
    if (kitchen || previous) return kitchen;
  }
  if (!objective || objective === 'event') {
    const pinned = streetFrames.find(p => p.variant === previous?.variant);
    if (pinned) {
      const near = nearStreet.find(p => p.variant === pinned.variant);
      const t = near && previous.size >= .18 && match(canvas, near, previous) || match(canvas, pinned, previous);
      return t ? { ...t, variant: pinned.variant } : namedStreetPainting(canvas, pinned.variant);
    }
    const pair = !previous && (namedStreetPainting(canvas) ?? streetEntrance(canvas));
    if (pair) return pair;
    if (!previous) {
      const masks = match(canvas, nearStreet[1], { kind: 'event',
        x: (canvas.left + 410 * canvas.scale) / canvas.width, y: (canvas.top + 167 * canvas.scale) / canvas.height,
        size: 157 / 495 });
      if (masks) return { ...masks, variant: 'masks', entrance: 'street' };
    }
  }
  if (!previous && (!objective || objective === 'event') &&
      jimTitles.some(t => t.box[1] === 15 && scoreUniversePatch(canvas, t, 0, 0) > .82)) {
    const near = streetEvent(canvas, { x: (canvas.left + canvas.scale * 463) / canvas.width,
      y: (canvas.top + canvas.scale * 165) / canvas.height, size: 190/495 });
    if (near?.size >= .32) return near;
  }
  if (objective === 'event' && (previous?.variant === 'jim' || previous?.modelProposal)) {
    const panel = streetEvent(canvas, previous);
    if (panel || previous.variant === 'jim') return panel;
  }
  if (objective === 'event' && previous?.variant === 'red') {
    return match(canvas, red, previous);
  }
  for (const pattern of patterns) {
    if (objective && pattern.kind !== objective) continue;
    // The bright storefront is not a gold event. The first frame is still
    // dissolving before the door appears, so this also vetoes that transient.
    if (pattern.kind === 'goldEvent' && ['choiceShop', 'choiceFar'].every(k =>
        ['', 'Alt'].some(s => scoreUniversePatch(canvas, avenue[k + s], 0, 0) >= .78))) continue;
    const panel = match(canvas, pattern, previous);
    if (panel) return panel;
  }
  return null;
}
