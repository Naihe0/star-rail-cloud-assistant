import { Buffer } from 'node:buffer';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { choiceTemplates } from './du-choice-templates.mjs';
import { curioSamples } from './du-choice-curios.mjs';
import { ticketSamples } from './du-choice-ticket.mjs';
import { extraBlessings } from './du-choice-blessings.mjs';
import { bonusSamples } from './du-choice-bonus.mjs';
import { streetCards } from './du-choice-street.mjs';
import { inspectWaypointFrame, readPassLevel, hasAdverseBeacon } from './waypoint-vision.mjs';
import { waypointTemplates } from './waypoint-templates.mjs';
import { levelSamples } from './du-choice-levels.mjs';
import { routeHover } from './du-route-hover.mjs';
import { passBonus } from './du-pass-bonus.mjs';
import { rewardLabels } from './du-reward-labels.mjs';
import { windowSamples } from './du-window-samples.mjs';
import { gymAwards } from './du-gym-awards.mjs';
import { scaledRewards } from './du-scaled-rewards.mjs';
import { weeklySamples } from './du-weekly.mjs';
import { arcCards } from './du-arc-cards.mjs';
import { roleLabels } from './du-roles.mjs';
import { weightSamples } from './du-boss-curios.mjs';
import { inspectStrategyFrame } from './strategy-vision.mjs';
import { adviseGameChoice } from './game-choices.mjs';

const samples = Object.fromEntries(Object.entries({ routeHover, ...passBonus, ...rewardLabels, ...windowSamples,
  ...waypointTemplates, ...levelSamples, ...choiceTemplates, ...gymAwards, ...scaledRewards, ...weeklySamples, ...weightSamples,
  ...extraBlessings, ...bonusSamples, ...curioSamples, ...ticketSamples, ...streetCards, ...arcCards, ...roleLabels }).map(([key, p]) =>
  [key, { ...p, pixels: Buffer.from(p.pixels, 'base64') }]));
// The boss layout replaces the blue title strip by a charcoal one.
samples.bossDestination = { ...samples.destination, pixels: samples.destination.pixels.map(v =>
  Math.round(Math.max(0, Math.min(255, 1.4 * v - 91)))) };
// Confirm changes from light letters on a dim panel to dark letters on a
// bright button. Use the same glyph footprint and check the fill separately.
for (const [key, sample] of Object.entries(samples)) {
  if (!key.endsWith('Disabled')) continue;
  const dark = key === 'routeDisabled' ? 86 : 36;
  const gain = key === 'routeDisabled' ? 2.05 : 1.35;
  samples[key + 'Inverted'] = { ...sample, pixels: sample.pixels.map(v =>
    Math.round(Math.min(255, Math.max(0, 243 - (v - dark) * gain)))) };
}

const routeX = { left: 321, middle: 441, right: 562 };
const blessingX = { left: 221, middle: 440, right: 659 };
const roles = ['damage', 'buff', 'debuff', 'defense'];

function blessingRole(c, id) {
  const kinds = roles.filter(role => ['', 'Alt'].some(s =>
    match(c, 'role' + role + s, .79, [blessingX[id] + 19, 192, 26, 28])));
  return kinds.length === 1 ? kinds[0] : undefined;
}
// Ordering for a short, unattended trial. These weights express preferences,
// not expected rewards. The current run's explicit objective takes precedence.
const routeScores = { wealth: 70, combat: 65, reward: 50, blank: 45, occurrence: 38,
  aberration: 34, store: 28, forge: 26, elite: 25, adventure: 20, boss: 10, respite: 10,
  'escapade: curio synthesis': -1000 };
