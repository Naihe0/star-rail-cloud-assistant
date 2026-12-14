import { Buffer } from 'node:buffer';
import { scoreUniversePatch } from './universe-room-vision.mjs';
import { engagementLabels } from './du-engagement-labels.mjs';
import { courtCarry } from './du-court-carry.mjs';

const marks = Object.fromEntries(Object.entries({ ...engagementLabels, ...courtCarry }).map(([key, p]) =>
  [key, { ...p, pixels: Buffer.from(p.pixels, 'base64') }]));
function seen(c, name, floor, radius = 2) {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (scoreUniversePatch(c, marks[name], dx, dy) >= floor) return true;
    }
  }
  return false;
}

// Different backgrounds show through the same three fragments of the target
// ribbon. Its presence identifies a target, not attack range.
export function enemyRibbon(c) {
  const has = (suffix, floor) => ['', 'second', 'day', 'final'].some(k => seen(c, k + suffix, floor));
  return has('targetZ', .73) && has('targetLv', .70) && has('targetChevron', .75);
}

// Look for the cyan upper hemisphere and pink underside in the same columns.
// The initial flash and nearby glowing props are insufficient on their own.
export function summonedOrb(c, leftSide = false) {
  let columns = 0;
  for (let x = leftSide ? 67 : 460; x < (leftSide ? 410 : 749); x += 2) {
    let cyan = 0, pink = 0;
    for (let y = 130; y < 375; y += 2) {
      const i = (y * 880 + x) * 3;
      const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
      if (b >= 232 && g >= 161 && b - r > 44 && g - r > 18) cyan++;
      if (cyan >= 7 && b >= 225 && r >= 185 && b - g > 42 && r - g > 20) pink++;
    }
    if (pink >= 4) columns++;
  }
  return columns >= 20;
}

// Sunglasses split the cyan cap in two. In the dark court, compare the
// centres of the bright cap and the pink lower rim on one side at a time.
export function courtRim(c, start) {
  let cyan = 0, pink = 0, cx = 0, cy = 0, px = 0, py = 0;
  for (let x = start; x < start + 310; x += 2) for (let y = 130; y < 409; y += 2) {
    const i = 3 * (y * 880 + x);
    const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
    if (b >= 230 && g > 151 && b - r > 40 && g - r > 15) { cyan++; cx += x; cy += y; }
    if (r > 181 && b > 210 && r - g > 13 && b - g > 33) { pink++; px += x; py += y; }
  }
  if (cyan < 350 || pink < 360) return false;
  const gap = py / pink - cy / cyan;
  return Math.abs(cx / cyan - px / pink) < 45 && gap > 25 && gap < 128;
}

// An active summon tags distant enemies with small gold symbols. These
// can outlive an occluded silhouette. Restrict the measurements to the
// verified combat entrance. A symbol alone cannot permit E or an attack.
export function markedFormation(c, layout) {
  if (!['foyer', 'court', 'foyer-four', 'court-pair'].includes(layout)) return null;
  const mark = (x, y) => {
    const points = new Set();
    for (let j = y - 19; j <= y + 19; j++) for (let i = x - 15; i <= x + 15; i++) {
      const k = 3 * (j * 880 + i);
      const r = c.rgb[k], g = c.rgb[k + 1], b = c.rgb[k + 2];
      if (r <= 225 || g <= 170 || b >= 180 || r - g <= 5 || g - b <= 22) continue;
      points.add(j * 880 + i);
    }
    if (points.size < 14 || points.size > 180) return false;
    for (const first of points) {
      const cluster = [first];
      points.delete(first);
      let x1 = Infinity, y1 = Infinity, x2 = 0, y2 = 0;
      for (const p of cluster) {
        const i = p % 880, j = Math.floor(p / 880);
        x1 = Math.min(x1, i);
        x2 = Math.max(x2, i);
        y1 = Math.min(y1, j);
        y2 = Math.max(y2, j);
        for (const delta of [-881, -880, -879, -1, 1, 879, 880, 881]) {
          if (points.delete(p + delta)) cluster.push(p + delta);
        }
      }
      if (cluster.length >= 14 && cluster.length <= 130 && x2 - x1 >= 3 && x2 - x1 <= 15 &&
          y2 - y1 >= 3 && y2 - y1 <= 16 && Math.abs(x1 + x2 - 2 * x) < 23) return true;
    }
    return false;
  };
  if (layout === 'court-pair') {
    return mark(345, 155) && mark(516, 153) ? { left: true, right: true, centre: false } : null;
  }
  if (layout === 'foyer-four') {
    // Two inner enemies leave the centreline open. The doorway itself
    // sits in the gap. Require both sides and at least three marked units.
    const left = mark(361, 140), right = mark(529, 138);
    const a = mark(407, 155), b = mark(481, 154);
    if ([left, right, a, b].filter(Boolean).length < 3) return null;
    return { left, right, centre: true };
  }
  const left = mark(354, 145), right = mark(524, 145);
  const centre = mark(layout === 'foyer' ? 444 : 437, layout === 'foyer' ? 137 : 149);
  return centre && (left || right) ? { left, right, centre } : null;
}

// Before casting, both strips of flooring are brown. The summoned field
// turns them violet, even when the ball has gone behind the camera.
function bareCourt(c, start) {
  let brown = 0;
  for (let y = 394; y < 454; y += 3) for (let x = start; x < start + 60; x += 3) {
    const i = 3 * (y * 880 + x);
    const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
    if (r > 85 && r < 158 && r - b > 17 && r - g > 12 && Math.abs(g - b) < 18) brown++;
  }
  return brown >= 300;
}

