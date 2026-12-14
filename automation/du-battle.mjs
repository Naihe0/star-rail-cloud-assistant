import { Buffer } from 'node:buffer';
import { inspectBattleFrame } from './battle-vision.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { roomTemplates } from './universe-room-templates.mjs';
import { duBattleTemplates } from './du-battle-samples.mjs';
import { awardSamples } from './du-award-samples.mjs';
import { rewardLabels } from './du-reward-labels.mjs';
import { windowSamples } from './du-window-samples.mjs';
import { upgradeSamples } from './du-reward-upgrade.mjs';
import { rareMiracle } from './du-rare-miracle.mjs';
import { pairReceipt } from './du-upgraded-pair.mjs';
import { bossTies } from './du-boss-equations.mjs';
import { lottoLabels } from './du-lotto.mjs';
import { gymAwards } from './du-gym-awards.mjs';
import { lateMiracles } from './du-late-miracles.mjs';
import { scaledRewards } from './du-scaled-rewards.mjs';
import { weeklySamples } from './du-weekly.mjs';
import { slipMiracles } from './du-slip-miracles.mjs';
import { debtSamples } from './du-debt.mjs';
import { freeBlessingSamples } from './du-single-gift.mjs';
import { compareEquationReadiness, rankExpandedEquations, equationReadiness } from './du-equation.mjs';
import { expansionReceipt } from './du-expanded-notice.mjs';
import { grandSamples } from './du-grand.mjs';
import { signalSamples } from './du-signals.mjs';
import { shuffleSamples } from './du-reshuffle.mjs';
import { passTargets } from './du-pass-targets.mjs';
import { weightSamples } from './du-boss-curios.mjs';
import { bossCounts } from './du-progress-digits.mjs';
import { cardPrint, sameDuCards, titlePrint } from './du-choice.mjs';

const labels = ['maskLeveledUp', 'wishpowerObtained', 'levelAdvanced', 'selectMiracle', 'wishpowerMaxed', 'blessing'];
import { fragmentReceipts } from './du-fragment-receipts.mjs';

const samples = { ...duBattleTemplates, ...fragmentReceipts, ...passTargets, ...awardSamples, ...rewardLabels, ...windowSamples, ...upgradeSamples, ...rareMiracle,
  ...pairReceipt, ...bossTies, ...gymAwards, ...lateMiracles, ...scaledRewards, ...weeklySamples, ...slipMiracles,
  ...debtSamples, ...freeBlessingSamples, ...lottoLabels, ...expansionReceipt, ...grandSamples, ...weightSamples, ...signalSamples,
  ...bossCounts, ...shuffleSamples,
  ...Object.fromEntries(labels.map(name => [name, roomTemplates[name]])) };