const arcBlessings = [
  ['existence', "De L'existence à L'existant", 'nihility', 3, 20],
  ['rondo', 'Third Movement: Rondo Form', 'harmony', 3, 26],
  ['voix', "Une Voix Venue D'ailleurs", 'nihility', 3, 12],
  ['accumbens', 'Accumbens Nucleus DBS-45', 'erudition', 3, 23],
  ['hippocampus', 'Hippocampus TR-303', 'erudition', 3, 28],
  ['ejecting', 'Ejecting Spores', 'propagation', 3, 24],
  ['swordsEdge', "Stars Converge at Sword's Edge", 'hunt', 2, 20],
  ['trustedBow', "The Archer's Trusted Bow", 'hunt', 2, 15],
  ['magnitude', 'Absolute Magnitude', 'destruction', 1, 7],
  ['purpose', 'Purpose Shines Clear', 'hunt', 1, 13],
  ['packages', 'Packages Aligned by Partitions', 'erudition', 1, 16],
  ['binary', 'Contact Binary Stars', 'destruction', 1, 8],
  ['budding', 'Budding Propagation', 'propagation', 1, 12],
  ['cocoon', 'Free Cocoon', 'propagation', 2, 16],
  ['dawn', 'Enlightenment: Dawn Distilled', 'remembrance', 2, 16],
  ['town', 'Cat Town', 'elation', 1, 17],
  ['sunset', 'Enlightenment: Sunset Melted', 'remembrance', 2, 14],
  ['love', 'Love Line', 'elation', 1, 10],
  ['mushroom', 'Mushroom Base', 'propagation', 1, 15],
  ['tonality', 'Free Tonality', 'harmony', 1, 10],
  ['parking', 'Psychedelic Parking Lot', 'elation', 1, 13],
  ['violence', 'Mr. Violence', 'elation', 1, 18],
  ['track', 'Sequentially Written Track', 'erudition', 1, 12],
  ['murmur', 'La Communauté Inavouable', 'nihility', 3, 20],
  ['faun', "Second Movement: The Faun's Breakfast", 'harmony', 3, 25],
  ['knight', 'First Movement: The Frog and the Knight', 'harmony', 3, 28],
];
const blessingScores = new Map([
  ...arcBlessings.map(([, name, , , score]) => [name, score]),
  ['Arrows Leap Like Meteors', 26], ["Long Day's Journey into Day", 22], ['Serene Storm', 9],
  ['Sporocarp', 15], ['Acuity: Stories of Tides', 13], ['Sygdommen til Døden', 10],
  ['Weapons Drawn, Paths Restless', 28], ['A Myriad Chariots, A Trial of Courage', 25],
  ['Licorice Pizza: Mint Shaved Ice', 23],
  ['Sands of Sunrise: Solo Dance', 29], ['Dark Matter ELO-536', 24],
  ['White Feathers Fly, A Sky of Stars Vanish', 27],
  ['Cry of the Cosmic Cat', 16], ['Stagnant Weave', 8], ['Strength to Overcome Hundreds', 12],
  ['Reaper Comes Riding', 9], ['Omega City', 16],
  ['Double-Segment Structure', 8],
  ['Acuity: Shape of Claws', 13], ['Acuity: Stories of Monsoons', 10],
  ['Mass Transfer Substar', 7], ['Random Freepath Shockwave', 19], ['Broodwater Droplets', 23],
  ['Unaging Memory', 15],
]);
const extraPaths = new Map([
  ['Sands of Sunrise: Solo Dance', 'elation'], ['Dark Matter ELO-536', 'erudition'],
  ['White Feathers Fly, A Sky of Stars Vanish', 'hunt'],
  ['Cry of the Cosmic Cat', 'elation'], ['Stagnant Weave', 'harmony'], ['Strength to Overcome Hundreds', 'hunt'],
  ['Reaper Comes Riding', 'elation'], ['Omega City', 'elation'],
]);
const windowDraws = [[
  { key: 'automaton', name: 'Automaton of Truth', score: 15, reason: '失去奇物时才获得碎片。' },
  { key: 'paste', name: 'Absolute Self-Destruction Paste', score: -1, blocked: true,
    reason: '会失去两项祝福，禁止自动选择。' },
  { key: 'wax', name: 'Sealing Wax of Propagation', score: 40, reason: '立即获得一项繁育祝福，后续更容易遇到繁育祝福。' },
], [
  { key: 'ticket', name: 'Society Ticket', score: 40, reason: '战斗获胜后获得的宇宙碎片增加 40%。' },
  { key: 'satellite', name: 'Vile Mechanical Satellite #900', score: 20, reason: '商店价格降低 25%。' },
  { key: 'robe', name: "The Doctor's Robe", score: 15, reason: '需要已展开的三星方程才能触发进战增益。' },
], [
  { key: 'drum', name: 'Triangular Drum-roll Device', score: -2, blocked: true, reason: '会覆盖现有方程。' },
  { key: 'leather', name: 'Antique Leather', score: -1, blocked: true, reason: '会失去三项祝福。' },
  { key: 'relax', name: 'Self-Consciousness Relaxation', score: 32, reason: '本局自动战斗，增加伤害和生命上限。' },
]];
const windowCurios = windowDraws.flat();
const bossCurios = [
  { key: 'waxRem', name: 'Sealing Wax of Remembrance', score: 28,
    reason: '立即获得一项记忆祝福，提高后续出现记忆祝福的机会。' },
  { key: 'seaflowReward', name: 'Seaflow Chakra Prototype', score: 15,
    reason: '修复奇物后获得 150 宇宙碎片。' },
  { key: 'doorsChange', name: "Doors' Other Side", score: -1, blocked: true,
    reason: '奖励域会降到一级，保留当前等级。' },
  { key: 'recordSky', name: 'Record from Beyond the Sky', score: 31,
    reason: '开战后暂时抵抗非持续伤害，并在前三回合免疫负面效果。' },
  { key: 'nickel', name: 'Wishing Nickel', score: 22,
    reason: '随机提升一个商店域和一个锻造域的等级，各加两级。' },
  { key: 'inaccurate', name: 'Casket of Inaccuracy', score: 34,
    reason: '立即获得一到两项随机祝福，展开两个方程后升级。' },
  { key: 'rationalFall', name: "Rationality's Fall", score: 38,
    reason: '立即获得三种不同命途的各一项一星祝福。' },
  { key: 'typical', name: 'Typical Genius Society Gossip', score: -1, blocked: true,
    reason: '失去战后祝福来源，不自动选取。' },
  { key: 'starfire', name: 'Starfire Beacon', score: -1, blocked: true,
    reason: '获得高级奖励域，但之后会随机降低区域等级，交给人工权衡。' },
  { key: 'relaxGift', name: 'Self-Consciousness Relaxation', score: 32,
    reason: '本局强制自动战斗，伤害和生命上限各提高 30%。' },
  { key: 'waxDestruction', name: 'Sealing Wax of Destruction', score: 27,
    reason: '立即获得一项毁灭祝福，后续更容易遇到毁灭祝福。' },
  { key: 'peace', name: 'Price of Peace', score: 22, reason: '进入商店区域时获得 150 宇宙碎片。' },
  { key: 'codeUnknown', name: 'Mysterious Code', score: 29,
    reason: '入战后我方防御力提高 20%，四星角色额外获得等量加成。' },
  { key: 'rubertLever', name: 'Rubert Empire Mechanical Lever', score: -1, blocked: true,
    reason: '每次进域都会尝试替换已有祝福，保留当前组合。' },
  { key: 'mineDust', name: 'Mining Dust Collector', score: 12,
    reason: '随机提高一个异常域的等级，收益取决于后续路线。' },
  { key: 'scorching', name: 'Dance of the Scorching Sun', score: 16, reason: '每损毁一件奇物可获得 30 碎片。' },
  { key: 'dragonShield', name: 'Dragon Bone Shield', score: -1, blocked: true,
    reason: '附加扑满信标后会移除等级最低的精英域，保留现有路线。' },
  { key: 'vonwacq', name: 'Vonwacq Souvenir', score: 32, reason: '进入有信标的区域时获得 100 碎片，最多触发三次。' },
  { key: 'oldHide', name: 'Antique Leather', score: -1, blocked: true, reason: '会失去三项现有祝福。' },
  { key: 'gossip', name: "Genius Society's Dangerous Gossip", score: -1, blocked: true,
    reason: '会暂时阻止获得宇宙碎片。' },
  { key: 'greenFingers', name: 'Green Fingers', score: 24, reason: '胜利场次达到门槛即可获得额外碎片。' },
  { key: 'wick', name: 'Void Wick Trimmer', score: 18, reason: '最多修复两件低星已损毁奇物，收益取决于当前库存。' },
  { key: 'weight', name: "Yesterday's Weight", score: 36, reason: '每次进域获得 35 碎片，累计三次失去碎片后损毁。' },
  { key: 'termDef', name: 'Terminal Defender', score: 20, reason: '失去区域时获得 75 碎片，最多触发三次。' },
  { key: 'fortune', name: 'Fortune Glue', score: 42, reason: '下次战斗胜利后获得额外三星祝福。' },
  { key: 'cheese', name: 'Ambergris Cheese', score: 22, reason: '战后回复生命值。' },
  { key: 'pasteBeacon', name: 'Beacon Coloring Paste', score: 30, reason: '强化战后的随机祝福候选。' },
];