// At the sports hall entrance the scoreboard is immediately above the
// sleeping centre enemy. Walking a few metres moves both landmarks enough
// to invalidate the entrance test. The orb can completely hide the right side.
export function courtFormation(c) {
  const league = (k, floor, r = 2) => ['', 'Alt', 'Small'].some(s => seen(c, 'league' + k + s, floor, r));
  // The summoned ball can cover the scoreboard. Both flags, the window,
  // and an unobscured centre and flank give movement evidence only.
  const carriedPair = league('Blue', .82) && league('Window', .80) && league('Head', .77, 4) &&
    (league('LeftEdge', .79, 4) || league('DarkRight', .8, 5));
  const dim = league('Shade', .82) && (league('DarkLeft', .74, 6) || league('DarkRight', .75, 6));
  const entrance = (dim || league('Score', .83)) && (league('Entry', .76, 4) || league('Frame', .8, 4));
  const tags = (dim || carriedPair) && markedFormation(c, 'court');
  if (league('Flag', .82) && league('Blue', .82) && league('Window', .80) &&
      league('Frame', .80, 4) && !enemyRibbon(c) && markedFormation(c, 'court-pair')) {
    const active = summonedOrb(c) || summonedOrb(c, true) ||
      [60, 279, 451].some(x => courtRim(c, x));
    return { carried: true, active, targeted: false, pair: true, left: true, right: true,
      wolf: league('Wolf', .8), summon: league('Skill', .80) && league('Label', .80) };
  }
  if (league('Flag', .8) && (entrance || carriedPair)) {
    const active = summonedOrb(c) || summonedOrb(c, true) || courtRim(c, 451) || courtRim(c, 60);
    const carried = !entrance || !!tags || dim || active || !bareCourt(c, 323) || !bareCourt(c, 514);
    return { carried, active, targeted: enemyRibbon(c), five: league('Five', .85, 1),
      left: tags?.left || league('Left', .73, 5) || dim && league('DarkLeft', .74, 6) || carriedPair && league('LeftEdge', .79, 4),
      right: tags?.right || league('Right', .74, 6) || (dim || carriedPair) && league('DarkRight', .75, 6),
      centre: tags?.centre || carriedPair || league('Centre', .74, 5) || dim && (league('DarkCentre', .73, 5) || league('Sleep', .80, 5)),
      wolf: league('Wolf', .80), summon: league('Skill', .80) && league('Label', .80) };
  }
  if (!seen(c, 'scoreBoard', .82) || !seen(c, 'flag', .84)) return null;
  const shade = (key, score, radius = 2) => ['', 'Alt', 'Front', 'Day', 'Small'].some(s =>
    seen(c, 'shade' + key + s, score, radius));
  if (shade('Gate', .83, 3) && shade('Centre', .77, 4)) {
    const active = summonedOrb(c) || summonedOrb(c, true) || courtRim(c, 451) || courtRim(c, 60);
    // The shaded portrait flashes during the orb's orbit. With the ball
    // present the label suffices for movement only. Carried forbids a cast.
    const carried = active || !bareCourt(c, 323) || !bareCourt(c, 514);
    return { carried, centre: true, left: shade('Left', .72, 5), right: shade('Right', .74, 5),
      active, targeted: enemyRibbon(c),
      wolf: shade('Wolf', .81), summon: active && shade('Label', .82) || shade('Skill', .86) && shade('Label', .79),
      four: shade('Four', .86, 1) };
  }
  const gate = seen(c, 'inactiveGate', .78) || seen(c, 'shadedGate', .83);
  const centre = gate && (seen(c, 'watch', .80) || seen(c, 'altWatch', .84));
  const left = seen(c, 'courtBody', .70, 4) || seen(c, 'courtBody2', .70, 4);
  return { left, centre, active: summonedOrb(c), wolf: seen(c, 'shade', .83), targeted: enemyRibbon(c) };
}

// The lock moves with the monster. Check a filled disc with a distinct
// perimeter at the scale of the in-range reticle. A red wall fails the
// perimeter check. Callers must still verify boss, room and attack HUD.
export function movingLock(c, [x1, y1, x2, y2], luminous = false) {
  function red(x, y) {
    const i = 3 * (880 * y + x);
    const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
    return luminous ? r > 192 && r - g > 32 && r - b > 35 :
      r > 175 && r - g > 51 && r - b > 32;
  }
  let winner;
  for (let y = y1; y <= y2; y += 2) {
    for (let x = x1; x <= x2; x += 2) {
      if (!red(x, y)) continue;
      let inner = 0, edge = 0;
      const quarters = [0, 0, 0, 0];
      for (let dy = -13; dy <= 13; dy += 2) {
        for (let dx = -13; dx <= 13; dx += 2) {
          if (dx * dx + dy * dy > 196 || !red(x + dx, y + dy)) continue;
          inner++;
          quarters[(dx > 0 ? 1 : 0) + (dy > 0 ? 2 : 0)]++;
        }
      }
      if (inner < 126 || quarters.some(n => n < 26)) continue;
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12;
        if (red(x + Math.round(19 * Math.cos(a)), y + Math.round(19 * Math.sin(a)))) edge++;
      }
      if (edge <= 9 && (!winner || inner - edge > winner.score)) winner = { x, y, score: inner - edge };
    }
  }
  return winner;
}