const patches = Object.fromEntries(Object.entries(samples).map(([key, patch]) =>
  [key, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));
for (const key of ['eqConfirm', 'miracleConfirm']) {
  const patch = patches[key];
  patches[key + 'Active'] = { ...patch, pixels: patch.pixels.map(v => Math.max(0, 255 - v * 1.45)) };
}

const offsets = [0, -1, 1, -2, 2];
const selectedSizes = ['', 'Alt', 'Large', 'Small'];
function seen(c, key, cutoff = .79, dx = 0) {
  for (const y of offsets) {
    for (const x of offsets) {
      if (scoreUniversePatch(c, patches[key], dx + x, y) >= cutoff) return true;
    }
  }
  return false;
}

function at(c, x, y) {
  return [(c.left + x * c.scale) / c.width, (c.top + y * c.scale) / c.height];
}

// A selected miracle expands around its slot. Re-read the same text
// against the current artwork instead of trusting the previous position.
function enlarged(c, key, origin, center, minimum = .78) {
  const source = patches[key];
  const [x, y, w, h] = source.box;
  for (const z of [1.05, 1.06, 1.07]) {
    const sample = { ...source, box: [center + (x - origin) * z, 254 + (y - 254) * z, w * z, h * z] };
    for (const dy of offsets) for (const dx of offsets) {
      if (scoreUniversePatch(c, sample, dx, dy) >= minimum) return true;
    }
  }
  return false;
}

function expandedEquation(c) {
  const review = { kind: 'review', phase: 'equationExpanded' };
  const receipt = parts => ['', 'Alt'].some(s => parts.every(k => seen(c, 'receipt' + k + s, .8)));
  const standalone = receipt(['top', 'seal']) && (receipt(['left', 'right']) || closeCaption(c)) &&
    equationReadiness(c, 440)?.progress === 2;
  if (!standalone && (!seen(c, 'expanded', .76) || !seen(c, 'expansionLeft') || !seen(c, 'expansionRight'))) return review;
  const names = [
    ['Bald Creator', 'expandedCreator', 'creatorLabel'],
    ['The Wellerman', 'expandedWellerman', 'wellermanLabel'],
    ['Exorcist', 'expandedExorcist', 'exorcistLabel'],
    ['Imperial Sting', 'imperial', 'imperialPaths'],
    ['Starlight Bandits', 'starlight', 'starlightPaths'],
  ].filter(([, title, paths]) => seen(c, title) && seen(c, paths, .85));
  if (standalone && receipt(['bakerTitle', 'bakerPair'])) names.push(['Disastrous Baker']);
  if (standalone && receipt(['FeudTitle', 'FeudPair'])) names.push(['Brainiac Feud']);
  if (standalone && receipt(['LottoTitle', 'LottoPair', 'LottoPower'])) names.push(['Galactic Grand Lotto']);
  const prints = [titlePrint(c), cardPrint(c, 440, 284)];
  const noticePrints = sameDuCards(prints, prints, 2) ? prints : undefined;
  // A complete single-card notice is dismissible without attributing it
  // to a known equation. No count or name is inferred in that case.
  if (standalone && !names.length && !equationReadiness(c, 224) && !equationReadiness(c, 655)) {
    // Two equations may share their first path and most of the artwork.
    // Compare independent title and description regions below the badges.
    return { kind: 'dismiss', phase: 'equationExpanded', signature: 'expanded:standalone',
      noticePrints, at: at(c, 440, 448) };
  }
  if (names.length !== 1) return review;
  const [[name]] = names;
  const result = { kind: 'dismiss', phase: 'equationExpanded', name,
    signature: 'expanded:' + name, ...(noticePrints ? { noticePrints } : {}), at: at(c, 440, 448) };
  if (name === 'The Wellerman' && progressMatches(c, 'expanded', 0)) {
    result.confirmedPaths = { elation: 4, hunt: 7 };
  }
  if (name === 'Brainiac Feud' && ['', 'Alt'].some(s =>
    seen(c, 'receiptFeudLeft' + s, .94) && seen(c, 'receiptFeudRight' + s, .94))) {
    result.confirmedPaths = { erudition: 4, elation: 2 };
  }
  if (name === 'Galactic Grand Lotto' && progressMatches(c, 'lottoActive', 0)) {
    result.confirmedPaths = { propagation: 6, elation: 4 };
  }
  return result;
}

function singleReceipt(c, includeTitle = false) {
  const prints = [cardPrint(c, 440, 154), cardPrint(c, 440, 271)];
  if (includeTitle) prints.push(titlePrint(c));
  return sameDuCards(prints, prints, prints.length) ? prints : undefined;
}

function closeCaption(c) {
  return ['', 'Alt'].some(s => seen(c, 'fourCloseL' + s, .81) && seen(c, 'fourCloseR' + s, .81));
}

function passTarget(c) {
  const all = (...keys) => ['', 'Alt'].some(s => keys.every(k => seen(c, 'pass_' + k + s, .84)));
  const exactLevels = (...keys) => ['', 'Alt'].some(s => keys.every(k => seen(c, 'pass_' + k + s, .93)));
  if (!all('picker', 'draw', 'confirm') && !all('bPicker', 'bDraw', 'bOk')) return null;
  // A level-five Combat card in the draw pile may already carry a beacon.
  // Only the captured icon-free card face and adjacent selection are eligible.
  const glow = x => {
    let count = 0;
    for (let j = 110; j < 207; j++) for (let i = x; i < x + 100; i++) {
      const p = 3 * (j * 880 + i);
      const r = c.rgb[p], g = c.rgb[p + 1], b = c.rgb[p + 2];
      if (g > 150 && g > r + 40 && b > r + 25 && Math.abs(g - b) < 62) count++;
    }
    return count;
  };
  const first = glow(23), second = glow(126);
  const target = (signature, action, x, y) =>
    ({ kind: 'passTarget', signature, action, at: at(c, x, y) });
  // The draw pile can contain no Combat domain. Only the exact
  // Elite 3, Elite 2, Aberration layout allows the alternate target.
  if (all('eText', 'eNum', 'eRight')) {
    if (first > 820 && second < 670 && all('chosenFirst', 'threeBeacons', 'eCard', 'eSecond', 'eCurrent') &&
        exactLevels('lv3Badge', 'eNext2')) return target('beacon:elite2', 'select', 175, 156);
    if (second > 820 && first < 670 && all('ePicked', 'eCaption', 'eFace', 'eChaos') &&
        exactLevels('eRaised2', 'eDetail2')) return target('beacon:elite2', 'confirm', 744, 430);
  }
  if (first > 820 && second < 670 && (all('chosenFirst') || all('bFirst'))) {
    if (all('boost', 'boostType', 'boostAmount', 'firstCombat', 'faceOne', 'clearOne', 'detail', 'sword') &&
        exactLevels('farFour', 'detailFour', 'nextOne')) return target('combat:1+2', 'select', 175, 156);
    if (all('boost', 'boostType', 'boostAmount', 'firstCombat', 'firstTwo', 'targetTwo', 'detail', 'sword')) {
      return target('combat:2+2', 'confirm', 744, 430);
    }
    if (all('beacon', 'number', 'initial', 'initialDetail', 'second', 'secondFive', 'open')) {
      return target('beacon:combat5', 'select', 175, 156);
    }
  }
  if (second > 820 && first < 670 &&
      all('boost', 'boostType', 'boostAmount', 'clearFour', 'chosenOne', 'faceChosen', 'detail', 'sword') &&
      exactLevels('activeOne', 'detailOne')) return target('combat:1+2', 'confirm', 744, 430);
  if (second > 820 && first < 670 &&
      all('beacon', 'number', 'chosenSecond', 'markedFive', 'markedCombat', 'targetFive', 'beam', 'bDetail', 'bSword')) {
    return target('beacon:combat5', 'confirm', 744, 430);
  }
  return null;
}

function notice(c) {
  if (['', 'Alt'].some(s => ['Title', 'Type', 'Level', 'Detail', 'Left', 'Right'].every(part =>
      seen(c, 'insured' + part + s, .82)))) {
    return { kind: 'dismiss', phase: 'beaconDeployed', signature: 'combat-insurance', at: at(c, 307, 465) };
  }
  if (['', 'Alt'].some(s => ['raised', 'level', 'arrow', 'closeL', 'closeR'].every(k =>
      seen(c, 'pass_' + k + s, .82)))) {
    return { kind: 'dismiss', phase: 'waypointUpgrade', signature: 'single', at: at(c, 307, 452) };
  }
  if (['', 'Alt'].some(s => ['Head', 'Total', 'Left', 'Right'].every(part =>
      seen(c, 'upgradeBatch' + part + s, .82)) &&
      [0, 142, 284, 426, 568].filter(dx =>
        seen(c, 'upgradeBatchArrow' + s, .82, dx) && seen(c, 'upgradeBatchLevel' + s, .82, dx)
      ).length >= 3)) {
    return { kind: 'dismiss', phase: 'waypointUpgrade', signature: 'batch', at: at(c, 305, 458) };
  }
  if (['', 'Alt'].some(s => ['Title', 'Type', 'Tag', 'Glow', 'L', 'R'].every(k =>
      seen(c, 'pass_elite' + k + s, .82)) && seen(c, 'receiptSingleRail' + s, .83))) {
    return { kind: 'dismiss', phase: 'beaconDeployed', signature: 'elite-blessing', at: at(c, 307, 465) };
  }
  if (['', 'Alt'].some(s => ['Head', 'Bottom', 'Rail', 'Text', 'Type', 'Left', 'Right'].every(part =>
      seen(c, 'receiptSingle' + part + s, .81)))) {
    return { kind: 'dismiss', phase: 'beaconDeployed', signature: 'aberration-beacon',
      noticePrints: [cardPrint(c, 440, 207), cardPrint(c, 440, 256)], at: at(c, 307, 465) };
  }
  if (['', 'Alt'].some(s => ['Title', 'Detail', 'Icon', 'Combat', 'Left', 'Right'].every(part =>
      seen(c, 'trotter' + part + s, .80)))) {
    return { kind: 'dismiss', phase: 'beaconDeployed', signature: 'blessing-trotter', at: at(c, 307, 465) };
  }
  if (['', 'Alt'].some(s => ['Seal', 'Text', 'Left', 'Right'].every(part =>
        seen(c, 'curioSingle' + part + s, .82)) ||
        seen(c, 'curioScaledSeal' + s, .85) && seen(c, 'curioScaledText' + s, .83) && closeCaption(c))) {
    const diet = ['', 'Alt'].some(s => seen(c, 'curioSingleName' + s, .84));
    return { kind: 'dismiss', phase: 'curiosObtained', signature: diet ? 'high-calorie-diet' : 'single-curio',
      noticePrints: singleReceipt(c), at: at(c, 305, 461) };
  }
  if (['', 'Alt'].some(s => ['Raised', 'Total', 'Left', 'Right', 'Arrow'].every(part =>
        seen(c, 'grand' + part + s, .79)))) {
    return { kind: 'dismiss', phase: 'waypointUpgrade', signature: 'twelve', at: at(c, 305, 458) };
  }
  if (['', 'Alt'].some(s => ['Title', 'Seal', 'Left', 'Right', 'Bottom', 'End'].every(k =>
      seen(c, 'giftSingle' + k + s, .80)))) {
    return { kind: 'dismiss', phase: 'blessingObtained', signature: 'single',
      noticePrints: singleReceipt(c, true), at: at(c, 306, 465) };
  }
  if (['', 'Alt'].some(s => ['Title', 'Badge', 'Type', 'Text', 'Cost', 'Left', 'Right'].every(k =>
      seen(c, 'due' + k + s, .80)))) {
    return { kind: 'dismiss', phase: 'beaconDeployed', signature: 'store-repayment', at: at(c, 307, 465) };
  }
  if (['', 'Alt'].some(s => ['Title', 'Amount', 'Edge', 'Level', 'Bottom', 'Close'].every(k =>
      seen(c, 'pass_gainOne' + k + s, .82)))) {
    return { kind: 'dismiss', phase: 'waypointChange', signature: 'got-one', at: at(c, 307, 460) };
  }
  const blank = suffix => seen(c, 'dismissL' + suffix, .80) && seen(c, 'dismissR' + suffix, .80);
  for (const s of ['', 'Alt']) {
    if (!seen(c, 'fourCloseL' + s, .81) || !seen(c, 'fourCloseR' + s, .81)) continue;
    const lost = seen(c, 'fourGone' + s, .82) && seen(c, 'fourText' + s, .82) &&
      (seen(c, 'fourAmount' + s, .87) || seen(c, 'threeAmount' + s, .88));
    const got = seen(c, 'fourGot' + s, .82) && seen(c, 'fourReceived' + s, .82) &&
      (seen(c, 'fourTotal' + s, .87) || seen(c, 'threeTotal' + s, .88));
    if (lost !== got) return { kind: 'dismiss', phase: 'waypointChange',
      signature: lost ? 'gone' : 'got', at: at(c, 307, 460) };
  }
  if (blank(0) || blank(1)) {
    const changed = ['gone', 'got'].filter(k => seen(c, k + 'Pass', .82) && seen(c, k + 'Count', .82));
    if (changed.length === 1) return { kind: 'dismiss', phase: 'waypointChange',
      signature: changed[0], at: at(c, 307, 464) };
  }
  if (seen(c, 'raisedPass', .82) && seen(c, 'raiseArrow', .80) && seen(c, 'raiseLabel', .80) && blank(2)) {
    return { kind: 'dismiss', phase: 'waypointUpgrade', signature: 'single', at: at(c, 307, 458) };
  }
  if (seen(c, 'initialMark', .8) && seen(c, 'initialHead', .83) && blank(4)) {
    const curio = ['compass', 'bread', 'pixie'].filter(k => seen(c, k + 'Name', .83) && seen(c, k + 'Art', .82));
    if (curio.length === 1) return { kind: 'dismiss', phase: 'curiosObtained',
      signature: curio[0], at: at(c, 307, 464) };
  }
  if (seen(c, 'givenTitle', .82) && seen(c, 'givenAmount', .82) && blank(6)) {
    return { kind: 'dismiss', phase: 'blessingObtained', at: at(c, 307, 464) };
  }
  // Read both ends of the close instruction, as the cursor often hides its center.
  // Never use the presence of a card, currency amount or generic title on its own.
  if (seen(c, 'maskLeveledUp', .65) && seen(c, 'wishpowerObtained') && seen(c, 'levelAdvanced')) {
    if (seen(c, 'maskPrompt', .75) && seen(c, 'maskClose', .75)) {
      return { kind: 'dismiss', phase: 'maskLevelUp', at: at(c, 440, 428) };
    }
    return { kind: 'review', phase: 'maskLevelUp' };
  }
  if (seen(c, 'pairArrow', .82) && ['pair', 'two'].some(k => seen(c, k + 'Title', .82) &&
      seen(c, k + 'Count', .80) && seen(c, k + 'Left', .78) && seen(c, k + 'Right', .78))) {
    return { kind: 'dismiss', phase: 'waypointUpgrade', at: at(c, 440, 448) };
  }
  if (seen(c, 'upgradeTitle', .82) && seen(c, 'rewardUpgrade', .84) && seen(c, 'threeFour', .81) &&
      seen(c, 'pass3Left', .78) && seen(c, 'pass3Right', .78)) {
    return { kind: 'dismiss', phase: 'waypointUpgrade', at: at(c, 440, 448) };
  }
  if (seen(c, 'passCloseLeft') && seen(c, 'passCloseRight') &&
      seen(c, 'waypointUpgrade') &&
      (seen(c, 'waypointTotal', .75) || (seen(c, 'singleLevel') && seen(c, 'singleArrow')))) {
    return { kind: 'dismiss', phase: 'waypointUpgrade', at: at(c, 440, 448) };
  }
  if (seen(c, 'expansionTitle', .81)) return expandedEquation(c);
  const close = seen(c, 'closeLeft', .74) && seen(c, 'closeRight', .74);
  // Identical Terminal Defender receipts have a displaced heading and
  // no close caption while the next card is arriving. This frame cannot click.
  const fragmentPart = (k, floor) => ['', 'Alt'].some(s => seen(c, 'fragment' + k + s, floor));
  const readFragments = () => {
    if (!fragmentPart('Cosmic', .84) || !fragmentPart('Image', .84)) return;
    const large = fragmentPart('SeventyFive', .94);
    const small = fragmentPart('ThirtyFive', .94);
    if (large !== small) return large ? 75 : 35;
  };
  if (!close && fragmentPart('Moving', .86) &&
      !seen(c, 'items', .70) && !seen(c, 'closeLeft', .65) && !seen(c, 'closeRight', .65)) {
    const amount = readFragments();
    if (amount) return { kind: 'review', phase: 'fragmentArrival', amount };
  }
  if (!close && !['', 'Alt'].some(s => ['Seal', 'Left', 'Right'].every(part =>
    seen(c, 'curioSingle' + part + s, .84)))) return null;
  const hits = [];
  if (seen(c, 'blessingReceipt', .81) && seen(c, 'blessingReceiptMark')) hits.push('blessingObtained');
  if (seen(c, 'beaconDeployed') && seen(c, 'beaconTotal') ||
      ['', 'Alt'].some(s => seen(c, 'sigBanner' + s, .83) && seen(c, 'sigTotal' + s, .85))) hits.push('beaconDeployed');
  if (seen(c, 'invalid', .84)) hits.push('equationInvalid');
  if (seen(c, 'lost') && seen(c, 'lostLabel')) hits.push('blessingsLost');
  if (seen(c, 'received') && seen(c, 'receivedLabel')) hits.push('curiosObtained');
  const pouch = close && ['Repair', 'PouchTitle', 'PouchIcon'].every(k => fragmentPart(k, .82));
  if (pouch || seen(c, 'repairStart', .81) && seen(c, 'repaired', .81) && seen(c, 'glue', .82) ||
      close && ['Repair', 'Terminal', 'Defender'].every(k => fragmentPart(k, .82))) hits.push('curioRepaired');
  if (seen(c, 'items') && seen(c, 'fragment', close ? .79 : .77)) hits.push('fragmentsObtained');
  if (hits.length !== 1) return { kind: 'review', phase: 'unknownNotice' };
  const amount = hits[0] === 'fragmentsObtained' && close && readFragments();
  return { kind: 'dismiss', phase: hits[0], at: at(c, 440, 448), ...(amount ? { amount } : {}), ...(pouch ? { signature: 'repaired-pouch' } : {}) };
}

const slots = ['left', 'middle', 'right'];
// Subtract one point per missing path from a shared starting score. Surplus
// counts do not cover missing blessings of another path.
const equations = [
  { key: 'eternal', center: 224, name: 'Eternal Supplicant', progress: [[1, 6], [1, 4]], paths: ['destruction', 'harmony'] },
  { key: 'galactic', center: 440, name: 'Galactic Grand Lotto', progress: [[5, 6], [3, 4]], paths: ['propagation', 'elation'] },
  { key: 'fury', center: 655, name: 'Captain Fury', progress: [[1, 6], [0, 4]], paths: ['destruction', 'erudition'] },
  { key: 'exorcist', center: 224, name: 'Exorcist', progress: [[4, 6], [2, 4]] },
  { key: 'rider', center: 440, name: 'Street Rider Officer', progress: [[4, 6], [1, 4]] },
  { key: 'apples', center: 655, name: 'Apples! Apples!', progress: [[1, 6], [0, 4]] },
  { key: 'wellerman', center: 224, name: 'The Wellerman', progress: [[2, 4], [6, 2]] },
  { key: 'baker', center: 440, name: 'Disastrous Baker', progress: [[2, 4], [0, 2]] },
  { key: 'wheel', center: 655, name: 'Wheel of Career Transition', progress: [[0, 4], [1, 2]] },
  { key: 'druid', center: 224, name: 'Appliance Druid', progress: [[2, 6], [0, 4]] },
  { key: 'bandits', center: 440, name: 'Starlight Bandits', progress: [[4, 6], [4, 4]] },
  { key: 'scholar', center: 655, name: 'Useful Scholar', progress: [[2, 6], [4, 4]] },
  { key: 'hunter', center: 224, name: 'Vermin Hunter', progress: [[4, 2], [4, 2]] },
  { key: 'gourmet', center: 440, name: 'Pun-ishing Gourmet', progress: [[0, 2], [2, 2]] },
  { key: 'friends', center: 655, name: 'Close Friends', progress: [[0, 2], [1, 2]] },
];
// For uninterrupted navigation, prefer random beacon placements.
// Otherwise a designated Reward boost outranks a random or Store boost.
const miracles = [
  ...[
    ['eliteBuy', 440, 'Buy One, Get One Free on a designated Elite domain'],
    ['relief', 664, 'Disaster Relief on a designated Forge domain'],
    ['convertCombat', 440, 'Replace Occurrence or Aberration with Combat +1'],
    ['escapade', 664, 'Obtain a random Escapade domain'],
  ].map(([key, center, name]) => ({ key, center, name, blocked: true,
    reason: '保留当前路线，跳过指定区域或未核实的逸趣域。' })),
  { key: 'deleteOne', center: 664, name: 'Delete a designated domain', blocked: true,
    reason: '保留当前可用区域，跳过指定删除。' },
  { key: 'combatRaise', center: 216, name: 'Designated Combat +2', score: 2, domain: 'combat' },
  { key: 'eliteRaise', center: 440, name: 'Designated Elite +1', score: 1, domain: 'elite' },
  { key: 'forgeRaise', center: 216, name: 'Designated Forge +2', blocked: true,
    reason: '需要再指定一个锻造域，保留当前路线。' },
  { key: 'forgeFive', center: 440, name: 'Obtain a level 5 Forge domain',
    blocked: true, reason: '锻造域需要另行核实资源消耗，连续演算保留现有路线。' },
  { key: 'blankBlessings', center: 216, name: 'Replace a domain with Blank for two 1- to 2-star Blessings',
    blocked: true, reason: '保留已有区域，跳过空白区域替换。' },
  { key: 'needOne', center: 440, name: 'One Blessing required by an Equation', score: 3, blessing: true },
  { key: 'eliteTrade', center: 664, name: 'Replace Reward with Elite +1',
    blocked: true, reason: '保留奖励域，跳过需要再指定区域的精英替换。' },
  { key: 'blankDomain', center: 216, name: 'Replace a domain with Blank for 150 fragments',
    blocked: true, reason: '保留已有区域，跳过空白区域替换。' },
  { key: 'markedLoss', center: 440, name: 'Designated domain +2 with negative beacon', blocked: true },
  { key: 'possibleLoss', center: 664, name: 'Three beacons, negatives possible', blocked: true },
  { key: 'rerollTwo', center: 216, name: 'Randomize two designated domains', score: 0 },
  { key: 'sideTwo', center: 440, name: 'Beacon on up to two Occurrence, Aberration or Reward domains',
    score: 3.5, targets: 2, beacon: true },
  { key: 'frontTwo', center: 664, name: 'Beacon on up to two Combat or Elite domains',
    score: 3.75, targets: 2, beacon: true, domain: 'combat' },
  { key: 'signalThree', center: 664, name: 'Random beacon on three domains', score: 5.8, targets: 3, beacon: true },
  { key: 'store', center: 216, name: 'Store +2', score: 1 },
  { key: 'random', center: 440, name: 'Two random domains +1', score: 2, targets: 2 },
  { key: 'fiveSignals', center: 664, name: 'Random beacon on five domains', score: 9, targets: 5, beacon: true },
  { key: 'reward', center: 664, name: 'Reward +2', score: 3 },
  { key: 'randomize', center: 216, name: 'Randomize one domain', score: 0 },
  { key: 'beacon', center: 440, name: 'Random beacon on two domains', score: 4, targets: 2, beacon: true },
  { key: 'rareBeacon', center: 440, name: 'Beacon on up to three Occurrence, Aberration or Reward domains',
    score: 6, targets: 3, beacon: true },
  { key: 'boost', center: 664, name: 'Designated domain +1', score: 1 },
  { key: 'designatedBeacon', center: 216, name: 'Beacon on one designated domain', score: 1, beacon: true },
  { key: 'raiseAll', center: 440, name: 'Occurrence, Aberration and Reward domains +1', score: 6, targets: 3 },
  { key: 'fragments100', center: 664, name: 'Obtain 100 Cosmic Fragments', score: 1, fragments: 100 },
  { key: 'aberrationBoost', center: 216, name: 'Aberration +2', score: 1 },
  { key: 'trioUp', center: 216, name: 'Three random domains +2', score: 6, targets: 3, levelGain: 2 },
  { key: 'increaseFive', center: 440, name: 'Five random domains +1', score: 10, targets: 5 },
  { key: 'three', center: 440, name: 'Three random domains +1', score: 3, targets: 3 },
  { key: 'two', center: 664, name: 'Two random domains +2', score: 4, targets: 2 },
  // Prefer an equal total gain without another mandatory destination picker.
  { key: 'placeTwo', center: 216, name: 'Designated domain +2', score: 1.9 },
  { key: 'twoDesignated', center: 664, name: 'Two designated domains +2', score: 3.8, targets: 2 },
  { key: 'highDraw', center: 440, name: 'One random 2- to 3-star Blessing', score: 3.5, blessing: true },
  { key: 'blessOne', center: 664, name: 'One random 1- to 2-star Blessing', score: 2, blessing: true },
  { key: 'wealthBeacon', center: 664, name: 'Random beacon on two side domains', score: 3, targets: 2, beacon: true },
];

function progressMatches(c, key, xOffset) {
  // The two path badges and the denominators are fixed for each equation.
  // Check each numerator separately so those fixed marks cannot conceal a
  // changed or missing digit. Alternate samples cover the observer's widths.
  for (const suffix of ['', 1120, 1200, 960]) {
    const patch = patches[key + 'Counts' + suffix];
    if (!patch) continue;
    const [left, top, w, h] = patch.box;
    const [cols, rows] = patch.grid;
    for (const dy of offsets) {
      for (const shift of offsets) {
        const dx = xOffset + shift;
        if (scoreUniversePatch(c, patch, dx, dy) < .965) continue;
        const matches = [3, 41].every(start => {
          let error = 0;
          for (let j = 2; j < 10; j++) {
            const y = Math.floor(top + dy + (j + .5) * h / rows);
            for (let i = start; i < start + 6; i++) {
              const k = 880 * y + Math.floor(left + dx + (i + .5) * w / cols);
              const value = (c.gray[k] * 2 + c.gray[k - 1] + c.gray[k + 880]) / 4;
              error += Math.abs(value - patch.pixels[j * cols + i]);
            }
          }
          return error < 48 * 7;
        });
        if (matches) return true;
      }
    }
  }
  return false;
}

const progressVariants = [
  { key: 'DoctorHigh', center: 224, name: 'Encounter With a Miracle Doctor', progress: [[3, 2], [1, 2]], paths: ['harmony', 'nihility'] },
  { key: 'Deathly', center: 440, name: 'Deathly Delightful', progress: [[3, 2], [1, 2]], paths: ['elation', 'remembrance'] },
  { key: 'Creator', center: 655, name: 'Bald Creator', progress: [[1, 2], [1, 2]], paths: ['hunt', 'nihility'] },
  { key: 'Granny', center: 224, name: 'Granny Big Nose', progress: [[1, 6], [3, 4]], paths: ['nihility', 'elation'] },
  { key: 'BannedLow', center: 440, name: 'Banned Word Hunter', progress: [[1, 6], [1, 4]], paths: ['erudition', 'destruction'] },
  { key: 'Imaginator', center: 655, name: 'Imaginator', progress: [[0, 6], [1, 4]], paths: ['propagation', 'remembrance'] },
  { key: 'IQTax', center: 224, name: 'IQ Tax Collector', progress: [[0, 4], [0, 2]], paths: ['erudition', 'nihility'], opening: true },
  { key: 'Meteor', center: 440, name: 'Meteor Wholesaler', progress: [[0, 4], [0, 2]], paths: ['hunt', 'propagation'], opening: true },
  { key: 'WellermanOpen', center: 655, name: 'The Wellerman', progress: [[0, 4], [0, 2]], paths: ['elation', 'hunt'], opening: true },
  { key: 'Comet', center: 224, name: 'Comet Handler', progress: [[0, 4], [0, 2]], paths: ['hunt', 'elation'], opening: true },
  { key: 'Giant', center: 440, name: 'Frost Giant', progress: [[0, 4], [0, 2]], paths: ['destruction', 'remembrance'], opening: true },
  { key: 'Fates', center: 655, name: 'Master of Fates', progress: [[0, 4], [0, 2]], paths: ['harmony', 'hunt'], opening: true },
  { key: 'Smith', center: 224, name: 'Drinksmith', progress: [[4, 2], [1, 2]], paths: ['elation', 'propagation'] },
  { key: 'Doctor', center: 440, name: 'Encounter With a Miracle Doctor', progress: [[1, 2], [0, 2]], paths: ['harmony', 'nihility'] },
  { key: 'Mecha', center: 655, name: 'Shadowchasing Mechagod', progress: [[4, 2], [1, 2]], paths: ['erudition', 'hunt'] },
  { key: 'Lotto', center: 224, name: 'Galactic Grand Lotto', progress: [[2, 6], [4, 4]], paths: ['propagation', 'elation'] },
  { key: 'Banned', center: 440, name: 'Banned Word Hunter', progress: [[7, 6], [1, 4]], paths: ['erudition', 'destruction'] },
  { key: 'Summoner', center: 655, name: 'Summoner of God', progress: [[0, 6], [2, 4]], paths: ['harmony', 'hunt'] },
];

// Red digits have little contrast after greyscale conversion. Read the
// brighter of red and green so both unmet and met counts remain distinct.
function exactCount(c, id, offset) {
  const { box: [x, y, w, h], pixels } = patches[id];
  let err = 0, sq = 0;
  for (let j = 0, n = 0; j < h; j++) for (let i = 0; i < w; i++, n++) {
    const t = 3 * (880 * (y + j) + x + offset + i);
    const diff = Math.max(c.rgb[t], c.rgb[t + 1]) - pixels[n];
    err += Math.abs(diff);
    sq += diff * diff;
  }
  return err < 9 * w * h && sq < 13 ** 2 * w * h;
}

function card(c, kind, center, id, remaining, index) {
  const isEq = kind === 'equation';
  const picked = !isEq && outlined(c, center);
  const matches = (isEq ? equations : miracles).filter(entry => {
    const dx = center - entry.center;
    if (['eliteBuy', 'relief', 'convertCombat', 'escapade', 'two', 'three'].includes(entry.key)) {
      const rise = ['two', 'three'].includes(entry.key);
      const origin = rise ? 216 : entry.center;
      const key = rise ? entry.key === 'two' ? 'fitTwo' : 'fitThree' : entry.key;
      const delta = entry.key === 'two' ? 'fitDelta' : 'fitOne';
      const hit = ['', 'Alt', 'Small'].some(s =>
        [key + 'Tier', key + 'Body', key + 'Value', ...(rise ? [delta] : [])].every(part =>
          seen(c, part + s, part === key + 'Value' || part === delta ? .86 : .82, center - origin) ||
          picked && enlarged(c, part + s, origin, center)));
      if (hit || !rise) return hit;
    }
    const draw = !isEq && { blessOne: 'lowDraw', highDraw: 'highDraw', needOne: 'needDraw' }[entry.key];
    if (draw) {
      const origin = patches[draw + 'Tier'].box[0] + 63;
      const parts = ['Tier', 'Body', 'Value'];
      if (draw !== 'needDraw') parts.push('End');
      if (['', 'Alt'].some(s => parts.every(part => {
        const k = draw + part + s;
        return seen(c, k, ['Value', 'End'].includes(part) ? .86 : .82, center - origin) ||
          picked && enlarged(c, k, origin, center);
      }))) return true;
      if (draw === 'highDraw') return false;
    }
    const alt = !isEq && { needOne: 'needFit', blessOne: 'blessFit',
      blankBlessings: 'blankFit', boost: 'boostFit' }[entry.key];
    if (alt) {
      const origin = patches[alt + 'Tier'].box[0] + 63;
      if (['', 'Alt'].some(s => ['Tier', 'Body', 'Value'].every(part => {
        const k = alt + part + s;
        return seen(c, k, part === 'Value' ? .85 : .83, center - origin) ||
          picked && enlarged(c, k, origin, center);
      }))) return true;
    }
    if (['combatRaise', 'eliteRaise', 'forgeRaise'].includes(entry.key)) {
      return ['', 'Alt'].some(s => ['Domain', 'Count', 'Value', 'Tier', 'Body'].every(part => {
        const k = entry.key + part + s;
        return seen(c, k, part === 'Domain' ? .86 : .82, dx) ||
          picked && enlarged(c, k, entry.center, center);
      }));
    }
    if (['deleteOne', 'rerollTwo', 'sideTwo', 'frontTwo', 'signalThree', 'markedLoss', 'possibleLoss', 'blankDomain',
      'blankBlessings', 'needOne', 'forgeFive', 'twoDesignated', 'eliteTrade', 'trioUp'].includes(entry.key)) {
      if (entry.key === 'trioUp' && picked && ['', 'Alt'].some(s =>
          ['trioRaised', 'trioTier', 'trioCount', 'trioDelta'].every(k => seen(c, k + s, .84, dx)))) return true;
      if (entry.key === 'trioUp' && !['', 'Alt'].some(s =>
          seen(c, 'trioCntValue' + s, .85, dx) ||
          picked && enlarged(c, 'trioCntValue' + s, entry.center, center))) return false;
      if (entry.key === 'blankDomain' && ['', 'Alt'].some(s =>
        ['Tier', 'Body', 'Value'].every(k => seen(c, 'blankTrade' + k + s, k === 'Value' ? .85 : .82, dx)))) return true;
      if (entry.key === 'twoDesignated' && !['', 'Alt'].some(s =>
          seen(c, 'twoIncrementValue' + s, .84, dx) ||
          picked && enlarged(c, 'twoIncrementValue' + s, entry.center, center))) return false;
      if (entry.key === 'markedLoss' && ['Tier', 'Body', 'Value'].every(part =>
          ['', 'Alt'].some(s => seen(c, entry.key + part + s, part === 'Body' ? .80 : .83, dx)))) return true;
      if (picked && entry.key === 'needOne' && ['', 'Alt'].some(s =>
        ['Tier', 'Body', 'Value'].every(part => seen(c, 'needSelected' + part + s, .82, dx)))) return true;
      return ['', 'Alt'].some(s => ['Tier', 'Body', 'Value'].every(part => {
        const k = entry.key + part + s;
        return seen(c, k, part === 'Value' ? .85 : .82, dx) ||
          picked && enlarged(c, k, entry.center, center);
      }));
    }
    if (entry.key === 'randomize' && ['', 'Alt'].some(s =>
      ['oneRoll', 'oneRollDigit', 'oneRollTier'].every(key => seen(c, key + s, .83, dx)))) return true;
    if (!isEq && (entry.key === 'random' || entry.key === 'fiveSignals')) {
      const key = entry.key === 'random' ? 'plainTwo' : entry.key;
      const parts = key === 'plainTwo' ? ['Mark', 'Text', 'Count', 'Delta'] : ['Mark', 'Text', 'Count'];
      // Separate the near-identical +1 and +2 text with two independent
      // numeral crops. JPEG rescaling affects the longer body line more.
      if (picked && key === 'plainTwo' &&
          [['Mark', .79], ['Count', .84], ['Delta', .84], ['Text', .72]].every(([part, min]) =>
            ['', 'Alt'].some(s => enlarged(c, key + part + s, entry.center, center, min)))) return true;
      if (picked && key === 'fiveSignals' && ['', 'Alt'].some(s =>
        parts.every(k => seen(c, 'sig' + k + s, .82, dx)))) return true;
      const hit = ['', 'Alt'].some(s => parts.every(k => seen(c, key + k + s, .82, dx) ||
        picked && enlarged(c, key + k + s, entry.center, center)));
      if (hit || key === 'fiveSignals') return hit;
    }
    if (!isEq && ['fragments100', 'blessOne', 'placeTwo'].includes(entry.key)) {
      if (entry.key === 'blessOne' && picked && ['', 'Alt'].some(s =>
        ['Badge', 'Detail', 'Value'].every(part => seen(c, 'onePicked' + part + s, .83, dx)))) return true;
      const money = entry.key === 'fragments100';
      if (money && center === 216 && !picked && ['', 'Alt'].some(s =>
          ['Label', 'Text', 'Hundred'].every(k => seen(c, 'hundredLeft' + k + s, .84)))) return true;
      const key = money ? 'hundred' : entry.key;
      const offset = money ? center - 440 : dx;
      const hit = ['', 'Alt'].some(s => ['Badge', 'Detail', 'Value'].every(part =>
        seen(c, key + part + s, .81, offset) ||
        (picked && enlarged(c, key + part + s, center - offset, center))));
      if (hit || !money) return hit;
    }
    if (!isEq && ['two', 'three'].includes(entry.key)) {
      // Almost all the copy is identical. Check both variable digits in
      // the same card, separately from the wording and the rarity.
      if (entry.key === 'two' && picked && selectedSizes.some(s =>
        ['chosenRare', 'chosenRaise', 'chosenCount', 'chosenDelta'].every(k => seen(c, k + s, .82, dx)))) {
        return true;
      }
      return ['', 'Alt'].some(s => seen(c, 'pairRare' + s, .80, center - 440) &&
        seen(c, 'pairRaise' + s, .79, center - 440) &&
        seen(c, entry.key + 'Count' + s, .84, dx) && seen(c, entry.key + 'Delta' + s, .83, dx));
    }
    if (entry.key === 'increaseFive') {
      return seen(c, entry.key, .82, dx) && seen(c, 'goldBadge', .81, dx) ||
        seen(c, 'increasedFive', .82, dx) && seen(c, 'bigGold', .81, dx);
    }
    if (['aberrationBoost', 'wealthBeacon'].includes(entry.key)) {
      return seen(c, entry.key, .82, dx) && seen(c, 'blueBadge', .80, center - 216);
    }
    if (entry.key === 'raiseAll') return seen(c, 'raiseAll', .79, dx) && seen(c, 'extraordinary', .79, dx) ||
      ['', 'Alt'].some(s => ['Tier', 'Body', 'Value'].every(part => {
        const k = 'raiseAllRight' + part + s;
        return seen(c, k, .82, center - 664) || picked && enlarged(c, k, 664, center);
      }));
    if (entry.key === 'designatedBeacon') {
      if (picked && ['', 'Alt'].some(s => ['Tier', 'Body', 'Value'].every(part =>
        seen(c, 'designatedLeft' + part + s, .84, dx)))) return true;
      if (picked && ['', 'Alt'].some(s => ['Tier', 'Body', 'Value'].every(part =>
        seen(c, 'oneChosen' + part + s, .83, center - 440)))) return true;
      if (['', 'Alt'].some(s => ['Tier', 'Body', 'Value'].every(part => {
        const k = 'oneSignal' + part + s;
        return seen(c, k, part === 'Value' ? .86 : .82, center - 440) || picked && enlarged(c, k, 440, center);
      }))) return true;
      return seen(c, entry.key, .79, dx) && seen(c, 'common', .76, center - 440);
    }
    if (entry.key === 'fragments100') {
      if (seen(c, entry.key, .79, dx)) {
        return seen(c, 'amount100', .78, dx) && seen(c, 'common', .76, center - 440);
      }
      return seen(c, 'fragmentsSelected', .81, dx) && seen(c, 'fragmentsBadge', .79, dx) &&
        seen(c, 'fragmentsDiamond', .81, dx) &&
        (seen(c, 'amountSelected', .84, dx) || seen(c, 'amountSelected960', .84, dx));
    }
    if (entry.key === 'rareBeacon') {
      return (seen(c, entry.key, .81, dx) && seen(c, 'rareBeaconLabel', .78, dx)) ||
        (seen(c, 'rareEnlarged', .81, dx) && seen(c, 'rareEnlargedLabel', .78, dx) && seen(c, 'diamond', .77, dx));
    }
    if (entry.key === 'random' && seen(c, 'randomAlt', .82, center - 664) && seen(c, 'common', .76, center - 440)) return true;
    if (entry.key === 'beacon' && seen(c, 'beaconSelected', .79, dx) && seen(c, 'ordinarySelected', .76, dx) &&
        seen(c, 'diamond', .77, dx)) return true;
    // Text in the smaller Ordinary cards loses contrast after resampling.
    // Still require its own category badge at the same horizontal offset.
    const ordinary = entry.key === 'boost' || entry.key === 'beacon';
    if (!seen(c, entry.key, isEq ? .79 : ordinary ? .81 : .83, dx) &&
        !(isEq && entry.paths && seen(c, entry.key + 'Alt', .79, dx))) return false;
    if (isEq) return seen(c, entry.key + 'Paths', .76, dx) && progressMatches(c, entry.key, dx) &&
      (!entry.paths || seen(c, entry.key + 'Effect', .81, dx));
    return entry.key === 'reward' ? seen(c, 'rare', .80, dx) :
      seen(c, 'ordinary', .80, center - 216) || seen(c, 'common', .76, center - 440);
  });
  if (isEq && matches.length === 0) {
    for (const entry of progressVariants) {
      if (entry.opening && index !== 1) continue;
      const dx = center - entry.center;
      if (['', 'Alt', 'Small'].some(s =>
          ['Name', 'Strip', 'Effect', 'Bar', 'First', 'Second'].every(k =>
            seen(c, entry.key + k + s, k === 'Bar' ? .96 : .82, dx)) &&
          ['A', 'B'].every(k => exactCount(c, entry.key + k + s, dx)))) matches.push(entry);
    }
  }
  if (matches.length !== 1) return { id };
  const entry = matches[0];
  if (!isEq) {
    if (entry.blocked) return { id, name: entry.name, score: -1000, blocked: true,
      reasons: [entry.reason ?? '可能附加负面信标，跳过自动选择。'] };
    if (remaining === null) return { id, name: entry.name };
    if (entry.blessing) return { id, name: entry.name, score: entry.score, blessing: true };
    if (entry.fragments) return { id, name: entry.name, score: entry.score, fragments: entry.fragments };
    const maxTargets = entry.targets ?? 1;
    const targets = Math.min(remaining, maxTargets);
    const score = entry.score * targets / maxTargets;
    return { id, name: entry.name, score, targets, beacon: !!entry.beacon,
      ...(entry.levelGain ? { levelGain: entry.levelGain } : {}),
      ...(entry.domain ? { domain: entry.domain } : {}) };
  }
  const progress = entry.progress.map(([count, required]) => ({ count, required }));
  const missing = progress.reduce((n, { count, required }) => n + Math.max(0, required - count), 0);
  return { id, name: entry.name, progress, missing, score: 10 - missing,
    ...(entry.paths ? { paths: entry.paths } : {}) };
}

function outlined(c, center, grand = false) {
  // A hovered tile or a bright card face alone is insufficient. Require long
  // light rails on both sides and a separate enabled Confirm button below.
  for (const side of [-1, 1]) {
    let lit = 0;
    for (let y = 142; y < 365; y += 3) {
      for (let dx = grand ? 92 : 87; dx <= 102; dx++) {
        const i = 880 * y + center + side * dx;
        if (c.gray[i] >= 228 && (!grand || c.gray[i - 1] > 235 && c.gray[i + 1] > 235)) { lit++; break; }
      }
    }
    if (lit < 50) return false;
  }
  return true;
}

function activeConfirm(c, center, key) {
  const alternate = key === 'eqConfirm'
    ? seen(c, 'pairLit', .82) || seen(c, 'pairLitAlt', .82)
    : seen(c, 'confirmLit', .78) || selectedSizes.some(s => seen(c, 'rareLit' + s, .82)) ||
      ['', 'Alt'].some(s => seen(c, 'sigLit' + s, .84));
  if (!seen(c, key + 'Active', .76) && !alternate) return false;
  for (const side of [-1, 1]) {
    let count = 0;
    for (let y = 440; y <= 451; y++) {
      for (let dx = 32; dx < 56; dx++) {
        if (c.gray[880 * y + center + side * dx] > 185) count++;
      }
    }
    if (count < 245) return false;
  }
  return true;
}

function expandedEffect(c, x) {
  const options = [
    { key: 'mortician', center: 224, name: 'Celestial Mortician', paths: ['hunt', 'remembrance'] },
    { key: 'jock', center: 440, name: 'Super Jock', paths: ['erudition', 'hunt'] },
    { key: 'frost', center: 655, name: 'Frost Giant', paths: ['destruction', 'remembrance'] },
  ];
  const matches = options.filter(({ key, center }) => ['', 'Alt'].some(s =>
    ['Name', 'Strip', 'Power'].every(part => seen(c, key + part + s, .81, x - center))));
  return matches.length === 1 ? matches[0] : null;
}

function grandChoice(c, index) {
  const matches = (part, min = .83) => ['', 'Alt'].some(s => seen(c, 'grand' + part + s, min));
  if (!Number.isInteger(index) || index < 1 || index > 12 || !matches('Header') ||
      !(matches('Source', .78) || matches('ChariotSource', .82))) return null;
  const chariot = matches('ChariotMark', .84);
  if (index === 12 && !chariot) return null;
  const choices = [
    ['Final', 216, 'Slipshod Mask: Finale', 45],
    ['Ipc', 440, 'Age of IPC', 15],
    ['All', 664, 'Alive Stranding', 60],
    ['Release', 216, 'Slipshod Mask: Release', 55],
    ['Tempered', 440, 'Slipshod Mask: Tempered', 40],
    ['Local', 664, 'Local War', 21],
    ['Escapade', 440, 'Intellitron: Rise High', -1],
    ['Warp', 664, 'Warp Jump Simulator', -2],
    ['Shattered', 440, 'Slipshod Mask: Shattered', 25],
    ['Spaceship', 664, 'Need for Spaceship', 20],
    ['Order', 440, 'Orderland', 18],
    ['Pocket', 664, 'Pocket Imagenae', 14],
    ['Activate', 216, 'Slipshod Mask: Activate', 12],
    ['Prelude', 440, 'Slipshod Mask: Prelude', 23],
    ['Cause', 664, 'Unjust Cause', 33],
    ['ThreeLevels', 216, 'Chariot Mask: Shattered', 38],
    ['Ultimate', 216, 'Chariot Mask: Ultimate', 40],
    ['Left2', 664, 'Left 2 Die', 33],
    ['Bloom', 216, 'Chariot Mask: Bloom', 26],
    ['Fight', 664, 'Just Fight', 5],
    ['Chariot', 440, 'Chariot Mask: Finale', 48],
    ['Bright', 664, 'Bright Souls', -2],
    ['BossCharge', 216, 'Chariot Mask: Release', index === 12 ? 65 : 41],
    ['Blocks', 664, 'Jarilo Blocks', -1],
  ];
  const lit = [];
  const candidates = slots.map((id, i) => {
    const x = choices[i][1];
    const picked = outlined(c, x, true);
    if (picked) lit.push(id);
    const found = choices.filter(([key, origin]) => ['', 'Alt'].some(s =>
      ['Title', 'Text', 'Value'].every(part => {
        const label = 'grand' + key + part + s;
        return seen(c, label, .82, x - origin) ||
          key === 'Release' && (seen(c, 'grandReleaseFit' + part + s, .82, x - origin) ||
            picked && enlarged(c, 'grandReleaseFit' + part + s, origin, x)) ||
          key === 'Ultimate' && seen(c, 'grandEarly' + part + s, .82, x - 440) ||
          key === 'ThreeLevels' && seen(c, 'grandThird' + part + s, .82, x - 440) || picked && (
          key === 'BossCharge' && seen(c, 'grandBossSelected' + part + s, .82, x - origin) ||
          key === 'ThreeLevels' && seen(c, 'grandThirdSelected' + part + s, .82, x - 440) ||
          key === 'All' && seen(c, 'grandSelected' + part + s, .82, x - origin) ||
          key === 'Final' && seen(c, 'grandFinalSelected' + part + s, .82, x - origin) ||
          key === 'Release' && (seen(c, 'grandPositive' + part + s, .82, x - origin) ||
            seen(c, 'grandReleaseFitPicked' + part + s, .82, x - origin)) ||
          key === 'Cause' && seen(c, 'grandCauseSelected' + part + s, .82, x - origin) ||
          key === 'Chariot' && seen(c, 'grandChariotSelected' + part + s, .82, x - origin) ||
          enlarged(c, label, origin, x));
      })));
    if (found.length !== 1) return { id };
    const [, , name, score] = found[0];
    return { id, name, score, ...(score < 0 ? { blocked: true } : {}) };
  });
  const selected = lit.length === 1 ? lit[0] : null;
  const signature = JSON.stringify(['grand', index, candidates.map(c => c.name)]);
  const base = { kind: 'miracle', candidates, selected, signature, action: 'review', at: null, pick: null };
  if (!candidates.every(c => c.name) || new Set(candidates.map(c => c.name)).size !== 3) {
    return { ...base, reason: '大奇迹候选尚未完整识别。' };
  }
  const [best, next] = [...candidates].sort((a, b) => b.score - a.score);
  if (best.blocked || best.score === next.score) return { ...base, reason: '大奇迹缺少唯一的可用最优项。' };
  const pick = best.id;
  const reason = best.name === 'Alive Stranding' ? '立即提升牌组内所有区域的等级，无需另选目标。' :
    chariot && best.name === 'Chariot Mask: Release' ? '在首领域免费额外触发一次战车假面效果。' :
    chariot && best.name === 'Chariot Mask: Ultimate' ? '触发战车假面所需的区域数减少一。' :
    best.name === 'Left 2 Die' ? '每次进入区域时将该区域的负面信标转为正面信标。' :
    chariot && best.name === 'Chariot Mask: Finale' ? '将战车假面的区域等级加成扩展到所有区域类型。' :
    chariot && best.name === 'Chariot Mask: Shattered' ? '战车假面触发时的区域等级加成提高到三级。' :
    best.name === 'Unjust Cause' ? '抽到带信标的区域时，每个信标提供 10 点愿力。' :
    best.name === 'Slipshod Mask: Tempered' ? '面具触发时必定额外提升区域等级。' :
    best.name === 'Local War' ? '每次洗牌后随机提升五个区域的等级。' :
    best.name === 'Slipshod Mask: Finale' ? '增加进入区域时获得的愿力并获得五次重抽机会。' :
    best.name === 'Slipshod Mask: Release' ? '将牌组中已有的负面信标转为正面，并防止新增负面信标。' : null;
  if (!reason) return { ...base, reason: '需要核实其他大奇迹的收益。' };
  if (!lit.length && (matches('Idle') || matches('ChariotIdle'))) {
    return { ...base, action: 'select', pick, at: at(c, choices[slots.indexOf(pick)][1], 190), reason };
  }
  if (selected === pick && (matches('Lit') || matches('ChariotLit')) && [477, 579].every(x => {
    const k = 3 * (448 * 880 + x);
    return c.rgb[k] > 175 && c.rgb[k + 1] > 180 && c.rgb[k + 2] < 150;
  })) {
    return { ...base, action: 'confirm', pick, at: at(c, 528, 448), reason };
  }
  return { ...base, reason: '需重新核实大奇迹选中状态。' };
}

function freeReshuffle(c, centers, review) {
  const options = ['Three', 'Two'].filter(key => ['', 'Alt', 'Small'].some(s =>
    seen(c, 'shuffle' + key + s, .89) && seen(c, 'remain' + key + s, .93) &&
    seen(c, 'quota' + key + s, .88) && seen(c, 'inactive' + key + s, .84)));
  if (options.length !== 1) return review;
  const count = options[0] === 'Three' ? 3 : 2;
  const noticePrints = centers.map(x => cardPrint(c, x));
  if (!sameDuCards(noticePrints, noticePrints)) return review;
  return { ...review, freeRerolls: count, noticePrints, action: 'reshuffle', at: at(c, 340, 446) };
}

function extraChoice(c, kind, index, preferredPaths, preferredDomain, allowReshuffle) {
  const isEq = kind === 'equation';
  const centers = isEq ? [224, 440, 655] : [216, 440, 664];
  // The boss and respite rooms are fixed. Multiple beacons may land on
  // a single fork, but the player can visit only one domain per room.
  const remaining = Number.isInteger(index) && index >= 1 && index <= 13
    ? [1, 2, 3, 5, 6, 7, 10, 11].filter(i => i > index).length : null;
  let candidates = centers.map((x, i) => card(c, kind, x, slots[i], remaining, index));
  if (!isEq && preferredDomain) for (const item of candidates) {
    if (item.domain === preferredDomain && item.targets) item.score += .25 * item.targets;
  }
  // With at most two forks left a three-domain +2 and two random
  // beacons can tie. Prefer the known level gain over a random effect.
  if (!isEq && remaining > 0) for (const raise of candidates) {
    if (raise.levelGain === 2 && candidates.some(r => r.beacon && r.score === raise.score)) raise.score += .05;
  }
  let fallback;
  if (isEq && candidates.some(r => !r.name)) {
    fallback = compareEquationReadiness(c, index, centers, slots, x => {
      if (!preferredPaths?.includes('elation') || !preferredPaths.includes('hunt')) return 0;
      // Affinity applies to this combination of paths, not to a specific title.
      return ['bandits', 'hunter'].some(key => {
        const ref = equations.find(row => row.key === key);
          return seen(c, key + 'Paths', .90, x - ref.center);
      }) ? 1 : 0;
    });
    if (fallback) candidates = rankExpandedEquations(fallback.candidates, preferredPaths,
      id => expandedEffect(c, centers[slots.indexOf(id)]));
  }
  if (isEq && !fallback && candidates.every(r => r.name)) {
    candidates = rankExpandedEquations(candidates, preferredPaths, id => candidates.find(r => r.id === id));
  }
  const signature = JSON.stringify([kind, remaining === null ? null : index,
    ...candidates.map(r => [r.name, r.score, r.progress ?? r.requirementsMet])]);
  const selectedSlots = centers.flatMap((x, i) => outlined(c, x) ? [slots[i]] : []);
  const selected = selectedSlots.length === 1 ? selectedSlots[0] : null;
  const review = { kind, candidates, signature, selected, pick: null, action: 'review', at: null };
  if (fallback) review.cardPrints = fallback.cardPrints;
  if (!isEq && remaining === null) {
    return { ...review, reason: '当前区域编号未核实，无法评估后续可用区域。' };
  }
  const undecided = reason => {
    const result = { ...review, reason };
    return !isEq && allowReshuffle === true && !selectedSlots.length
      ? freeReshuffle(c, centers, result) : result;
  };
  if (!candidates.every(r => r.name) || new Set(candidates.map(r => r.name)).size !== 3) {
    return undecided('候选、方程进度或奇迹效果未全部核实。');
  }
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  if (sorted[0].blocked) return undecided('没有能直接使用的候选。');
  const pick = sorted[0].id;
  if (sorted[0].score === sorted[1].score) return undecided('候选同分。');
  const reason = fallback ? '按已满足的命途条件数及本局偏好选择免费方程。' :
    isEq && index === 1 ? '初始进度相同，按本局两项命途的偏好排序。' :
    isEq ? '优先选择当前祝福离展开条件最近的方程。' :
    sorted[0].blessing ? '优先获取可直接带入后续战斗的免费祝福。' :
    sorted[0].fragments ? '直接获得 100 宇宙碎片。' :
    sorted[0].levelGain ? '优先提升区域等级，同分时优先于效果随机的信标。' :
    sorted[0].beacon ?
      `优先随机信标，后续预计最多可经过 ${sorted[0].targets} 个受益区域。` : '按本轮区域偏好排序。';
  const key = isEq ? 'eqConfirm' : 'miracleConfirm';
  if (!selectedSlots.length && (seen(c, key, .8) || seen(c, isEq ? 'eqIdle' : 'newConfirm', .8) ||
      !isEq && (seen(c, 'rareIdle', .82) || seen(c, 'rareIdleAlt', .82) ||
        seen(c, 'signalIdle', .84) || seen(c, 'signalIdleAlt', .84)) ||
      isEq && (seen(c, 'eqHover', .84) || seen(c, 'pairIdle', .82) || seen(c, 'pairIdleAlt', .82) ||
        ['', 'Alt'].some(s => seen(c, 'pairCursor' + s, .86)) &&
        [732, 747, 815, 830].every(x => c.gray[446 * 880 + x] < 85)))) {
    return { ...review, pick, reason, action: 'select', at: at(c, centers[slots.indexOf(pick)], 190) };
  }
  const confirmX = isEq ? 783 : 528;
  if (selected === pick && activeConfirm(c, confirmX, key)) {
    return { ...review, pick, reason, action: 'confirm', at: at(c, confirmX, 446) };
  }
  return { ...review, reason: '选中状态和确认按钮需复核。' };
}

// Pure visual evidence inside an independently verified Divergent Universe run.
// A battle indicator means wait. It cannot prove victory. Every suggested input
// still needs a second fresh, agreeing frame and a matching session and intent.
export function inspectDuBattle(rgba, sharedCanvas, { battle, choice, index, preferredPaths, preferredDomain, freeMiracleRerolls } = {}) {
  const { width, height, data } = rgba ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 572 || height < 322 ||
      !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 || data.length !== width * height * 4) return null;
  const signal = battle === undefined ? inspectBattleFrame(rgba) : battle;
  if (signal?.kind === 'battle' && signal.autoBattle === true) {
    return { kind: 'battle', phase: 'auto', autoBattle: true };
  }
  if (signal) return { kind: 'review', phase: 'otherBattle' };
  const c = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!c || c.width !== width || c.height !== height || c.gray?.length !== 880 * 495) return null;
  const target = passTarget(c);
  if (target) return target;
  // The forced-combat run shows a gray auto icon. These signals can extend
  // a bounded observation only. Never toggle the icon or infer a victory.
  if (seen(c, 'start') && seen(c, 'startMark')) return { kind: 'battle', phase: 'cutIn', autoBattle: null };
  if (seen(c, 'maskHud', .79) || seen(c, 'maskDark', .79)) {
    const wave = seen(c, 'wave', .76) || seen(c, 'waveDark', .76);
    const grayAuto = seen(c, 'dimAuto', .74) || seen(c, 'dimAutoDark', .74);
    const other = seen(c, 'pause', .76) || seen(c, 'turn', .77);
    if ((wave && other) || (grayAuto && (other || wave))) {
      return { kind: 'battle', phase: grayAuto ? 'locked' : 'cutIn', autoBattle: null };
    }
  }
  if (seen(c, 'blessing')) {
    const normal = seen(c, 'normal') && seen(c, 'normalWin');
    const boss = seen(c, 'boss') && seen(c, 'bossWin');
    return { kind: 'choice', phase: 'blessing', victory: normal === boss ? null : boss ? 'boss' : 'normal',
      choice: choice?.kind === 'blessing' || choice?.choiceKind === 'blessing' ? choice : null };
  }
  if (seen(c, 'select') && seen(c, 'equation')) {
    return { kind: 'choice', phase: 'equation', choice: extraChoice(c, 'equation', index, preferredPaths) };
  }
  const grand = grandChoice(c, index);
  if (grand) return { kind: 'choice', phase: 'miracle', choice: grand };
  if ((seen(c, 'wishpowerMaxed') || seen(c, 'maxWish')) && (seen(c, 'selectMiracle') || seen(c, 'miracleTitle'))) {
    return { kind: 'choice', phase: 'miracle', choice: extraChoice(c, 'miracle', index, preferredPaths, preferredDomain, freeMiracleRerolls) };
  }
  return notice(c);
}