function match(canvas, key, minimum = .72, box) {
  const patch = box ? { ...samples[key], box } : samples[key];
  for (const y of [0, -1, 1, -2, 2, -3, 3]) {
    for (const x of [0, -1, 1, -2, 2, -3, 3]) {
      if (scoreUniversePatch(canvas, patch, x, y) >= minimum) return true;
    }
  }
  return false;
}

function normalized(canvas, x, y) {
  return [(canvas.left + canvas.scale * x) / canvas.width, (canvas.top + canvas.scale * y) / canvas.height];
}

function coverage(canvas, x, y, w, h, test) {
  let count = 0;
  for (let v = y; v < y + h; v++) {
    for (let u = x; u < x + w; u++) {
      if (test(canvas.gray[880 * v + u])) count++;
    }
  }
  return count / (w * h);
}

function vacant(canvas, x) {
  // Ignore the moving background blocks. A neighbouring pass has a white
  // header, white footer and a tall white rectangle even during its arrival.
  const bright = value => value > 200;
  return coverage(canvas, x - 45, 210, 90, 158, bright) < .05 &&
    coverage(canvas, x - 45, 210, 90, 21, bright) < .05 &&
    coverage(canvas, x - 45, 303, 90, 52, bright) < .05;
}

function cardOutlined(canvas, x) {
  // Do not treat the default focus outline as a selection while Confirm
  // remains disabled. Require both rails on exactly one candidate.
  const bounds = [[104, 115], [380, 395]];
  return bounds.every(([from, to]) => {
    for (let y = from; y <= to; y++) {
      if (coverage(canvas, x - 39, y, 78, 1, v => v > 214) > .82) return true;
    }
    return false;
  });
}

function enabled(canvas, disabled, x, y) {
  return [-51, 35].every(dx => coverage(canvas, x + dx, y - 6, 16, 12, v => v > 185) > .85) &&
      (match(canvas, disabled + 'Inverted', .74) ||
        disabled === 'curioDisabled' && match(canvas, 'weightLit', .85));
}

const passNames = Object.keys(waypointTemplates).filter(k => k.endsWith('Icon')).map(k => k.slice(0, -4));

// After a selection the title changes to a description. The chosen pass
// grows by 20%, while adjacent passes move outwards by about eleven pixels.
function selectedPass(canvas) {
  if (!(match(canvas, 'destination', .78) && match(canvas, 'info', .78)) &&
      !(match(canvas, 'bossDestination', .78) && match(canvas, 'bossInfo', .78))) return null;
  const forced = enabled(canvas, 'forcedDisabled', 441, 444);
  if (forced === enabled(canvas, 'routeDisabled', 529, 444)) return null;
  function rail(x, side) {
    let bright = 0;
    for (let y = 194; y < 390; y += 3) {
      for (let dx = 67; dx <= 72; dx++) {
        const i = (880 * y + x + side * dx) * 3;
        const r = canvas.rgb[i], g = canvas.rgb[i + 1], b = canvas.rgb[i + 2];
        if (g > 175 && g > r + 35 && b > r + 18) { bright++; break; }
      }
    }
    return bright >= 51;
  }
  const focus = Object.keys(routeX).filter(id => rail(routeX[id], -1) && rail(routeX[id], 1));
  if (focus.length !== 1 || (forced && focus[0] !== 'middle')) return null;
  const selected = focus[0];
  const candidates = Object.entries(routeX).map(([id, center]) => {
    if (forced && id !== selected) return { id };
    const z = id === selected ? 1.2 : 1;
    const x = center + Math.sign(center - routeX[selected]) * 11;
    const seen = (key, dx, min) => {
      const [, top, w, h] = samples[key].box;
      return match(canvas, key, min, [Math.round(x + z * dx), Math.round(291 + z * (top - 291)), w * z, h * z]);
    };
    // On the enlarged pass, resampling a small +2 twice can erase
    // the diagonal. Recheck the same glyph and icon at their native size.
    const focusMatch = (key, min) => {
      const [left, top, w, h] = samples[key].box;
      return id === selected && match(canvas, key, min, [left + x - routeX.left, top, w, h]);
    };
    const names = passNames.filter(k => seen(k, -30, .74) &&
      (seen(k + 'Icon', -20, .76) || k === 'Occurrence' && focusMatch('focusEvent', .83)));
    const level = readPassLevel((key, dx, min) => seen(key, dx, min === .78 ? .76 : min) ||
      key === 'plusTwo' && focusMatch('focusBonus', .85));
    if (names.length !== 1 || !level) return { id };
    return { id, name: names[0], domain: names[0].toLowerCase(), ...level,
      highlighted: seen('highlight', 33, .73), ...(hasAdverseBeacon(canvas, x, z) ? { adverse: true } : {}) };
  });
  return { choiceKind: 'route', candidates, selected, complete: candidates.every(c => c.domain) };
}

function stars(c, x) {
  const counts = [0, 0, 0, 0];
  // The equation-completion outline also tints the grey interior cyan.
  // Require both luminous rails before accepting this one-star variant.
  let tinted = 0, rails = 0;
  for (const side of [-1, 1]) {
    for (let y = 160; y < 220; y += 2) {
      const i = 3 * (880 * y + x + side * 76);
      const r = c.rgb[i], g = c.rgb[i + 1], b = c.rgb[i + 2];
      if (r >= 60 && g < 140 && g >= r + 6 && b >= g && b <= r + 31) tinted++;
      if (r > b + 41 && r > g + 21 && g > b + 9) counts[3]++;
      else if (b > r + 42 && b > g + 20) counts[2]++;
      else if (Math.max(r, g, b) - Math.min(r, g, b) <= 21 && g > 56 && g < 137) counts[1]++;
    }
    for (let dx = 91; dx <= 96; dx++) {
      let bright = 0;
      for (let y = 135; y < 222; y += 3) {
        const k = 3 * (880 * y + x + side * dx);
        const [r, g, b] = c.rgb.subarray(k, k + 3);
        if (g > 155 && g > r + 50 && b > r + 48) bright++;
      }
      if (bright >= 20) { rails++; break; }
    }
  }
  if (rails === 2 && tinted >= 44) counts[1] = Math.max(tinted, counts[1]);
  // Card colour encodes the tier. Also require the row of star-shaped
  // highlights so a flat background or a transition cannot provide a tier.
  const value = counts.findIndex(n => n >= 44);
  let marks = 0;
  for (let y = 247; y < 261; y++) for (let dx = -20; dx < 20; dx++) {
    const k = y * 880 + x + dx;
    if (Math.abs(c.gray[k] - c.gray[k - 880]) > 18) marks++;
  }
  return value > 0 && marks >= 20 ? value : null;
}

