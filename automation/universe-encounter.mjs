import { Buffer } from 'node:buffer';
import { setTimeout as sleep } from 'node:timers/promises';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { encounterTemplates } from './universe-encounter-templates.mjs';
import { autumnLabels } from './du-autumn-labels.mjs';
import { dayLabels } from './du-daylight.mjs';
import { courtLabels } from './du-court.mjs';
import { nightLabels } from './du-night.mjs';
import { duplexLabels } from './du-night-street.mjs';
import { stationLabels } from './du-terminal.mjs';
import { avenueLabels } from './du-avenue.mjs';
import { foyerLabels } from './du-foyer.mjs';
import { campusLabels } from './du-campus.mjs';
import { courtFormation, courtRim, enemyRibbon, markedFormation, movingLock, summonedOrb } from './du-engagement.mjs';
import { readDuHeader } from './du-room.mjs';

const patches = Object.fromEntries(Object.entries({ ...encounterTemplates, ...autumnLabels, ...dayLabels, ...courtLabels, ...nightLabels, ...duplexLabels, ...foyerLabels, ...stationLabels, ...campusLabels,
  ...Object.fromEntries(Object.entries(avenueLabels).map(([name, patch]) => ['avenue' + name, patch])) }).map(([name, patch]) =>
  [name, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

function seen(canvas, name, min = 0.74, xRadius = 1, yRadius = 1) {
  const patch = patches[name];
  const step = xRadius > 10 ? 2 : 1;
  for (let y = -yRadius; y <= yRadius; y += step) {
    for (let x = -xRadius; x <= xRadius; x += step) {
      if (scoreUniversePatch(canvas, patch, x, y) >= min) return true;
    }
  }
  return false;
}

function illuminatedCharge(c, left, top) {
  let purple = 0;
  for (let y = top; y < top + 13; y++) {
    for (let x = left; x < left + 11; x++) {
      const i = 3 * (y * 880 + x);
      const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
      if (b > 130 && b > g + 36 && r > g + 19) purple++;
    }
  }
  return purple >= 8;
}

// The blue field outlasts an occluded orb, but disappears on expiry.
// Read it on both sides of the character. An ambiguous floor blocks E.
function packFieldActive(c) {
  let blue = 0;
  for (const x of [345, 506]) {
    for (let y = 405; y < 440; y += 3) {
      const i = 3 * (y * 880 + x);
      const g = c.rgb[i + 1], b = c.rgb[i + 2];
      if (b > 75 && b > g + 45) blue++;
    }
  }
  return blue >= 19;
}

export async function inspectCombatRoom(jpeg) {
  let rgba;
  try { rgba = await decodeTrainingJpeg(jpeg); } catch { return inspectCombatFrame(null); }
  return inspectCombatFrame(rgba);
}

export function inspectCombatFrame(rgba) {
  const result = { scene: 'other', layout: null, normalEnemies: [], techniquePoints: null,
    silverWolf: false, summon: false, canUseTechnique: false };
  let c;
  try { c = makeUniverseCanvas(rgba); } catch { return result; }
  if (!c) return result;
  if (seen(c, 'blessing', 0.80)) return { ...result, scene: 'blessing' };
  if (seen(c, 'battleSpeed', 0.81) && seen(c, 'battleAuto', 0.78)) return { ...result, scene: 'battle' };
  const header = readDuHeader(c);
  // The same street occurs on several planes. A changed room numeral
  // must not mask the combination of combat HUD, scenery and target bar.
  const leaves = (name, min, r = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'autumn' + name + s, min, r, r));
  const autumnTarget = header?.roomKind === 'combat' && header.index &&
    seen(c, 'autumnRoom', .87, 4, 3) && enemyRibbon(c);
  const autumn = autumnTarget || seen(c, 'autumnTitle', .78) && seen(c, 'autumnRoom', .72, 4, 3);
  const day = seen(c, 'dayTitle', .76, 3, 1) && seen(c, 'dayRoom', .77, 4, 4);
  const college = (key, min, r = 2) => ['', 'Alt', 'Imp'].some(s =>
    seen(c, 'campus' + key + s, min, r, r));
  const campus = header?.roomKind === 'combat' && header.index === 1 &&
    college('Arch', .84) && college('Banner', .81) &&
    (college('Door', .76, 4) || college('KnightGate', .80, 4));
  const station = (key, min, r = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'station' + key + s, min, r, r));
  const terminal = header?.roomKind === 'combat' && header.index >= 5 && header.index <= 8 &&
    station('Sign', .82) && station('Map', .83) && station('Post', .8) && station('Entry', .72, 4);
  const twin = (name, min, r = 2) => (name === 'Right' ? ['', 'Side'] : ['', 'Alt', 'Large', 'Small', 'Side']).some(s =>
    seen(c, 'duplex' + name + s, min, r, r));
  const twins = header?.roomKind === 'combat' && [2, 3].includes(header.index) &&
    twin('Block', .86) && twin('Gate', .65, 3) && twin('Ribbon', .78);
  const nightMark = (key, min, radius = 2) => ['', 'Alt'].some(s => seen(c, 'night' + key + s, min, radius, radius));
  const night = header?.roomKind === 'combat' && [10, 11].includes(header.index) &&
    nightMark('Sky', .85) && nightMark('Rail', .74, 4) && nightMark('Room', .55, 4);
  const boulevard = (key, min, radius = 2) => ['', 'Alt'].some(s =>
    seen(c, 'avenue' + key + s, min, radius, radius));
  const sunlight = (key, min, r = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'avenuesun' + key + s, min, r, r));
  const streetDay = header?.roomKind === 'combat' && header.index === 10 &&
    sunlight('Lamp', .83) && sunlight('Shop', .81) && sunlight('Gate', .79, 4);
  const hotel = header?.roomKind === 'combat' && [10, 11].includes(header.index) &&
    boulevard('post', .85) && nightMark('HotelEntrance', .76, 3);
  const packMark = (key, min, r = 2) => ['', 'Alt', 'Cast', 'Live', 'Float'].some(s =>
    seen(c, 'pack' + key + s, min, r, r));
  const arcade = header?.roomKind === 'combat' && header.index && packMark('Lamp', .83) &&
    packMark('Wall', .83) && seen(c, 'streetRoom', .78, 4, 4);
  const stripe = (key, min, r = 2) => ['', 'Alt', 'Cast'].some(s =>
    seen(c, 'stripe' + key + s, min, r, r));
  const near = (key, min, r = 2) => ['', 'Alt', 'Cast', 'Neon', 'Lit'].some(s =>
    seen(c, 'lockPack' + key + s, min, r, r));
  const nearPack = header?.roomKind === 'combat' && header.index === 11 &&
    near('Gate', .64, 3) && near('Lamp', .81);
  const crossing = header?.roomKind === 'combat' && [10, 11].includes(header.index) &&
    stripe('Gate', .76) && stripe('Lamp', .77) && stripe('Window', .79);
  const pack = nearPack || crossing || header?.roomKind === 'combat' && [10, 11].includes(header.index) &&
    packMark('Gate', .72, 4) && (packMark('Billboard', .82) ||
      packMark('Lamp', .76) && packMark('Wall', .75));
  const nightPair = header?.roomKind === 'combat' && header.index >= 5 && header.index <= 8 &&
    boulevard('tideLamp', .87) && boulevard('tideGate', .76, 3);
  const avenue = header?.roomKind === 'combat' && header.index &&
    (nightPair || hotel || boulevard('post', .85) && boulevard('gate', .80, 3));
  const lobby = (key, min, radius = 2) => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'foyer' + key + s, min, radius, radius));
  const shaded = header?.roomKind === 'combat' && header.index && lobby('Cast', .82);
  const tide = header?.roomKind === 'combat' && header.index &&
    lobby('Portal', .82, 3) && lobby('Passage', .78, 3) &&
    (enemyRibbon(c) || lobby('Tide', .82) && lobby('TideWeak', .77)) &&
    ((lobby('TideFoe', .74, 5) || lobby('TideWatch', .75, 5)) && markedFormation(c, 'foyer') ||
     lobby('Tide', .82) && lobby('TideWeak', .77) && markedFormation(c, 'foyer-four'));
  const patrol = header?.roomKind === 'combat' && header.index === 3 &&
    lobby('Portal', .84, 3) && lobby('Passage', .82, 3) && lobby('Patrol', .80) &&
    lobby('ThreeWeak', .75) && lobby('Guard', .73, 5);
  const marked = !!tide || patrol || header?.roomKind === 'combat' && header.index && lobby('NearBadge', .81) &&
    lobby('NearGate', .79, 3) && lobby('Borisin', .83) && lobby('Weak', .75);
  const markedEntrance = shaded && lobby('FairShade', .82) && lobby('FairAfter', .76, 4);
  const tags = markedEntrance && (markedFormation(c, 'foyer') || markedFormation(c, 'foyer-four'));
  const fairCast = markedEntrance && (header.index === 11 || !!tags);
  const fair = fairCast || header?.roomKind === 'combat' && header.index === 11 &&
    lobby('FairBadge', .83) && lobby('FairSign', .78) && lobby('FairGate', .75, 4);
  const foyer = header?.roomKind === 'combat' && header.index &&
    (fair || marked || shaded && lobby('Shaded', .76, 3) || lobby('Badge', .84) &&
      (lobby('Gate', .79, 3) || seen(c, 'foyerGateIdle', .80, 3, 3)));
  const foyerPair = foyer && !marked && header.index === 3 && lobby('TopPair', .85) &&
    lobby('Trio', .76, 4) && lobby('Nightcap', .74, 5);
  const courtView = header?.roomKind === 'combat' && header.index ? courtFormation(c) : null;
  const court = (seen(c, 'courtTitle', .82, 2, 1) && seen(c, 'courtRoom', .8, 3, 3)) || !!courtView;
  if (!seen(c, 'hudExit') || !seen(c, 'hudBag') ||
      !(day || streetDay || campus || court || night || twins || terminal || avenue || pack || foyer || autumn || seen(c, 'combatTitle', 0.78, 8, 1) || seen(c, 'gymCombatTitle', 0.78, 8, 1))) return result;
  result.scene = 'combatRoom';
  if (header?.roomKind === 'combat' && header.index) result.index = header.index;
  result.silverWolf = seen(c, 'silverWolf', 0.72, day ? 2 : 1) || seen(c, 'gymSilverWolf', 0.76) ||
    (autumn && seen(c, 'autumnWolf', .78, 2, 2)) || (court && seen(c, 'courtWolf', .79)) || !!courtView?.wolf;
  result.silverWolf ||= !!foyer && (lobby('Wolf', .79) || !!marked && lobby('NearWolf', .79));
  result.summon = !!courtView?.summon || seen(c, 'summon', 0.76, 2, 2) || !!foyer &&
    (lobby('Summon', .81) || !!marked && lobby('NearSummon', .81)) && lobby('Label', .79);
  // A zero count has empty pips. Require an illuminated purple charge as
  // independent evidence before accepting a supported positive numeral.
  if (courtView?.five && illuminatedCharge(c, 808, 373)) {
    result.techniquePoints = 5;
  } else if (pack && illuminatedCharge(c, 788, 380) && packMark('Two', .86, 1)) {
    result.techniquePoints = 2;
  } else if ((hotel || autumnTarget) && illuminatedCharge(c, 794, 377) && !illuminatedCharge(c, 805, 372) &&
      (hotel && nightMark('HotelThree', .86, 1) || autumnTarget && leaves('Three', .86, 1) && leaves('Skill', .80))) {
    result.techniquePoints = 3;
  } else if (illuminatedCharge(c, 788, 380) && (seen(c, 'pointsTwo', 0.80) || seen(c, 'pointsTwoResized', 0.82) ||
      (court && seen(c, 'courtTwo', .86)) ||
      (autumn && (seen(c, 'autumnTwo', .84) || seen(c, 'autumnTwoSmall', .85))))) {
    result.techniquePoints = 2;
  } else if (illuminatedCharge(c, 808, 373) && (seen(c, 'pointsFive', 0.80) ||
      (day && (seen(c, 'dayFive', .86) || seen(c, 'dayFiveSmall', .86))) ||
      ((autumnTarget || arcade && enemyRibbon(c)) && leaves('Skill', .82) && leaves('Five', .88, 1)) ||
      ((avenue || arcade) && boulevard('five', .86, 1)))) {
    result.techniquePoints = 5;
  } else if ((night || foyer) && illuminatedCharge(c, 787, 388) && !illuminatedCharge(c, 789, 376) &&
      (nightMark('One', .88, 1) || foyer && lobby('One', .86, 1))) {
    result.techniquePoints = 1;
  } else if (courtView?.four && illuminatedCharge(c, 797, 373)) {
    result.techniquePoints = 4;
  }
  // The recorded layouts each have distinct enemy appearances. Two
  // independent bodies or a verified target label plus body must be visible.
  if (streetDay) {
    result.layout = 'sunlit-street';
    result.silverWolf = sunlight('Wolf', .8);
    result.summon = sunlight('Skill', .81) && sunlight('Label', .79);
    if (illuminatedCharge(c, 788, 380) && sunlight('Two', .86, 1)) result.techniquePoints = 2;
    if (sunlight('Left', .73, 6)) result.normalEnemies.push('left');
    if (sunlight('Right', .73, 6)) result.normalEnemies.push('right');
    if (enemyRibbon(c) && sunlight('Name', .8) && sunlight('Weak', .78)) result.normalEnemies.push('target-label');
    if (result.normalEnemies.length !== 3 || packFieldActive(c) || movingLock(c, [335, 105, 530, 255])) {
      result.techniquePoints = null;
    }
  } else if (campus) {
    result.layout = 'campus';
    result.summon = college('Skill', .80) && college('Summon', .80);
    if (illuminatedCharge(c, 808, 373) && college('Five', .86, 1)) result.techniquePoints = 5;
    if (college('Left', .72, 5)) result.normalEnemies.push('left');
    if (college('Centre', .72, 6)) result.normalEnemies.push('centre');
    if (college('Right', .72, 5)) result.normalEnemies.push('right');
    // A highlighted guard and a Cloud Knight flank the same inactive
    // entrance. Require their distinct label and at least one visible body.
    if (college('Knight', .81) && college('Four', .78) && college('KnightGate', .80, 4)) {
      const guard = college('Guard', .72, 6), patrol = college('Patrol', .73, 6);
      if (guard || patrol) {
        result.normalEnemies = ['target-label'];
        if (guard) result.normalEnemies.push('left');
        if (patrol) result.normalEnemies.push('right');
      }
    } else if (college('Name', .8) && college('Weak', .77)) result.normalEnemies.push('target-label');
  } else if (terminal) {
    result.layout = 'terminal';
    result.silverWolf ||= station('Wolf', .8);
    const command = station('Summon', .8) && station('Label', .78);
    result.summon ||= command;
    if (command && illuminatedCharge(c, 794, 377) && !illuminatedCharge(c, 805, 372) &&
        station('Three', .86, 1)) result.techniquePoints = 3;
    if (station('Left', .70, 6)) result.normalEnemies.push('left');
    if (station('Centre', .73, 6)) result.normalEnemies.push('centre');
    if (station('Right', .71, 7)) result.normalEnemies.push('right');
    if (station('Name', .81) && station('Weak', .75)) result.normalEnemies.push('target-label');
  } else if (twins) {
    result.layout = 'duplex';
    result.silverWolf ||= twin('Wolf', .82);
    result.summon ||= twin('Label', .8) && twin('Skill', .78);
    if (twin('Left', .74, 5)) result.normalEnemies.push('left');
    if (twin('Right', .73, 5)) result.normalEnemies.push('right');
    if (twin('Name', .82) && twin('Weak', .77)) result.normalEnemies.push('target-label');
  } else if (nearPack) {
    result.layout = 'trotters';
    result.silverWolf ||= near('Wolf', .80);
    if (near('Left', .71, 5)) result.normalEnemies.push('left');
    if (near('Inner', .69, 5)) result.normalEnemies.push('centre');
    if (near('Name', .77) && near('Weak', .70) && enemyRibbon(c)) result.normalEnemies.push('target-label');
    if (result.normalEnemies.includes('target-label') && result.normalEnemies.length >= 2 && near('Attack', .81)) {
      result.nearPack = true;
      // The ring pulses and can be lit by a passing summon. Trust its
      // geometry alone only when both adjacent enemies are still visible.
      const ring = movingLock(c, [500, 219, 530, 253]);
      if (ring?.score >= 128 && (near('Lock', .67, 6) ||
          result.normalEnemies.length === 3 && ring.score >= 138)) {
        result.attackAt = [(c.left + 771 * c.scale) / c.width, (c.top + 430 * c.scale) / c.height];
      }
    }
  } else if (crossing) {
    result.layout = 'trotters';
    if (stripe('Left', .71, 6)) result.normalEnemies.push('left');
    if (stripe('Right', .71, 6)) result.normalEnemies.push('right');
    if (stripe('Second', .74, 5)) result.normalEnemies.push('centre');
    if (stripe('Name', .79) && stripe('Weak', .75)) result.normalEnemies.push('target-label');
  } else if (pack) {
    result.layout = 'trotters';
    if (packMark('Left', .73, 6)) result.normalEnemies.push('left');
    if (packMark('Right', .72, 6)) result.normalEnemies.push('right');
    if (packMark('First', .73, 5) || packMark('Second', .73, 5)) result.normalEnemies.push('centre');
    if (packMark('Name', .80) && packMark('Weak', .76)) result.normalEnemies.push('target-label');
  } else if (tide) {
    result.layout = 'foyer';
    result.silverWolf ||= lobby('HighWolf', .80) || lobby('FairWolf', .78) || lobby('TideWolf', .81) || lobby('AfterWolf', .81);
    result.summon = lobby('Pet', .8) && (lobby('LabelFit', .8) || lobby('AfterLabel', .8));
    result.normalEnemies = ['left', 'right', 'centre'].filter(k => tide[k]);
    result.normalEnemies.push('target-label');
  } else if (patrol) {
    result.layout = 'foyer';
    result.silverWolf ||= lobby('AfterWolf', .79);
    result.summon = lobby('Pet', .8) && (lobby('LabelFit', .80) || lobby('AfterLabel', .8));
    result.normalEnemies.push('right', 'target-label');
  } else if (marked) {
    result.layout = 'foyer';
    if (lobby('NearLeft', .74, 5)) result.normalEnemies.push('left');
    if (lobby('NearRight', .74, 5)) result.normalEnemies.push('right');
    if (lobby('NearCentre', .73, 5)) result.normalEnemies.push('centre');
  } else if (tags) {
    result.layout = 'foyer';
    result.silverWolf ||= lobby('FairWolf', .78) || lobby('HighWolf', .80);
    result.summon = lobby('FairSkill', .80) &&
      (lobby('FairLabel', .80) || lobby('LabelFit', .81) || lobby('AfterLabel', .82));
    result.castInProgress = true;
    result.normalEnemies = ['left', 'right', 'centre'].filter(k => tags[k]);
  } else if (fair) {
    result.layout = 'foyer';
    result.silverWolf ||= lobby('FairWolf', .78);
    result.summon = lobby('FairSkill', .80) && lobby('FairLabel', .80);
    result.techniquePoints = illuminatedCharge(c, 808, 373) && lobby('FairFive', .86, 1) ? 5 : null;
    if (lobby('FairCentre', .73, 5) || fairCast && (lobby('FairSleep', .74, 5) || lobby('FairTorso', .78, 4))) result.normalEnemies.push('centre');
    if (lobby('FairLeft', .73, 5) || fairCast && lobby('FairLitLeft', .74, 5)) result.normalEnemies.push('left');
    if (lobby('FairRight', .75, 6) || fairCast && lobby('FairLitRight', .75, 5)) result.normalEnemies.push('right');
  } else if (foyerPair) {
    result.layout = 'foyer';
    result.silverWolf ||= lobby('HighWolf', .80);
    result.summon = lobby('Pet', .8) && (lobby('LabelFit', .80) || lobby('AfterLabel', .8));
    result.castInProgress = true;
    result.normalEnemies.push('left', 'right');
  } else if (foyer) {
    result.layout = 'foyer';
    if (lobby('Left', .74, 6) || shaded && lobby('Side', .74, 6)) result.normalEnemies.push('left');
    if (lobby('Right', .73, 6)) result.normalEnemies.push('right');
    if (lobby('Middle', .74, 6) || shaded && lobby('Centre', .73, 6)) result.normalEnemies.push('centre');
  } else if (nightPair) {
    result.layout = 'avenue';
    if (boulevard('tideLeft', .75, 5)) result.normalEnemies.push('left');
    if (boulevard('tideRight', .78, 5)) result.normalEnemies.push('right');
    if (boulevard('tideName', .79) && boulevard('tideRing', .76)) result.normalEnemies.push('target-label');
    if (illuminatedCharge(c, 787, 388) && !illuminatedCharge(c, 789, 376) &&
        boulevard('one', .88, 1)) result.techniquePoints = 1;
  } else if (hotel) {
    result.layout = 'avenue';
    if (nightMark('HotelClock', .73, 6)) result.normalEnemies.push('left');
    if (nightMark('HotelGuard', .72, 6)) result.normalEnemies.push('right');
    if (nightMark('HotelCentre', .74, 6)) result.normalEnemies.push('centre');
    if (nightMark('HotelMemos', .79) && nightMark('HotelPair', .76)) result.normalEnemies.push('target-label');
  } else if (avenue) {
    result.layout = 'avenue';
    if (boulevard('right', .74, 5) && boulevard('head', .75, 5)) result.normalEnemies.push('right');
    if (boulevard('left', .70, 6)) result.normalEnemies.push('left');
    if (boulevard('centre', .77, 4)) result.normalEnemies.push('centre');
    if (boulevard('target', .79) && boulevard('weak', .77)) result.normalEnemies.push('target-label');
  } else if (night) {
    result.layout = 'night';
    if (nightMark('Left', .68, 6)) result.normalEnemies.push('left');
    if (nightMark('Centre', .71, 5)) result.normalEnemies.push('centre');
    if (nightMark('Right', .73, 6)) result.normalEnemies.push('right');
  }
  for (const layout of result.layout ? [] : court ? ['court'] : day ? ['day'] : autumn ? ['autumn'] : ['street', 'gym']) {
    if (!courtView && !seen(c, layout + 'Room', 0.66, 7, 5)) continue;
    const signs = [];
    if (courtView?.left || seen(c, layout + 'Left', 0.64, 20, 8) ||
        arcade && nightMark('StreetClock', .72, 6)) signs.push('left');
    if (courtView?.right || seen(c, layout + 'Right', 0.65, 20, 8) ||
        layout === 'autumn' && autumnTarget && (leaves('Hare', .72, 6) || leaves('Patrol', .76, 6)) ||
        arcade && nightMark('StreetJester', .72, 6)) signs.push('right');
    if (layout === 'autumn' && autumnTarget && leaves('Centre', .74, 5)) signs.push('centre');
    if (arcade && nightMark('StreetHat', .74, 5)) signs.push('centre');
    if (courtView?.carried && courtView.centre) signs.push('centre');
    if (layout === 'street' && (seen(c, 'streetTarget', 0.78, 3, 1) ||
        arcade && enemyRibbon(c) && nightMark('StreetMemos', .78))) signs.push('target-label');
    if (layout === 'day' && seen(c, 'dayTarget', .8, 3, 1)) signs.push('target-label');
    if (layout === 'autumn' && (autumnTarget || seen(c, 'autumnTarget', .8, 3, 1))) signs.push('target-label');
    if (!court && signs.length === 1 && signs[0] !== 'target-label' && enemyRibbon(c)) signs.push('target-label');
    result.layout = layout;
    result.normalEnemies = signs;
    break;
  }
  if (result.index) {
    result.activeOrb = courtView?.active ?? summonedOrb(c);
    if (streetDay) result.activeOrb ||= summonedOrb(c, true) || courtRim(c, 2) || courtRim(c, 568);
    if (terminal && result.activeOrb && result.silverWolf && result.summon &&
        result.normalEnemies.includes('target-label') && result.normalEnemies.length >= 3 &&
        !movingLock(c, [302, 118, 577, 230])) result.approach = 'terminal-orb';
    if (twins) {
      // A carried summon can obscure either flank or the entire screen.
      // Its target ribbon is already visible at the entrance.
      result.castInProgress = true;
      result.activeOrb ||= summonedOrb(c, true) || courtRim(c, 2) || courtRim(c, 568);
      if (result.activeOrb && result.silverWolf && result.summon && result.normalEnemies.length >= 2 &&
          result.normalEnemies.includes('target-label')) result.approach = 'duplex-orb';
    }
    if (pack) {
      // The idle animation suppresses both the blue glow and the ball.
      // This layout was validated with a carried summon only.
      result.castInProgress = true;
      if (!nearPack && packFieldActive(c) && result.normalEnemies.includes('target-label') &&
          result.normalEnemies.length >= 3 && result.silverWolf && result.summon) {
        result.approach = crossing ? 'trotters-crossing' : 'trotters-marked';
      }
    }
    if (courtView?.carried) result.castInProgress = true;
    // The same ball can orbit out of view. A dimmed crest inhibits all
    // further casts. Movement still requires an actual orb sighting.
    if (fair) {
      result.activeOrb ||= summonedOrb(c, true) || courtRim(c, 2) || courtRim(c, 568);
      if (fairCast) result.castInProgress = true;
    }
    if (foyer && (shaded || marked || foyerPair)) {
      result.castInProgress = true;
      result.activeOrb ||= summonedOrb(c, true);
    }
    if (foyerPair) {
      result.activeOrb ||= courtRim(c, 2) || courtRim(c, 568);
      if (result.activeOrb && result.silverWolf && result.summon && !enemyRibbon(c)) result.approach = 'foyer-pair';
    }
    if (courtView?.pair && result.index === 3 && result.activeOrb && result.silverWolf &&
        result.summon && !movingLock(c, [284, 100, 589, 232])) result.approach = 'court-pair';
    if (courtView?.centre && courtView.left && !courtView.targeted && result.silverWolf &&
        result.activeOrb && result.summon && result.normalEnemies.includes('left')) {
      result.approach = 'court-orb';
    }
    if (courtView?.carried && !courtView.pair && courtView.right && result.activeOrb && !courtView.targeted &&
        result.silverWolf && result.summon) result.approach = 'court-orb';
    if (night && result.activeOrb && !enemyRibbon(c) && result.silverWolf && result.summon &&
        result.normalEnemies.includes('left') && result.normalEnemies.includes('centre')) result.approach = 'night-orb';
    // At the second landmark both the named target and its weakness row
    // are visible. The orbiting ball can now be behind the camera.
    if (marked && result.silverWolf && result.summon && result.normalEnemies.length >= 2 &&
        !movingLock(c, [313, 105, 583, 245])) result.approach = 'foyer-marked';
    if (!marked && foyer && shaded && result.activeOrb && !enemyRibbon(c) && result.silverWolf && result.summon &&
        result.normalEnemies.includes('centre') && result.normalEnemies.length >= 2) result.approach = 'foyer-orb';
  }
  result.canUseTechnique = Boolean(result.layout && result.normalEnemies.length >= 2 &&
    result.techniquePoints > 0 && result.silverWolf && result.summon && !result.activeOrb && !result.castInProgress);
  return result;
}

