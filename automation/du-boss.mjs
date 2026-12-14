import { Buffer } from 'node:buffer';
import { duBossTemplates, bossApproach, positions, lockFeatures } from './du-boss-labels.mjs';
import { inspectDuRoom } from './du-room.mjs';
import { finalLabels } from './du-final-labels.mjs';
import { nearLabels } from './du-final-near.mjs';
import { exitLabels } from './du-final-exit.mjs';
import { streetBoss } from './du-first-street.mjs';
import { gymBoss } from './du-gym-boss.mjs';
import { stageBoss } from './du-stage-boss.mjs';
import { nightBoss } from './du-night-boss.mjs';
import { hallBoss } from './du-hall-boss.mjs';
import { eliteLabels } from './du-elite.mjs';
import { paramount } from './du-paramount.mjs';
import { harbinger } from './du-hotel-boss.mjs';
import { rooftop } from './du-rooftop.mjs';
import { nightStreetBoss } from './du-night-entrance.mjs';
import { findOpenDoorGeometry } from './universe-door-geometry.mjs';
import { enemyRibbon, movingLock } from './du-engagement.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';

const patches = Object.fromEntries(Object.entries({ ...duBossTemplates, ...bossApproach, ...positions,
  ...lockFeatures, ...finalLabels, ...nearLabels, ...exitLabels, ...streetBoss, ...gymBoss, ...stageBoss,
  ...nightBoss, ...hallBoss, ...harbinger, ...eliteLabels, ...paramount, ...nightStreetBoss, ...rooftop }).map(([key, patch]) =>
  [key, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

function seen(c, key, minimum, rx = 2, ry = 2) {
  for (let dy = -ry; dy <= ry; dy++) {
    for (let dx = -rx; dx <= rx; dx++) {
      if (scoreUniversePatch(c, patches[key], dx, dy) >= minimum) return true;
    }
  }
  return false;
}

// The Harbinger's dark aura changes the contrast behind the three icons.
// Verify the order, hue and footprint of the icons on the normalized HUD.
// This supplements the target name and cannot determine attack range.
// The Z bobs and changes size. Require both yellow paint and a dark
// outline in the expected space above the already verified silhouette.
function sleepingIcon(c, left, top) {
  let dark = 0, bright = 0, outlined = 0;
  for (let y = top; y < top + 46; y++) for (let x = left; x < left + 31; x++) {
    const k = y * 880 + x;
    if (c.gray[k] < 54) dark++;
    const r = c.rgb[3*k], g = c.rgb[3*k+1], b = c.rgb[3*k+2];
    if (r > 162 && g > 95 && b < 90 && r - b > 96 && g - b > 47) {
      bright++;
      if ([-1, 1, 880, -880, -2, 2, -1760, 1760].some(d => c.gray[k+d] < 48)) outlined++;
    }
  }
  return dark >= 35 && bright >= 22 && outlined >= 6;
}

function harbingerWeaknesses(c) {
  if (c.rgb?.length !== 880 * 495 * 3) return false;
  let steel = 0, fire = 0, wind = 0;
  for (let y = 44; y < 57; y++) for (let x = 468; x < 507; x++) {
    const i = 3 * (880 * y + x);
    const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
    if (x < 480 && r > 133 && g > 125 && b > 115 && Math.abs(r - b) < 40) steel++;
    if (x >= 482 && x < 494 && r > 115 && r > g + 48 && r > b + 33) fire++;
    if (x >= 495 && g > 115 && g > r + 40 && g > b + 9) wind++;
  }
  return steel >= 16 && steel <= 87 && fire >= 32 && fire <= 74 && wind >= 27 && wind <= 60;
}

// The enemy name appears well before the reticle enters normal attack range.
function redLock(c, cx = 270, cy = 185, ring = 'nearRing') {
  if (c.rgb?.length !== 880 * 495 * 3 || !seen(c, ring, .71, 6, 5)) return false;
  const quadrants = [0, 0, 0, 0];
  for (let y = cy - 17; y < cy + 17; y++) {
    for (let x = cx - 15; x < cx + 16; x++) {
      const i = (880 * y + x) * 3;
      const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
      if (r > 155 && r > g + 63 && r > b + 47) quadrants[(x >= cx ? 1 : 0) + (y >= cy ? 2 : 0)]++;
    }
  }
  return quadrants.every(n => n >= 90) && quadrants.reduce((a, b) => a + b) >= 540;
}

function brightRim(c, ring, inner, outer) {
  const mean = radius => {
    let sum = 0;
    for (let i = 0; i < 24; i++) {
      const a = i * Math.PI / 12;
      sum += c.gray[(ring.y + Math.round(radius * Math.sin(a))) * 880 +
        ring.x + Math.round(radius * Math.cos(a))];
    }
    return sum / 24;
  };
  const rim = Math.max(mean(12), mean(13));
  return rim > mean(10) + inner && rim > mean(18) + outer;
}

// Return a single observation. Require a second independent observation before
// moving, and reacquire after every input. Enemy skills and F are never bound.
export function inspectDuBoss(rgba, sharedCanvas, room) {
  const { width, height, data } = rgba ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 768 || height < 432 ||
      !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 || data.length !== width * height * 4) return null;
  const c = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!c || c.width !== width || c.height !== height || c.gray?.length !== 880 * 495) return null;
  const view = room === undefined ? inspectDuRoom(rgba, c) : room;
  if (view?.kind !== 'room' || !['boss', 'elite'].includes(view.roomKind) || view.prompt !== null ||
      !Number.isSafeInteger(view.index)) return null;
  const { index } = view;
  const gold = (key, min, radius = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'gold' + key + s, min, radius, radius));
  if (view.roomKind === 'elite') {
    // The shopfront and the inactive pink door stay visible behind the
    // shadow. Require the centered reticle in addition to the enemy HUD.
    if (index === 10 && gold('ShadowTag', .82) && gold('ShadowIcons', .78) &&
        gold('ShadowStreet', .82) && gold('Atk', .80) &&
        (gold('ShadowHat', .73, 6) || gold('ShadowTilt', .73, 6) || gold('ShadowArm', .73, 5)) &&
        (gold('ShadowLock', .73, 4) || gold('ShadowRing', .73, 4))) {
      const ring = movingLock(c, [414, 131, 481, 210]) ?? movingLock(c, [415, 132, 480, 209]);
      if (ring?.score >= 126 && Math.hypot(ring.x - 447, ring.y - 173) < 9 &&
          brightRim(c, ring, 0, 29)) {
        return { kind: 'boss', index, phase: 'near', action: 'attack', dormantDoor: true,
          at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
          reason: '街口精英进入攻击距离，名称、弱点、帽尖、锁定环和普攻按钮相符。' };
      }
      return null;
    }
    if (index === 8 && !view.door && gold('Devourer', .81) && gold('DevourIcons', .77) &&
        gold('DevourHit', .80) && gold('DevourWall', .80, 4) &&
        (gold('DevourFace', .73, 6) || gold('DevourGift', .74, 6))) {
      const ring = movingLock(c, [447, 126, 499, 176]);
      if (ring?.score >= 136 && Math.hypot(ring.x - 473, ring.y - 151) <= 11 && brightRim(c, ring, -8, 40)) {
        return { kind: 'boss', index, phase: 'near', action: 'attack',
          at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
          reason: '已核实礼盒机甲、弱点图标、锁定环外缘亮度和普攻按钮。' };
      }
      return null;
    }
    if (index === 8 && !view.door && enemyRibbon(c) && gold('BoxTag', .81) &&
        gold('BoxWeak', .76) && gold('BoxBtn', .8) && gold('BoxHall', .82, 4) &&
        gold('BoxCore', .73, 6) && gold('BoxGreen', .73, 6) &&
        !movingLock(c, [352, 86, 549, 245])) {
      return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 1000,
        reason: '商场精英、目标条与礼盒仍在中景，沿中线接近后检查红环。' };
    }
    if (index === 8 && !view.door && gold('Lobby', .83) && gold('FairBanner', .82) &&
        gold('FairButton', .82) && gold('FairBox', .72, 7) && gold('FairChest', .74, 7) &&
        !enemyRibbon(c) && !movingLock(c, [360, 98, 516, 217])) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1050,
        fixedEntry: true, reason: '门厅招牌、精英躯干及礼盒位置已核实，沿中线靠近。' };
    }
    if (index === 7 && enemyRibbon(c) && gold('ArenaTag', .81) && gold('ArenaClose', .8) &&
        gold('ArenaNet', .83) && gold('Atk', .80) && gold('ArenaRobot', .74, 6) && gold('ArenaHorns', .73, 6)) {
      const ring = movingLock(c, [560, 95, 614, 147]);
      if (ring?.score >= 136 && Math.abs(ring.x - 586) <= 10 && Math.abs(ring.y - 120) <= 12 &&
          brightRim(c, ring, 0, 37)) {
        return { kind: 'boss', index, phase: 'near', action: 'attack', dormantDoor: true,
          at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
          reason: '精英双目标、右侧锁定环、目标条和攻击控件均已核实。' };
      }
      return null;
    }
    if (index === 7 && !view.door && gold('ArenaLine', .84) && enemyRibbon(c) &&
        gold('ArenaTag', .81) && gold('ArenaWeak', .77) && gold('Atk', .80) &&
        gold('ArenaUnit', .74, 6) && gold('ArenaSword', .72, 6) &&
        !movingLock(c, [214, 90, 705, 245])) {
      return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 1050,
        reason: '双精英仍在两侧，已有目标条，继续贴近后再读红圈。' };
    }
    if (index === 7 && !view.door && gold('ArenaScore', .85) && gold('ArenaRed', .81) &&
        gold('ArenaLeft', .74, 6) && gold('ArenaRight', .72, 6) && gold('Atk', .81) &&
        !enemyRibbon(c) && !movingLock(c, [260, 104, 630, 226])) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1100,
        reason: '体育馆记分牌与左右精英同时可见，先沿中线靠近。' };
    }
    if (index === 11 && gold('TideName', .83) && gold('TideWeak', .78) &&
        gold('TideButton', .80) && (gold('TideNet', .80) || gold('TideField', .79)) &&
        (gold('TideLetter', .74, 4) || gold('TideQuestion', .74, 4) ||
         gold('TideBand', .83) || gold('TideWall', .84))) {
      // The chest itself glows orange. Require a bright circular rim
      // against both the interior and the background, at the HUD radius.
      const ring = movingLock(c, [369, 94, 510, 155]);
      if (!ring || ring.score < 134) return null;
      if (brightRim(c, ring, 4, 27)) {
        return { kind: 'boss', index, phase: 'near', action: 'attack', dormantDoor: true,
          at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
          reason: '球场精英已在攻击距离内，名称、弱点、红环轮廓和普攻按钮一致。' };
      }
      return null;
    }
    if (view.door || !(gold('Title', .82) || gold('NearName', .82)) ||
        !(gold('Weak', .77) || gold('NearWeak', .77)) || !gold('Atk', .80)) return null;
    if (gold('Rail', .81) && (gold('Bright', .73, 7) || gold('Foot', .78, 5)) &&
        movingLock(c, [238, 104, 297, 152])?.score >= 132) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '金人精英在左侧，目标条、近景位置、红色锁定环和攻击控件已核实。' };
    }
    const question = gold('Question', .83, 3) && (gold('Head', .74, 6) || gold('Leg', .74, 6));
    if ((gold('Beam', .80) || gold('Stone', .80)) &&
        (question || gold('Helm', .75, 5) && gold('Body', .72, 6)) &&
        !movingLock(c, [248, 81, 375, 210])) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1120,
        reason: '精英域金人位于中线左侧，沿空地靠近一次后复核。' };
    }
    return null;
  }
  if (index === 9 && gold('LadyName', .82) && (gold('LadyWeak', .78) || gold('LadyCloseWeak', .80) ||
      gold('LadyHud', .80)) &&
      enemyRibbon(c) &&
      (seen(c, 'attack', .78) || seen(c, 'attack2', .78))) {
    const lock = movingLock(c, [354, 88, 518, 224]);
    if (lock?.score >= 132 && lock.x >= 425 && lock.x <= 480 && lock.y >= 154 && lock.y <= 198 &&
        gold('LadyLamp', .76, 4) && (gold('LadyCat', .74, 4) || gold('LadyStorefront', .80) ||
          gold('LadySleeping', .78, 4))) {
      return { kind: 'boss', index, phase: 'near', action: 'attack', dormantDoor: true,
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '街口灯牌、左侧装置和首领弱点相符，已核实移动红环与普攻。' };
    }
    if (!lock && gold('LadyBench', .79) && gold('LadySign', .78) &&
        (gold('LadyOrb', .76, 5) || gold('LadyWing', .74, 5))) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1100,
        dormantDoor: true, reason: '夜街造物台、首领名称、弱点和中线目标已核实，靠近后复核。' };
    }
  }
  if (index === 4 && !view.door && enemyRibbon(c) && gold('DawnName', .80) &&
      gold('CampusNearWeak', .76) && gold('DawnAttack', .80) &&
      (gold('CampusDevice', .78, 4) || gold('CampusBase', .78, 4)) &&
      (gold('CampusNear', .74, 6) || gold('CampusHood', .74, 6)) && gold('CampusHit', .72, 5) &&
      movingLock(c, [256, 132, 315, 187])?.score >= 126) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
      reason: '庭院左侧首领、装置和锁定环均已核实，使用一次普攻。' };
  }
  if (index === 4 && !view.door && gold('DawnName', .81) && gold('CampusFour', .77) &&
      gold('DawnAttack', .81) && gold('CampusLamp', .81) && gold('CampusWork', .80) &&
      (gold('CampusF', .78) || gold('CampusRest', .78)) &&
      (gold('CampusHat', .73, 6) || gold('CampusZ', .74, 5) || gold('CampusSky', .73, 5)) &&
      !movingLock(c, [266, 85, 426, 227])) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 990,
      reason: '庭院首领、四个弱点、复活装置和造物台均已核对，从中间通道靠近。' };
  }
  if (index === 4 && !view.door && gold('DawnClose', .80) && gold('DawnTri', .76) &&
      gold('DawnAttack', .80) && gold('DawnLeft', .80, 4) && gold('DawnRight', .80, 4) &&
      gold('DawnRed', .71, 6) && movingLock(c, [426, 118, 470, 160])?.score >= 126) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
      reason: '商场首领已锁定，两侧旗帜与攻击控件均可见。' };
  }
  if (index === 4 && !view.door && gold('DawnName', .81) && gold('DawnWeak', .77) &&
      gold('LobbyHand', .80) && gold('DawnScore', .79) && gold('DawnWork', .78) &&
      gold('DawnBot', .74, 6) && !movingLock(c, [381, 92, 500, 227])) {
    return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 1050,
      reason: '商场中景已看到首领目标条，继续沿中线靠近后复核。' };
  }
  if (index === 4 && !view.door && gold('Lobby', .8) && gold('LobbyR', .81) && gold('LobbyL', .8) &&
      gold('LobbyHand', .8) && gold('LobbyHat', .76, 4) && gold('LobbyTorso', .74, 4) &&
      !movingLock(c, [370, 90, 510, 238])) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1100,
      reason: '商场首领和两侧装置已核实，沿中线接近后复核锁定。' };
  }
  const mech = (key, minimum, radius = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'gymBot' + key + s, minimum, radius, radius));
  if (index === 9 && mech('TroupeZ', .8) && mech('TroupeLv', .82) && mech('TroupeIcons', .8) &&
      mech('TroupeWorkbench', .81) && mech('TroupeBanner', .78, 4) && seen(c, 'attack', .80) &&
      movingLock(c, [424, 179, 473, 224])?.score >= 128) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
      reason: '剧团首领在入口就已锁定，确认弱点、场景和普攻控件后尝试一次。' };
  }
  if (index === 9 && !view.door && enemyRibbon(c) && gold('HeavyName', .82) &&
      gold('HeavyIcons', .77) && gold('Atk', .80) && gold('HeavyField', .8, 4) &&
      gold('HeavyClose', .76, 6) && gold('HeavyRing', .73, 4) &&
      movingLock(c, [407, 133, 442, 174])?.score >= 126) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
      reason: '球场边线、首领、锁定标志和普攻控件均匹配。' };
  }
  if (index === 9 && !view.door && enemyRibbon(c) && gold('HeavyName', .82) &&
      gold('HeavyWeak', .78) && gold('Atk', .80) && mech('MiddleDevice', .78, 4) &&
      gold('HeavyBench', .8, 4) && gold('HeavyMiddle', .74, 5) && !movingLock(c, [375, 87, 485, 227])) {
    return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 1100,
      reason: '球场装置、黑色首领和三种弱点已核实，继续沿中线前进。' };
  }
  if (index === 4 && enemyRibbon(c) && mech('Name', .83) && mech('Weak', .8)) {
    if (mech('Nearby', .82, 4) && mech('Star', .8) && mech('Helmet', .7, 6) &&
        movingLock(c, [402, 154, 448, 194])) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 770) / width, (c.top + c.scale * 430) / height],
        reason: '机甲胸前已锁定，近处复活装置和普攻按钮可见。' };
    }
    if (mech('MiddleBench', .8, 3) && mech('MiddleDevice', .77, 3) &&
        mech('MiddleScore', .8, 4) && !movingLock(c, [363, 100, 518, 236])) {
      return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 850,
        reason: '机甲目标和弱点已显示，球馆两侧装置仍在中景，继续靠近一次。' };
    }
  }
  if ([4, 9].includes(index) && !view.door && mech('Bench', .82, 3) && mech('Device', .77, 3) &&
      mech('Score', .84) && !enemyRibbon(c) && (index === 4 ? mech('Body', .72, 6) :
        gold('HeavyTop', .74, 5) && gold('HeavyBlack', .74, 5) && gold('Atk', .80) &&
        !movingLock(c, [379, 111, 487, 219]))) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 920,
      reason: '球场记分牌、两侧装置和前方机甲均已核实，沿中线靠近一次。' };
  }
  const street = (key, minimum, radius = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'streetLamp' + key + s, minimum, radius, radius));
  if (index === 4 && !view.door && enemyRibbon(c) && street('Atk', .81) &&
      (street('Disciple', .82) || street('TagFlare', .82)) &&
      (street('Three', .78) || street('WeakNear', .80) || street('TriFlare', .79))) {
    const ring = movingLock(c, [366, 94, 512, 238]);
    if (ring?.score >= 136 && Math.abs(ring.x - 431) <= 10 && Math.abs(ring.y - 196) <= 11 &&
        street('Pillar', .81, 4) && (street('Helm', .72, 6) || street('Neon', .76, 5) || street('Headpiece', .75, 5))) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '首领名称、弱点、近身红圈和普通攻击按钮均已核实。' };
    }
    if (!ring && street('Temple', .83) && street('Reviver', .8, 4) && street('Machine', .83, 4) &&
        street('WorkbenchTag', .78) && street('Lancer', .73, 5)) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1100,
        reason: '街口首领、复活装置和造物台同时可见，朝中央靠近。' };
    }
  }
  if (index === 4 && street('Atk', .81) && street('Name', .81) && street('Target', .82) && street('Weak', .78)) {
    const lock = movingLock(c, [388, 90, 495, 237]);
    // This ribbon omits the extra status icon and shifts the level text.
    // Bind its arrow, the two near landmarks and the lock independently.
    const close = street('Chevron', .81) && street('ReviverNear', .80, 3) && street('Sigil', .76, 4);
    const disc = close ? movingLock(c, [428, 148, 464, 184], true) : null;
    if (disc?.score >= 132 && Math.abs(disc.x - 446) <= 12 && Math.abs(disc.y - 166) <= 14 &&
        (street('Gold', .73, 6) || street('GoldSide', .73, 6))) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: 'Rocking Rebel 的名称、弱点、近身锁定和普通攻击控件一致。' };
    }
    if (!lock && street('Mark', .77, 4) && street('Revive', .80) &&
        street('Workbench', .79) && street('Stand', .82, 4)) {
      return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 955,
        dormantDoor: true, reason: 'Rocking Rebel 已显示名称，仍在两侧装置后方，向中央靠近后复核。' };
    }
  }
  if (index === 4 && street('Atk', .81) && street('Tower', .85) && street('Device', .78, 3) &&
      street('Bench', .81, 3) && street('Right', .83, 4) && street('Ring', .80, 6) &&
      (street('Sleep', .71, 6) && street('Body', .72, 5) ||
       street('Crown', .67, 6) && street('Sleeve', .72, 6)) && !movingLock(c, [350, 105, 510, 238])) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 760,
      dormantDoor: true, reason: '夜间街道入口、两侧装置和中央休眠目标已核实，靠近后重新读目标。' };
  }
  const harb = (key, min, radius = 2) => ['', 'Alt', 'Other'].some(s =>
    seen(c, 'harb' + key + s, min, radius, radius));
  const ichor = (key, min, radius = 2) => ['', 'Alt'].some(s => seen(c, 'ichor' + key + s, min, radius, radius));
  const par = (key, min, radius = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'par' + key + s, min, radius, radius));
  if (view.door !== null) {
    const door = view.door;
    if (index === 13 && door?.kind === 'door' && Math.abs(door.x - .477) < .035 &&
        Math.abs(door.y - .29) < .04 && door.size > .12 && door.size < .21 &&
        seen(c, 'doorPanel', .84) && seen(c, 'doorEyes', .84) && seen(c, 'finalAttack', .8)) {
      return { kind: 'boss', index, phase: 'exit', action: 'door' };
    }
    // At night the same boss is on another street. Only a second, geometric
    // open-door reading can replace the daylight doorway templates.
    if (index === 13 && door?.kind === 'door' && Math.abs(door.x - .5) < .06 && door.size > .10 &&
        door.size < .30 && door.y > .24 && door.y < .43 && !enemyRibbon(c) &&
        !ichor('Title', .73) && !gold('GiverText', .81) && (seen(c, 'finalAttack', .80) ||
          gold('DuskExit', .82) && gold('DuskShop', .81) && gold('DuskGate', .76, 4) ||
          ichor('Ready', .84) && ichor('Exit', .83, 4))) {
      const open = findOpenDoorGeometry(c);
      if (open && Math.abs(open.x - door.x) < .018 && Math.abs(open.y - door.y) < .03) {
        return { kind: 'boss', index, phase: 'exit', action: 'door' };
      }
    }
    return null;
  }
  if (index === 13) {
    if ((gold('GiverTag', .78) || gold('GiverText', .81) || gold('GiverNear', .81)) &&
        (gold('GiverWeak', .73) || gold('GiverClose', .80)) && seen(c, 'finalAttack', .80)) {
      const lock = movingLock(c, [354, 74, 514, 228]);
      if (lock?.score >= 132 && Math.hypot(lock.x - 448, lock.y - 159) < 13 &&
          gold('GiverFace', .72, 5) && gold('GiverArch', .81)) {
        return { kind: 'boss', index, phase: 'near', action: 'attack',
          at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
          reason: '十字路口首领的目标栏、近景头部、红环和普攻控件均已核实。' };
      }
      if (!lock && gold('GiverLamp', .82) && gold('GiverTower', .80) &&
          (gold('GiverHood', .71, 6) || gold('GiverArm', .74, 5))) {
        return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1100,
          reason: '十字路口的首领名称、弱点、灯柱和高楼已核实，沿中线靠近一次。' };
      }
    }
    if (enemyRibbon(c) && par('Atk', .81) && par('DuskTag', .81) && par('DuskIcons', .76) &&
        par('DuskMask', .72, 6) && par('DuskNear', .81, 4) &&
        movingLock(c, [390, 132, 432, 180])?.score >= 137) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '街道首领已锁定，核对近处楼体、首领名称和攻击控件后普攻。' };
    }
    if (par('Atk', .81) && par('DuskName', .81) && par('DuskWeak', .76) &&
        par('DuskFace', .73, 6) && par('DuskStreet', .81, 4) && par('DuskRed', .74, 6) &&
        !movingLock(c, [373, 95, 475, 193])) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1060,
        reason: '露天街道首领、弱点、面具、躯干与路旁楼体均已核对，靠近一次。' };
    }
    if (par('Atk', .81) && (par('NearName', .81) || par('Title', .81)) &&
        (par('NearWeak', .76) || par('NearB', .78) || par('Weak', .77) || par('MidWeak', .78)) &&
        par('NearMask', .72, 6) && (par('NearWall', .79, 4) || par('WallB', .80, 4) ||
          par('Gate', .76, 4) && par('Post', .75, 4)) &&
        movingLock(c, [414, 130, 473, 181])?.score >= 132 && (par('NearGlow', .72, 7) || par('NearLock', .76, 7))) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '商场首领目标名、弱点、近景锁定环和攻击控件一致。' };
    }
    if (par('Atk', .81) && (par('Title', .81) || par('MidName', .80)) &&
        (par('Weak', .77) || par('MidWeak', .77))) {
      if (par('Closer', .82, 4) && par('Body', .74, 6) && par('Wing', .72, 6) &&
          !movingLock(c, [365, 83, 511, 225])) {
        return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 890,
          reason: '商场首领已接近，距离锁定范围还有一段，前进后重读。' };
      }
      if (par('Hall', .82) && par('Coat', .73, 6) && par('Horn', .76, 5) &&
          !movingLock(c, [359, 100, 522, 223])) {
        return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1060,
          reason: '已核实商场首领名称、弱点和远处轮廓，向前一步复核锁定环。' };
      }
    }
    const harbingerTitle = distance => ['A', 'B'].some(s => seen(c, 'harb' + distance + s, .82));
    if (harb('CloseAttack', .80) && (harb('CloseName', .78) || harbingerTitle('Near')) &&
        (harb('CloseWeak', .74) || harbingerWeaknesses(c)) &&
        harb('Steps', .80) && harb('Mask', .72, 5) && harb('Ring', .73, 5) &&
        movingLock(c, [405, 131, 461, 171])?.score >= 132) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '酒店阶梯、最终首领、目标弱点和普攻锁定环均已核实。' };
    }
    if (harb('Attack', .80) && (harb('Name', .74) || harbingerTitle('Far')) &&
        (harb('Weak', .69) || harbingerWeaknesses(c)) &&
        harb('Lamp', .83) && harb('Gate', .75, 4) && (harb('Foe', .70, 5) || harb('Floor', .72, 4)) &&
        !movingLock(c, [380, 131, 489, 209])) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1100,
        reason: '最终首领、酒店灯柱和关闭的门均在入口位置。' };
    }
    if (!seen(c, 'finalAttack', .80)) return null;
    if (ichor('Title', .79) && (ichor('Weak', .76) || ichor('Wings', .81))) {
      const lock = movingLock(c, [384, 116, 494, 209]);
      // The luminous mouth bleaches the red centre. Bind the lighter colour
      // threshold to its exact reticle, face, and alternate weakness layout.
      const lit = ichor('Wings', .81) && ichor('Near', .82, 4) && ichor('Ring', .83, 4) &&
        movingLock(c, [437, 158, 453, 174], true);
      if (lit || lock && lock.score >= 136 && enemyRibbon(c)) {
        return { kind: 'boss', index, phase: 'near', action: 'attack',
          at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
          reason: '夜景首领名称、弱点、锁定范围与攻击控件已核实。' };
      }
      if (!lock && ichor('Middle', .78, 6) && ichor('Street', .82)) {
        return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 620,
          reason: '夜景首领仍在正前方，已到中景，靠近一次后重查锁定环。' };
      }
      if (!lock && ichor('Sky', .83) && ichor('Face', .76, 7) &&
          (ichor('Aura', .77, 5) || ichor('Hand', .80, 6))) {
        return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 940,
          reason: '夜景街道入口和居中的最终首领已核实，靠近后再次检查。' };
      }
    }
    if (seen(c, 'closeTag', .79) && (seen(c, 'closeWeak', .74) || seen(c, 'closeWeakAlt', .74)) &&
        seen(c, 'closeTower', .84) && seen(c, 'closeHead', .75, 4, 5) && redLock(c, 413, 143, 'closeRing')) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '最终首领近景已锁定，尝试一次普通攻击。' };
    }
    if (seen(c, 'finalTag', .74) && (seen(c, 'finalWeak', .76) || seen(c, 'finalWeakAlt', .76)) &&
        seen(c, 'finalTower', .83) && seen(c, 'finalHead', .73, 5, 6) && seen(c, 'finalAura', .71, 5, 3)) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 940,
        reason: '第三位面最终首领居中，入口、目标和弱点已核实，靠近后复核。' };
    }
    return null;
  }
  const stage = (key, min, radius = 2) => ['', 'Alt', 'Live', 'Dark'].some(s =>
    seen(c, 'stage' + key + s, min, radius, radius));
  const roof = (key, min, radius = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'roof' + key + s, min, radius, radius));
  if (index === 9 && roof('Atk', .80) && roof('Name', .82) && roof('Ribbon', .78) &&
      (roof('Weak', .76) || roof('CloserWeak', .78) || roof('NearWeak', .80))) {
    const lock = movingLock(c, [310, 83, 498, 247]);
    if (lock?.score >= 140 && Math.abs(lock.x - 399) <= 15 && Math.abs(lock.y - 161) <= 14 &&
        roof('NearEye', .82) && roof('NearTag', .8) && roof('NearGift', .74, 4)) {
      // Its armour is also red. The brighter inner disc must coincide
      // with the ordinary ring and the animated target symbol.
      const lit = movingLock(c, [374, 134, 425, 188], true);
      if (lit?.score >= 128 && Math.hypot(lit.x - lock.x, lit.y - lock.y) <= 5 && roof('Halo', .71, 6)) {
        return { kind: 'boss', index, phase: 'near', action: 'attack',
          at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
          reason: '工作台、首领、弱点、目标锁定环和普攻按钮已核实。' };
      }
    }
    if (!lock && roof('Bench', .81) && roof('Side', .80) && roof('Hat', .79) &&
        (roof('Head', .74, 5) || roof('Boot', .72, 4))) {
      return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 1100,
        reason: '天台工作台已靠近，首领仍在正前方，继续至近景核对锁定环。' };
    }
    if (!lock && roof('Bend', .83) && roof('Device', .81) && roof('Gift', .72, 4) &&
        (roof('Face', .72, 6) || roof('Base', .78, 4))) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 920,
        reason: '天台弯道、右侧装置、目标栏与首领位置一致，靠近后再核实锁定。' };
    }
  }
  const troupe = seen(c, 'troupe', .80) || seen(c, 'troupeOther', .80);
  if (index === 4 && stage('Atk', .8) && troupe && stage('Ribbon', .78)) {
    const lock = movingLock(c, [374, 130, 502, 256]);
    if (lock?.score >= 135 && Math.abs(lock.x - 436) < 20 && Math.abs(lock.y - 194) < 17 &&
        stage('NearWeak', .78) && stage('Near', .80, 4) && enemyRibbon(c)) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '剧团名称、弱点、近景和红色锁定环一致，尝试一次普通攻击。' };
    }
    if (!lock && stage('Weak', .75) && stage('Left', .81) && stage('Right', .81) &&
        stage('Bench', .80) && stage('Sleep', .71, 6)) {
      return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 760,
        reason: '两侧数字标记、造物台和剧团首领均可见，直行后检查锁定环。' };
    }
  }
  const hall = (key, min, radius = 2) => ['', 'Alt', 'Idle'].some(s =>
    seen(c, 'hall' + key + s, min, radius, radius));
  if (index === 9 && !view.door && gold('NoonTarget', .81) && gold('NoonWeak', .78) &&
      gold('NoonCenter', .73, 6) && gold('NoonWing', .73, 6) && gold('Atk', .8) &&
      movingLock(c, [414, 201, 440, 227])?.score >= 125 &&
      (gold('NoonRing', .68, 5) || gold('NoonLock', .7, 5))) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
      reason: '核实敌名、弱点、太阳纹章和暗翼，红色锁定环及普攻控件可见。' };
  }
  // Bright gold sign behind the Noontide nameplate washes out the
  // usual bar. Require the sleeping indicator and both body landmarks.
  if (index === 9 && !view.door && gold('NoonName', .81) && gold('NoonIcons', .77) &&
      gold('NoonBench', .8, 4) && sleepingIcon(c, 391, 94) &&
      (gold('NoonSun', .72, 6) || gold('NoonFlare', .73, 6)) &&
      gold('NoonDark', .73, 6) && gold('Atk', .8) && !movingLock(c, [365, 95, 500, 232])) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 890,
      fixedEntry: true, reason: '首领名称、弱点、睡眠图标和造物台一致，沿中线靠近。' };
  }
  if (index === 9 && hall('AtLock', .80) && hall('LockName', .80) && hall('LockWeak', .76) &&
      enemyRibbon(c) && movingLock(c, [431, 130, 461, 154])?.score >= 128 &&
      hall('Crest', .70, 8) && hall('Ring', .67, 8)) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
      reason: '黑潮首领的名称、弱点、轮廓、红色锁定环和普攻控件均已核实。' };
  }
  if (index === 9 && hall('NewAtk', .81) && hall('NearName', .80) && hall('NearWeak', .76) &&
      hall('Foe', .71, 5) && hall('Logo', .82) && (hall('RightLine', .86) || hall('Line', .84)) &&
      !movingLock(c, [398, 110, 498, 170])) {
    return { kind: 'boss', index, phase: 'court-line', action: 'forward', key: 'w', durationMs: 890,
      reason: '大厅窗框、徽记和黑潮首领相符，越过球场边线再检查锁定环。' };
  }
  if (index === 9 && hall('MidAtk', .81) && hall('Name', .80) && hall('Weak', .76) &&
      hall('Middle', .74, 5) && hall('Post', .80) && hall('Emblem', .80) &&
      !movingLock(c, [398, 110, 498, 164])) {
    return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 850,
      reason: '黑潮目标、弱点和中景造物台可见，继续靠近后再核对锁定环。' };
  }
  if (index === 9 && hall('Attack', .82) && hall('Seal', .81) &&
      hall('Left', .76) && hall('Right', .78) && hall('Body', .76, 5) && !enemyRibbon(c)) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 920,
      reason: '大厅两侧装置、门上徽记和中央首领已核实，靠近后检查目标栏。' };
  }
  if (!(seen(c, 'attack', .76) || seen(c, 'attack2', .76))) return null;
  if (index === 9 && enemyRibbon(c) && troupe &&
      (seen(c, 'troupeWeak', .79) || seen(c, 'troupeWeakOther', .79))) {
    // The red banner to the right of the scoreboard can also pass the
    // colour test. Restrict search to the body and verify the ring pattern.
    if (seen(c, 'arenaClose', .81) && seen(c, 'troupeHead', .72, 6, 6) &&
        movingLock(c, [407, 169, 455, 211]) && seen(c, 'reticle', .72, 5, 5)) {
      return { kind: 'boss', index, phase: 'near', action: 'attack',
        at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
        reason: '球场首领的弱点、近景和目标身上的锁定环一致，尝试一次普攻。' };
    }
    if (seen(c, 'troupeStation', .83) && seen(c, 'troupeScore', .81) && seen(c, 'troupeBody', .72, 6, 6)) {
      return { kind: 'boss', index, phase: 'middle', action: 'forward', key: 'w', durationMs: 850,
        reason: '目标名称和弱点已出现，球场装置与中景位置相符，再靠近一次。' };
    }
  }
  if (index === 9 && seen(c, 'courtScore', .81) && seen(c, 'courtBoard', .76, 3, 3) &&
      seen(c, 'courtSleeper', .74, 6, 6) && (seen(c, 'courtReviver', .78) || seen(c, 'gymReviver', .83)) &&
      (seen(c, 'courtStation', .78) || seen(c, 'gymMachine', .83))) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 920,
      reason: '球场入口、两侧装置与中央休眠目标可见，靠近后另行核对锁定。' };
  }
  if (index === 4 && seen(c, 'GryTag', .78) && seen(c, 'GryWeak', .76) && enemyRibbon(c) &&
      movingLock(c, [419, 187, 481, 225])) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 771) / width, (c.top + c.scale * 430) / height],
      reason: '街道首领已锁定，名称、弱点和攻击控件均可见。' };
  }
  if (index === 4 && seen(c, 'GryTag', .78) && seen(c, 'GryWeak', .76) &&
      seen(c, 'GryWork', .76) && seen(c, 'GryCity', .82) &&
      (seen(c, 'GryWing', .73, 6, 6) || seen(c, 'GryMark', .76, 5, 7))) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 760,
      reason: '首领名称、弱点、街道入口和造物台已核对，靠近后复核锁定状态。' };
  }
  if (index === 9 && (seen(c, 'nearTag', .81) || seen(c, 'nearTagAlt', .81)) &&
      seen(c, 'nearWeak', .84) && (seen(c, 'nearWork', .80) || seen(c, 'nearWorkAlt', .80)) &&
      seen(c, 'nearBoss', .77, 6, 5) && redLock(c)) {
    return { kind: 'boss', index, phase: 'near', action: 'attack',
      at: [(c.left + c.scale * 811) / width, (c.top + c.scale * 447) / height],
      reason: '第二位面首领身上已出现红色锁定环，尝试一次普通攻击。' };
  }
  if (index === 9 && (seen(c, 'ascended', .79) || seen(c, 'ascendedAlt', .79)) && seen(c, 'weak', .82) &&
      (seen(c, 'revive2', .71, 5, 3) || seen(c, 'reviveAlt', .71, 5, 3) || seen(c, 'revivePost', .71, 5, 3)) &&
      (seen(c, 'work2', .75, 5, 3) || seen(c, 'workAlt', .75, 5, 3) || seen(c, 'workPost', .75, 5, 3)) &&
      seen(c, 'body2', .76, 6, 5)) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 1050,
      reason: '第二位面入口显示目标时仍在普通攻击范围外，先靠近首领。' };
  }
  if (index === 4 && seen(c, 'reviver', .76, 6, 4) && seen(c, 'workbench', .75, 6, 4) &&
      seen(c, 'question', .75, 8, 5) && seen(c, 'sleep', .73, 4, 4) && seen(c, 'firstEnemy', .70, 6, 5)) {
    return { kind: 'boss', index, phase: 'entry', action: 'forward', key: 'w', durationMs: 760,
      reason: '首领居中，出口关闭，两侧复活装置和造物台可见。' };
  }
  return null;
}