// Compare the description independently of the title, ignoring the moving
// artwork, hover outline, stars and path icon. Never use it for a click target.
export function cardPrint(c, x, top = 268) {
  const data = Buffer.alloc(27 * 8);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 27; col++) {
      let sum = 0;
      for (let y = 0; y < 6; y++) for (let u = 0; u < 6; u++) {
        sum += c.gray[880 * (top + row * 6 + y) + x - 81 + col * 6 + u];
      }
      data[row * 27 + col] = Math.round(sum / 36);
    }
  }
  return data.toString('base64');
}

// Two-pixel rows preserve title lettering while ignoring most of the card
// background, which changes brightness after selecting a blessing.
export function titlePrint(c, x = 440) {
  const values = Buffer.alloc(216);
  for (let row = 0; row < 8; row++) for (let col = 0; col < 27; col++) {
    let energy = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 6; i++) {
      const k = (229 + row * 2 + j) * 880 + x - 81 + col * 6 + i;
      energy += Math.abs(c.gray[k] - c.gray[k + 880]) + Math.abs(c.gray[k] - c.gray[k + 1]);
    }
    values[row * 27 + col] = Math.min(255, Math.round(energy / 10));
  }
  return values.toString('base64');
}

export function sameDuCards(previous, current, size = 3) {
  if (![2, 3].includes(size) || ![previous, current].every(v => Array.isArray(v) && v.length === size &&
      Array.from(v).every(print => typeof print === 'string' && /^[a-zA-Z0-9+/]{288}$/.test(print)))) return false;
  return previous.every((print, i) => {
    const a = Buffer.from(print, 'base64'), b = Buffer.from(current[i], 'base64');
    if (a.length !== 216 || b.length !== 216) return false;
    let aa = 0, bb = 0, ab = 0, sa = 0, sb = 0;
    for (let j = 0; j < a.length; j++) {
      aa += a[j] ** 2; bb += b[j] ** 2; ab += a[j] * b[j]; sa += a[j]; sb += b[j];
    }
    const va = aa - sa * sa / a.length, vb = bb - sb * sb / a.length;
    return Math.min(va, vb) > 216 * 55 && (ab - sa * sb / a.length) > .75 * Math.sqrt(va * vb);
  });
}

function rewardCard(c, card) {
  const x = blessingX[card.id];
  const rarity = stars(c, x);
  const destruction = !card.path && !card.name && ['', 'Alt'].some(s =>
    match(c, 'destructionBand' + s, .83, [x - 42, 369, 84, 11]) &&
    match(c, 'destructionCrest' + s, .83, [x - 31, 150, 45, 65]));
  const path = card.path ?? (destruction ? 'destruction' :
    match(c, 'erudition', .82, [x - 42, 368, 84, 10]) ? 'erudition' : null);
  const arc = !card.name && arcBlessings.filter(([key, , required, level]) =>
    level === rarity && required === path &&
    ['', 'Alt', 'Fit', 'FitAlt', 'Side', 'SideAlt'].some(s => samples[key + 'Title' + s] &&
      match(c, key + 'Title' + s, .77, [x - 83, 225, 166, 18])));
  if (arc?.length === 1) return { ...card, stars: rarity, path: arc[0][2], name: arc[0][1] };
  if (rarity === 3 && !card.name) {
    const known = [
      ['memory', 'Unaging Memory', 'remembrance'],
      ['voix', "Une Voix Venue D'ailleurs", 'nihility'],
      ['rondo', 'Third Movement: Rondo Form', 'harmony'],
    ].filter(([key, , path]) => (!card.path || card.path === path) && ['', 'Alt'].some(s =>
      match(c, key + 'Name' + s, .79, [x - 83, 226, 166, 18]) &&
      match(c, key + 'Strip' + s, .83, [x - 43, 370, 86, 10])));
    if (known.length === 1) return { ...card, name: known[0][1], path: known[0][2], stars: rarity };
  }
  // Restrict Destruction to observed titles and tiers.
  if (!card.path && !card.name && rarity === 1 &&
      match(c, 'destruction', .86, [x - 42, 368, 84, 10]) &&
      match(c, 'doubleSegment', .76, [x - 83, 225, 166, 18])) {
    return { ...card, stars: 1, path: 'destruction', name: 'Double-Segment Structure' };
  }
  const extra = [
    ['substar', 'Mass Transfer Substar', 'destruction', 1],
    ['shockwave', 'Random Freepath Shockwave', 'destruction', 3],
    ['claws', 'Acuity: Shape of Claws', 'remembrance', 1],
    ['monsoons', 'Acuity: Stories of Monsoons', 'remembrance', 1],
    ['broodwater', 'Broodwater Droplets', 'propagation', 3],
    ['chariotsTwoLines', 'A Myriad Chariots, A Trial of Courage', 'hunt', 3],
  ].filter(([key, , path, tier]) => {
    if (card.name || rarity !== tier || (card.path !== path && !(path === 'destruction' && !card.path &&
        match(c, 'destruction', .84, [x - 42, 368, 84, 10])))) return false;
    const [, top, w, h] = samples[key].box;
    return match(c, key, .73, [x - 83, top, w, h]);
  });
  if (extra.length === 1) return { ...card, stars: rarity, path: extra[0][2], name: extra[0][1] };
  const known = [...extraPaths].filter(([key, p]) => p === path && match(c, key, .68, [x - 83, 225, 166, 18]));
  const name = card.name ?? (known.length === 1 ? known[0][0] : null);
  if (name || !path || !rarity || known.length > 1) return { ...card, stars: rarity, path, name };
  // On a verified free victory page a new title can be compared by path
  // and rarity. Keep its name explicitly unknown, and check description
  // fingerprints for all three cards both before and after selection.
  let edges = 0;
  // Count only strokes inside the title. A covered rectangle can itself
  // create two full-width high-contrast edges at its top and bottom.
  for (let y = 226; y < 243; y++) for (let dx = -80; dx < 80; dx++) {
    const k = y * 880 + x + dx;
    if (Math.abs(c.gray[k] - c.gray[k - 1]) > 35) edges++;
  }
  if (edges < 100 || coverage(c, x - 81, 268, 162, 48, v => v < 68) < .45) return card;
  return { ...card, path, stars: rarity, name: path + ' ' + rarity + '★', pathOnly: true,
    ...(destruction ? { crestVerified: true } : {}) };
}

const knownPaths = new Set(['elation', 'hunt', 'harmony', 'remembrance', 'nihility', 'propagation', 'erudition']);