// A charge change alone never authorizes movement. Once the summon is
// visible, only an unchanged distant formation may need a short approach.
export async function runCombatEncounter({ observe, press, attack, onStep, wait = sleep, now = Date.now,
  inspect = inspectCombatRoom, signal, maxFrames = 24, outcomeFrames = 0, roomIndex }) {
  if (!Number.isInteger(outcomeFrames) || outcomeFrames < 0 || outcomeFrames > 8) {
    throw new RangeError('战后只读复核最多 8 帧。');
  }
  const trace = [];
  let casts = 0, approaches = 0, lastCapture = -Infinity, lastInput = -Infinity, formation, castLayout;
  let active = false, attacks = 0, lock;
  let previousApproach;
  const finish = (mode, reason) => ({ mode, reason, casts, approaches, attacks, trace });
  // If the final approach uses the last frame, reserve a small read-only
  // window for its outcome. Never let it issue another input.
  for (let step = 0; step < maxFrames + outcomeFrames; step++) {
    if (step >= maxFrames && !trace.slice(-outcomeFrames).some(row => row.action)) break;
    if (signal?.aborted) return finish('stop', 'aborted');
    const frame = await observe();
    if (['expired', 'captcha', 'remoteLogin'].includes(frame?.auth)) return finish('stop', 'authentication');
    if (frame?.auth !== 'ready' || frame.blocker !== 'none' || !frame.jpeg ||
        !Number.isSafeInteger(frame.capturedAt)) return finish('agent', 'unverified-screen');
    if (frame.capturedAt <= lastCapture || frame.capturedAt < lastInput) { await wait(350); continue; }
    lastCapture = frame.capturedAt;
    const view = await inspect(frame.jpeg);
    const entry = { step, capturedAt: lastCapture, ...view };
    trace.push(entry);
    if (onStep) await onStep(entry, frame, view);
    if (signal?.aborted) return finish('stop', 'aborted');
    if (now() - lastCapture > 15000 || now() < lastCapture) return finish('agent', 'expired-frame');
    if (view.scene === 'blessing' || view.scene === 'battle') return finish('agent', view.scene);
    if (view.index && roomIndex && view.index !== roomIndex) return finish('agent', 'unexpected-room');
    if (attacks || step >= maxFrames) { await wait(450); continue; }
    active ||= !!view.activeOrb || view.castInProgress === true;
    // A carried summon can leave a Trotter pack untouched. Require two
    // independent in-range sightings of the same basic attack control.
    const xy = view.attackAt;
    const inRange = typeof attack === 'function' && roomIndex === 11 && view.index === roomIndex &&
      view.scene === 'combatRoom' && view.layout === 'trotters' && view.silverWolf && view.summon &&
      view.normalEnemies?.length >= 2 && view.normalEnemies.includes('target-label') &&
      Array.isArray(xy) && xy.length === 2 && xy.every(n => Number.isFinite(n) && n > .72 && n < .98) &&
      lastCapture - lastInput >= 1400;
    if (inRange) {
      formation = undefined;
      if (!lock || lastCapture - lock.t > 5000 || xy.some((n, i) => Math.abs(n - lock.xy[i]) > .004)) {
        lock = { t: lastCapture, xy, bytes: Buffer.from(frame.jpeg), gaps: 0 };
      } else if (lastCapture - lock.t >= 350 && !lock.bytes.equals(Buffer.from(frame.jpeg))) {
        entry.action = 'attack';
        await attack(xy);
        attacks++;
        lastInput = now();
      }
      await wait(450);
      continue;
    }
    // Wait through at most two occluded pulses of the same stationary
    // formation. A frame without a fresh lock never authorizes an attack.
    if (lock && !xy && view.nearPack && view.index === 11 && view.scene === 'combatRoom' &&
        view.layout === 'trotters' && view.silverWolf && view.summon && view.castInProgress &&
        view.normalEnemies?.includes('target-label') && lastCapture - lock.t < 4500 && lock.gaps < 2) {
      lock.gaps++;
      await wait(450);
      continue;
    }
    lock = undefined;
    const fixed = view.layout === 'court' && view.approach === 'court-orb' ||
      (view.layout === 'foyer' && view.approach === 'foyer-pair' ||
       view.layout === 'court' && view.index === 3 && view.approach === 'court-pair') && view.castInProgress &&
        view.normalEnemies?.includes('left') && view.normalEnemies.includes('right') ||
      view.layout === 'duplex' && view.approach === 'duplex-orb' && view.castInProgress &&
        view.normalEnemies?.includes('target-label') ||
      ['night', 'foyer', 'terminal'].includes(view.layout) && view.approach === view.layout + '-orb' &&
        view.normalEnemies?.includes('centre');
    const flank = view.normalEnemies?.includes('left') || view.normalEnemies?.includes('right') &&
      (['foyer', 'trotters', 'duplex', 'terminal'].includes(view.layout) || view.layout === 'court' && view.castInProgress && view.normalEnemies.includes('centre'));
    const marked = view.castInProgress && (view.layout === 'foyer' && view.approach === 'foyer-marked' &&
      view.normalEnemies?.length >= 2 || view.layout === 'trotters' &&
      ['trotters-marked', 'trotters-crossing'].includes(view.approach) &&
      view.normalEnemies?.length >= 3 && view.normalEnemies.includes('target-label'));
    const continued = ['foyer-orb', 'foyer-pair'].includes(previousApproach) && view.approach === 'foyer-marked' ||
      previousApproach === 'trotters-marked' && view.approach === 'trotters-crossing';
    const allowed = !approaches && fixed || (!approaches || continued) && marked;
    const approach = view.scene === 'combatRoom' && allowed &&
      view.index && view.index === roomIndex && (view.activeOrb || marked) &&
      view.silverWolf && view.summon && flank &&
      (!casts || castLayout === view.layout) && lastCapture - lastInput >= 1400;
    const occludedPack = formation?.phase.startsWith('trotters-') && !approach &&
      view.index === roomIndex && view.scene === 'combatRoom' && view.silverWolf && view.summon &&
      ['street', 'trotters'].includes(view.layout) && !view.canUseTechnique &&
      step === formation.step + 1;
    // One frame with the orb in front of the controls is harmless if
    // the same landmarks and target ribbon remain visible throughout.
    const occludedTwin = formation?.phase === 'duplex-orb' && !approach && step === formation.step + 1 &&
      view.index === roomIndex && view.scene === 'combatRoom' && view.layout === 'duplex' &&
      view.castInProgress && !view.canUseTechnique && view.normalEnemies?.includes('target-label');
    if ((!approach || formation?.phase !== view.approach) && !occludedPack && !occludedTwin ||
        formation && lastCapture - formation.capturedAt > 5000) formation = undefined;
    if (approach) {
      formation ??= { step, capturedAt: lastCapture, phase: view.approach, bytes: Buffer.from(frame.jpeg) };
      if (lastCapture - formation.capturedAt >= 350 && !formation.bytes.equals(Buffer.from(frame.jpeg))) {
        entry.action = 'w';
        entry.durationMs = view.approach === 'trotters-crossing' ? 1050 : marked ? 800 : 725;
        await press('w', entry.durationMs);
        previousApproach = view.approach;
        approaches++;
        lastInput = now();
      }
    } else if (!casts && !approaches && !active) {
      // A plane banner or idle animation can briefly hide the central
      // formation. Only retry a verified combat HUD at the expected index.
      if (!view.canUseTechnique && roomIndex &&
          (step < 3 && view.scene === 'other' || roomIndex === view.index &&
            view.scene === 'combatRoom' && step < (view.layout === 'foyer' ? 8 : 3))) {
        await wait(350);
        continue;
      }
      if (!view.canUseTechnique) return finish('agent', 'unverified-encounter');
      entry.action = 'e';
      await press('e', 65);
      castLayout = view.layout;
      casts++;
      lastInput = now();
    }
    await wait(450);
  }
  return finish('agent', 'outcome-unconfirmed');
}