function verifiedBlessing(card) {
  const row = arcBlessings.find(([, name]) => name === card.name);
  if (row) return card.path === row[2] && card.stars === row[3] && !card.pathOnly;
  if (card.path === 'destruction') {
    if (card.pathOnly && card.crestVerified && [1, 2, 3].includes(card.stars)) {
      return card.name === 'destruction ' + card.stars + '★';
    }
    return !card.pathOnly && (card.stars === 1 && ['Double-Segment Structure', 'Mass Transfer Substar'].includes(card.name) ||
      card.stars === 3 && card.name === 'Random Freepath Shockwave');
  }
  if (['Double-Segment Structure', 'Mass Transfer Substar', 'Random Freepath Shockwave'].includes(card.name)) return false;
  return knownPaths.has(card.path) && (blessingScores.has(card.name) ||
    (card.pathOnly && [1, 2, 3].includes(card.stars) && card.name === card.path + ' ' + card.stars + '★'));
}

function abilityTreeBonus(canvas) {
  // Identify the verb, remaining count and source independently. A generic
  // Select Blessings header also appears on other choice screens.
  return match(canvas, 'treeSelect', .81) && (match(canvas, 'treeOne', .91) || match(canvas, 'treeOneSmall', .91)) &&
    match(canvas, 'treeExtra', .81) && ['', 'New', 'NewAlt'].some(s =>
      match(canvas, 'treeBonus' + s, .81) && match(canvas, 'treeSource' + s, .81));
}

const equationTargets = new Map([
  ['Deathly Delightful', { elation: 2, remembrance: 2 }],
  ['Bald Creator', { hunt: 2, nihility: 2 }],
  ['Granny Big Nose', { nihility: 6, elation: 4 }],
  ['Imaginator', { propagation: 6, remembrance: 4 }],
  ['IQ Tax Collector', { erudition: 4, nihility: 2 }],
  ['Meteor Wholesaler', { hunt: 4, propagation: 2 }],
  ['Comet Handler', { hunt: 4, elation: 2 }],
  ['Frost Giant', { destruction: 4, remembrance: 2 }],
  ['Master of Fates', { harmony: 4, hunt: 2 }],
  ['Drinksmith', { elation: 2, propagation: 2 }],
  ['Encounter With a Miracle Doctor', { harmony: 2, nihility: 2 }],
  ['Shadowchasing Mechagod', { erudition: 2, hunt: 2 }],
  ['Brainiac Feud', { erudition: 4, elation: 2 }],
  ['The Wellerman', { elation: 4, hunt: 2 }],
  ['Starlight Bandits', { elation: 6, hunt: 4 }],
  ['Disastrous Baker', { propagation: 4, destruction: 2 }],
  ['Galactic Grand Lotto', { propagation: 6, elation: 4 }],
  ['Banned Word Hunter', { erudition: 6, destruction: 4 }],
  ['Summoner of God', { harmony: 6, hunt: 4 }],
  ['Eternal Supplicant', { destruction: 6, harmony: 4 }],
  ['Captain Fury', { destruction: 6, erudition: 4 }],
]);

export function scoreDuOptions(kind, candidates, state = {}) {
  if (!state || typeof state !== 'object' || !['route', 'blessing', 'curio'].includes(kind) || !Array.isArray(candidates) ||
      ![1, 3].includes(candidates.length) || !candidates.every(c => c && Object.hasOwn(routeX, c.id)) ||
      new Set(candidates.map(c => c.id)).size !== candidates.length ||
      (candidates.length === 1 && (kind !== 'route' || candidates[0].id !== 'middle' ||
        !['boss', 'respite'].includes(candidates[0].domain)))) return [];
  if (kind === 'curio') {
    const draw = [...windowDraws, bossCurios].find(group => candidates.length === 3 &&
      new Set(candidates.map(c => c.name)).size === 3 &&
      candidates.every(c => group.some(entry => entry.name === c.name)));
    if (!draw) return [];
    return candidates.map(c => {
      const entry = draw.find(row => row.name === c.name);
      return { ...c, score: entry.score, blocked: !!entry.blocked, reasons: [entry.reason] };
    });
  }
  if (!candidates.every(c => kind === 'route'
        ? Object.hasOwn(routeScores, c.domain) && [1, 2, 3, 4, 5].includes(c.level) &&
          (c.bonus === undefined || [1, 2].includes(c.bonus) && c.level <= 3) &&
          (c.name === undefined || (typeof c.name === 'string' && c.name.toLowerCase() === c.domain))
        : verifiedBlessing(c))) return [];
  const comparison = adviseGameChoice({ family: 'divergent', expansion: 'arcadian_chronicles',
    version: state.gameVersion ?? '4.7', kind, candidates, state });
  if (comparison.candidates.length !== candidates.length) return [];
  const paths = Array.isArray(state.preferredPaths) ? state.preferredPaths : [];
  const domains = state.domainOrder;
  const ordered = Array.isArray(domains) && domains.length > 0 &&
    domains.every(d => Object.hasOwn(routeScores, d) && !['boss', 'respite'].includes(d)) &&
    new Set(domains).size === domains.length;
  const scored = candidates.map((candidate, i) => {
    const advice = comparison.candidates[i];
    const reasons = [...advice.reasons];
    let score;
    if (kind === 'route') {
      if (candidate.domain === 'escapade: curio synthesis') {
        return { ...candidate, score: -1000, blocked: true, reasons: ['奇物合成需要核实材料和取舍，留给人工选择。'] };
      }
      if (candidate.adverse) return { ...candidate, score: -1000, blocked: true, reasons: ['路牌带有红色信标，可能有额外代价。'] };
      score = routeScores[candidate.domain] + (candidate.level - 1 + (candidate.bonus ?? 0)) * 2;
      if (ordered && domains.includes(candidate.domain)) {
        score += 100 * (domains.length - domains.indexOf(candidate.domain));
        reasons.push('符合本次演算指定的区域顺序。');
      } else if (!ordered && candidate.domain === state.preferredDomain) score += 100;
      if (candidate.highlighted && state.mask === 'Camera Mask') score += 6;
      if (advice.priority === 2) score += 7;
    } else {
      score = (blessingScores.get(candidate.name) ?? candidate.stars * 8) + 60 * advice.priority;
      if (candidate.name === 'Accumbens Nucleus DBS-45') reasons.push('消灭敌人后为缸中脑充能。');
      if (candidate.name === 'Hippocampus TR-303') reasons.push('击破弱点时为缸中脑充能，精英目标有额外收益。');
      if (candidate.name === 'Third Movement: Rondo Form') reasons.push('击破弱点后追加其他弱点的击破效果。');
      if (candidate.name === "Second Movement: The Faun's Breakfast") reasons.push('攻击有弱点的敌人时触发同谐伤害。');
      if (candidate.name === 'Ejecting Spores') reasons.push('进入蝶魄状态后提供普攻、战技和真实伤害增益。');
      if (candidate.name === 'Omega City') reasons.push('暴击率和欢愉伤害增益。');
      if (candidate.name === "Stars Converge at Sword's Edge") reasons.push('提高全队暴击率。');
      if (candidate.name === "The Archer's Trusted Bow") reasons.push('追加攻击时有概率恢复战技点。');
      if (candidate.name === 'Reaper Comes Riding') reasons.push('提供防御增益。');
      if (candidate.name === 'Mr. Violence') reasons.push('提高全队暴击伤害，额外提高欢愉伤害。');
      if (candidate.name === 'First Movement: The Frog and the Knight') reasons.push('实际削韧累计到阈值即可施加同谐效果。');
      if (candidate.name === "Second Movement: The Faun's Breakfast") reasons.push('攻击已被击破弱点的目标时触发同谐伤害。');
      if (candidate.name === 'La Communauté Inavouable') reasons.push('依赖持续伤害为低语充能。');
      if (candidate.name === 'Psychedelic Parking Lot') reasons.push('入战时行动提前并获得笑点。');
      if (candidate.pathOnly) reasons.push('未收录卡名，按战后免费祝福的命途与星数比较。');
      const cap = equationTargets.get(state.equation);
      if (cap && Object.hasOwn(cap, candidate.path) && Object.keys(cap).every(p =>
          Number.isSafeInteger(state.paths?.[p]) && state.paths[p] >= 0)) {
        const other = Object.keys(cap).find(p => p !== candidate.path);
        if (state.paths[candidate.path] < cap[candidate.path]) {
          const ready = state.paths[other] >= cap[other] && state.paths[candidate.path] + 1 === cap[candidate.path];
          score += ready ? 120 : 60;
          reasons.push(ready ? '可立即展开 ' + state.equation + '。' : '可减少 ' + state.equation + ' 的祝福缺口。');
        }
      }
      const rank = paths.indexOf(candidate.path);
      if (rank >= 0) {
        score += Math.max(20, 42 - rank * 6);
        reasons.push('符合本局优先命途。');
      }
    }
    return { ...candidate, score, reasons };
  });
  // Preferences past fourth place share the same primary bonus. Break a
  // tie by explicit path order only, never by screen position.
  if (kind === 'blessing' && paths.length) {
    const high = Math.max(...scored.map(c => c.score));
    const tied = scored.filter(c => c.score === high);
    if (tied.length > 1 && tied.every(c => paths.includes(c.path))) {
      const first = paths.find(path => tied.some(c => c.path === path));
      const best = tied.filter(c => c.path === first);
      if (best.length === 1) {
        best[0].score += .5;
        best[0].reasons.push('同分时采用本局已指定的命途顺序。');
      }
    }
  }
  const order = state.preferredBlessingRoles;
  if (kind === 'blessing' && Array.isArray(order) && order.every(role => roles.includes(role))) {
    const high = Math.max(...scored.map(c => c.score));
    const tied = scored.filter(c => c.score === high);
    if (tied.length > 1 && tied.every(c => c.path === tied[0].path && c.stars === tied[0].stars &&
        Number.isInteger(c.stars) && order.includes(c.role))) {
      const first = order.find(role => tied.some(c => c.role === role));
      const best = tied.filter(c => c.role === first);
      if (best.length === 1) {
        best[0].score += .25;
        best[0].reasons.push('同命途、同星数且同分，按本局已指定的祝福类型排序。');
      }
    }
  }
  return scored;
}

// The discard stage uses the very same Select Curio title. Verify the verb,
// source, remaining count and each effect independently before considering it.
function windowAcquisition(canvas, state) {
  if (!match(canvas, 'selectCurio', .78)) return null;
  const elite = state.eliteGift === true && [2, 3, 5, 6, 7, 8, 10, 11].includes(state.index);
  const isGift = ['', 'Alt', 'Small'].some(s =>
    (state.freeBlessing === true || state.resumeBossGift === true) && [4, 9].includes(state.index) &&
      match(canvas, 'giftVerb' + s, .85) ||
    elite && (state.freeBlessing === true || state.resumeEliteGift === true) &&
      match(canvas, 'eliteCurioVerb' + s, .85) && match(canvas, 'eliteInventory' + s, .83));
  if (!isGift && (!match(canvas, 'windowEffect', .81) || !match(canvas, 'obtainCurios', .81) ||
      !match(canvas, 'once', .79) || !(match(canvas, 'numeralOne', .89) ||
        match(canvas, 'numeralOneSmall', .89) || match(canvas, 'ticketOne', .93)))) return null;
  const candidates = Object.entries(blessingX).map(([id, center]) => {
    const matches = (isGift ? bossCurios : windowCurios).filter(({ key }) => {
      const x = center + 1;
      const [, y, w, h] = samples[key + 'Detail'].box;
      if (isGift && samples[key + 'DetailSmall']) {
        return ['', 'Alt', 'Small'].some(s => match(canvas, key + s, .8, [x - 83, 231, 166, 14]) &&
          match(canvas, key + 'Detail' + s, .81, [x - 81, y, w, h]));
      }
      return match(canvas, key, .79, [x - 83, 231, 166, 14]) &&
        match(canvas, key + 'Detail', .76, [x - 81, y, w, h]);
    });
    return matches.length === 1 ? { id, name: matches[0].name } : { id };
  });
  return { choiceKind: 'curio', windowStep: 'obtain', isGift, candidates, complete: candidates.every(c => c.name) };
}

// Only the compulsory in-run Window of Fortune exchange following our own
// acquisition. Never infer this transition from a red button or inventory.
const exchanges = [
  ['Society Ticket', ['ticket', 'window'], ['Society Ticket', 'Window of Fortune'], 0],
  ['Self-Consciousness Relaxation', ['ashes', 'terminal', 'relax'],
    ['Ashes to Ashes, Dust to Dust', 'Terminal Defender', 'Self-Consciousness Relaxation'], 1],
  ['Sealing Wax of Propagation', ['wax', 'leather', 'relaxAlt'],
    ['Sealing Wax of Propagation', 'Antique Leather', 'Self-Consciousness Relaxation'], 1],
];
function forcedExchange(c, state) {
  const draw = exchanges.find(([obtained]) => obtained === state.windowObtained);
  if (!draw || !match(c, 'discardTitle', .82) || !match(c, 'discardWindow', .78) ||
      !match(c, 'discardMust', .78) || !(match(c, 'discardOne', .86) || match(c, 'discardOneAlt', .86))) return null;
  const [obtained, keys, names, slot] = draw;
  const size = keys.length;
  const positions = size === 2 ? [330, 550] : [221, 440, 659];
  if (!keys.every(key => match(c, 'drop' + key, .82) && match(c, 'drop' + key + 'Text', .8))) return null;
  const cardPrints = positions.map(x => cardPrint(c, x));
  if (!sameDuCards(cardPrints, cardPrints, size)) return null;
  const candidates = names.map((name, i) => ({
    name, id: ['left', 'middle', 'right'][size === 2 ? i * 2 : i], score: i === slot ? 1 : 0,
  }));
  const pick = candidates[slot].id;
  const common = { kind: 'forcedDiscard', signature: JSON.stringify(['window', obtained, names]),
    obtained, candidates, cardPrints, pick };
  const marked = positions.filter(x => cardOutlined(c, x));
  const lit = match(c, 'discardOn', .85) || match(c, 'discardOnAlt', .85);
  const idle = match(c, 'discardOff', .82) || match(c, 'discardOffAlt', .82);
  if (idle && !lit && !marked.length) return { ...common, action: 'select', selected: null,
    at: normalized(c, positions[slot], 191) };
  if (lit && !idle && marked.length === 1 && marked[0] === positions[slot] &&
      [724, 824].every(x => coverage(c, x, 439, 16, 11, v => v >= 185) > .88)) {
    return { ...common, action: 'confirm', selected: pick, at: normalized(c, 786, 445) };
  }
  return null;
}

// The same title is used for obtaining and discarding. This read-only
// hint is only for the handoff report. It carries no selection authority.
export function inspectCurioHandoff(c) {
  if (!c || !match(c, 'selectCurio', .78) || !['', 'Alt', 'Small'].some(s =>
      match(c, 'eliteCurioVerb' + s, .85) && match(c, 'eliteInventory' + s, .83))) return null;
  return { kind: 'curio', phase: 'unverified-source', readOnly: true };
}

// Read only. at is normalized to the entire JPEG, including black bars.
// The caller must verify a stable suggestion and bind confirmation to the
// exact signature and selected slot of its own preceding selection.
export function inspectDuChoice(rgba, state = {}, sharedCanvas, readWaypoint = inspectWaypointFrame) {
  if (!Number.isSafeInteger(rgba?.width) || !Number.isSafeInteger(rgba.height) ||
      rgba.width < 768 || rgba.height < 432 || rgba.data?.length !== 4 * rgba.width * rgba.height) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas) return null;
  if (state.windowObtained) {
    const compulsory = forcedExchange(canvas, state);
    if (compulsory) return compulsory;
  }
  const view = readWaypoint(rgba, canvas) ?? inspectStrategyFrame(rgba, canvas) ?? selectedPass(canvas) ?? windowAcquisition(canvas, state);
  const kind = view?.choiceKind;
  // Never promote a read-only strategy suggestion for discarding a Curio.
  if (kind !== 'route' && kind !== 'blessing' && !(kind === 'curio' && view.windowStep === 'obtain')) return null;
  if (kind === 'blessing') {
    view.candidates = view.candidates.map(c => {
      const card = rewardCard(canvas, c);
      if (!state.preferredBlessingRoles?.length) return card;
      return { ...card, role: blessingRole(canvas, card.id) };
    });
    // The same path and rarity can appear twice with different effects. The
    // generated path label is not an identity. A tied winner still stops and
    // descriptions for all three slots still have to survive the selection.
    view.complete = view.candidates.length === 3 && view.candidates.every(c =>
      c.path && c.stars && c.name &&
      (c.pathOnly || view.candidates.every(other => other === c || other.name !== c.name)));
  }
  const forced = kind === 'route' && ['boss', 'respite'].includes(view.candidates[1].domain) &&
    !view.candidates[0].domain && !view.candidates[2].domain &&
    vacant(canvas, routeX.left) && vacant(canvas, routeX.right);
  const cards = forced ? [view.candidates[1]] : view.candidates;
  const signature = JSON.stringify([kind, ...cards.map(c => [c.id, c.name, c.path ?? c.level, c.stars, c.bonus])]);
  const result = { kind, signature, candidates: cards, forced, selected: null, pick: null,
    action: 'review', at: null };
  if (kind === 'curio') {
    result.windowDraw = !view.isGift;
    result.signature = JSON.stringify([view.isGift ? 'bossGift' : 'window', signature]);
  }
  if (!forced && !view.complete) return { ...result, reason: '候选尚未显示完整。' };
  const arenaReward = kind === 'blessing' && [4, 9].includes(state.index) &&
    ['', 'Alt'].some(s => match(canvas, 'bossCleared' + s, .8) && match(canvas, 'bossOne' + s, .80));
  const eliteReward = kind === 'blessing' && [2, 3, 5, 6, 7, 8, 10, 11].includes(state.index) &&
    ['', 'Alt', 'Small'].some(s => match(canvas, 'eliteFull' + s, .85) &&
      match(canvas, 'eliteType' + s, .85) && match(canvas, 'eliteOne' + s, .85));
  const source = kind === 'blessing' && (eliteReward ? 'elite' : arenaReward || match(canvas, 'bossVictory') ? 'boss' :
    match(canvas, 'normalVictory') ? 'normal' : null);
  if (kind === 'blessing' && !source) {
    if (['', 'Alt', 'Small'].some(s => ['Caught', 'Verb', 'One', 'Extra'].every(k =>
      match(canvas, 'trotter' + k + s, k === 'One' ? .89 : .82)))) {
      result.drawSource = 'trotterBonus';
    } else if (abilityTreeBonus(canvas)) result.drawSource = 'abilityTreeBonus';
    else if (state.autoFreeEvents === true && ([1, 2].includes(state.duelDraws) ||
        [1, 2].includes(state.mealDraws)) &&
        match(canvas, 'please', .84) && match(canvas, 'selectBlessing', .84) &&
        match(canvas, 'brief', .77) && cards.length === 3 && cards.every(c => [1, 2].includes(c.stars))) {
      if ([1, 2].includes(state.duelDraws)) {
        result.duelReward = true;
        result.drawSource = 'duel:fair';
      } else result.drawSource = 'meal:stew';
    } else if ([1, 2, 3].includes(state.fleaDraws) && match(canvas, 'please', .84) &&
        match(canvas, 'selectBlessing', .84) && match(canvas, 'brief', .77) &&
        cards.length === 3 && cards.every(c => c.stars === 3)) {
      result.drawSource = 'flea:tail';
    } else if (state.freeBlessing && match(canvas, 'please', .84) && match(canvas, 'selectBlessing', .84) &&
        match(canvas, 'brief', .77) && cards.every(c => c.stars === 3)) {
      result.drawSource = 'bonusAfterVictory';
    } else return { ...result, reason: '未核实免费祝福的来源。' };
  } else if (kind === 'blessing') {
    result.victory = true;
    result.victorySource = source;
    result.drawSource = source;
  }
  if (kind === 'blessing') {
    result.signature = JSON.stringify([result.drawSource, signature]);
    result.titlePrints = cards.map(c => titlePrint(canvas, blessingX[c.id]));
  }
  if (kind === 'blessing' || kind === 'curio') {
    result.cardPrints = cards.map(c => cardPrint(canvas, blessingX[c.id]));
    if (!sameDuCards(result.cardPrints, result.cardPrints)) return { ...result, reason: '卡片描述未能清晰显示。' };
  }
  const scored = scoreDuOptions(kind, cards, state);
  if (!scored.length) return { ...result, reason: '候选超出已验证范围。' };
  result.candidates = scored;
  // Spend at most one verified, free in-run route refresh at a fork.
  // The waypoint page must show three known destinations, an idle Confirm,
  // the text and count inside the lit Redraw button, and no route selected.
  if (kind === 'route' && !forced && !view.selected && state.freeRouteRedraw === true &&
      [1, 2, 4, 5, 6, 7, 9, 10].includes(state.index) && !state.routeRefreshed &&
      !scored.some(c => !c.blocked && ['store', 'combat', 'wealth'].includes(c.domain)) &&
      match(canvas, 'routeDisabled', .74) &&
      [289, 389].every(x => coverage(canvas, x, 439, 12, 9, v => v > 180) > .9) &&
      ['', 'Alt'].some(s => ['routeRedraw', 'routeL', 'routeR'].every(k => match(canvas, k + s, .84)) &&
        match(canvas, 'routeFree4' + s, .93))) {
    const noticePrints = cards.map(c => cardPrint(canvas, routeX[c.id], 242));
    if (sameDuCards(noticePrints, noticePrints)) {
      return { ...result, action: 'redraw', at: normalized(canvas, 292, 443), freeRerolls: 4, noticePrints,
        reason: '没有商店、战斗或财富域，使用一次已核实的局内免费换路线机会。' };
    }
  }
  const best = Math.max(...scored.map(c => c.score));
  let winners = scored.filter(c => c.score === best);
  // Optional for a timed trial. A name is not inferred from its slot.
  // The two choices must still be distinct and retain their descriptions.
  if (kind === 'blessing' && source === 'normal' && state.freeBlessingTie === 'first' &&
      winners.length > 1 && result.cardPrints && winners.every(c => c.pathOnly && !c.blocked &&
        c.path === winners[0].path && c.stars === winners[0].stars && c.role && c.role === winners[0].role)) {
    const choice = winners[0];
    choice.score += .125;
    choice.reasons.push('普通战后免费祝福的命途、星级、类型和分数均相同，按本局设置取首项。');
    winners = [choice];
  }
  if (winners.length !== 1) return { ...result, reason: '多个候选同分。' };
  if (winners[0].blocked) return { ...result, reason: '候选效果需要人工确认。' };
  result.pick = winners[0].id;
  const route = kind === 'route';
  const curio = kind === 'curio';
  const disabled = route ? (forced ? 'forcedDisabled' : 'routeDisabled') : curio ? 'curioDisabled' : 'blessDisabled';
  const lit = cards.filter(c => route ? c.id === view.selected : cardOutlined(canvas, blessingX[c.id]));
  const hovered = route && !forced && !view.selected && !lit.length && match(canvas, 'routeHover', .84) &&
    coverage(canvas, 473, 437, 23, 13, v => v < 140) > .95 &&
    coverage(canvas, 565, 437, 23, 13, v => v < 140) > .95;
  // A new free blessing can appear directly under the last confirmation.
  // Read the dim button under the pointer and both unlit sides together.
  const nextBlessing = kind === 'blessing' && !lit.length &&
    ['', 'Alt'].some(s => match(canvas, 'blessHover' + s, .83) || match(canvas, 'extraHover' + s, .84)) &&
    [720, 813].every(x => coverage(canvas, x, 435, 20, 12, v => v < 140) > .95);
  const giftHover = curio && view.isGift && !lit.length &&
    ['', 'Alt'].some(s => match(canvas, 'eliteHover' + s, .83)) &&
    [720, 813].every(x => coverage(canvas, x, 439, 19, 12, v => v < 140) > .95);
  const forcedHover = forced && !view.selected && !lit.length &&
    ['', 'Alt'].some(s => match(canvas, 'forcedHover' + s, .83) || match(canvas, 'forcedLowCursor' + s, .84)) &&
    [385, 476].every(x => coverage(canvas, x, 438, 18, 12, v => v < 140) > .95);
  if (hovered || forcedHover || giftHover || nextBlessing || match(canvas, disabled, .68) || (kind === 'blessing' && match(canvas, 'smallBlessingButton', .84)) ||
      (arenaReward && !lit.length && ['', 'Alt'].some(s => match(canvas, 'bossBlessDisabled' + s, .83)))) {
    if (curio && lit.length) return { ...result, reason: '选中高亮与确认按钮状态不一致。' };
    const x = (route ? routeX : blessingX)[result.pick];
    return { ...result, action: 'select', at: normalized(canvas, x, route ? 268 : 192),
      reason: forced ? '唯一的首领或休整路牌。' : '免费三选一，已核对候选和未激活的确认按钮。' };
  }
  const confirmX = route ? (forced ? 441 : 529) : curio ? 786 : 777;
  const confirmY = route ? 444 : curio ? 445 : 439;
  if (enabled(canvas, disabled, confirmX, confirmY)) {
    if (lit.length === 1) result.selected = lit[0].id;
    if (result.selected === result.pick) {
      return { ...result, action: 'confirm', at: normalized(canvas, confirmX, confirmY),
        reason: '当前选中标记与目标一致，确认按钮已亮。' };
    }
  }
  return { ...result, reason: '需核实选中标记和确认按钮。' };
}
