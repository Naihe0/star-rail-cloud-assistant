import { Buffer } from 'node:buffer';
import { adviseGameChoice } from './game-choices.mjs';
import { makeUniverseCanvas, scoreUniversePatch } from './universe-room-vision.mjs';
import { strategyTemplates } from './strategy-templates.mjs';

const samples = new Map(Object.entries(strategyTemplates).map(([name, patch]) =>
  [name, { ...patch, pixels: Buffer.from(patch.pixels, 'base64') }]));

const blessings = new Map([
  ["Long Day's Journey into Day", 'elation'], ['Arrows Leap Like Meteors', 'hunt'],
  ['Serene Storm', 'harmony'], ['Acuity: Stories of Tides', 'remembrance'],
  ['Sygdommen til Døden', 'nihility'], ['Sporocarp', 'propagation'],
  ['Weapons Drawn, Paths Restless', 'hunt'], ['A Myriad Chariots, A Trial of Courage', 'hunt'],
  ['Licorice Pizza: Mint Shaved Ice', 'elation'],
]);

const investments = [
  'Obstinate', 'Trauma Team', 'Market Vitality', 'Combine Like Terms', 'Economies of Scale',
  'The Joy of Growth', 'Role Model: Gold', 'Gift of Twin Stars', 'Expert Recruitment+',
  'Hit Where It Hurts: Gold', 'Small Copy+', 'Eidolon Ascension',
];
const investmentsZh = ['招聘资金','存款回报','榜样的力量·银','固定理财+','成本控制','和平手枪祝福',
  '公司军火更新·金','打人就打脸·金','连击星徽',
  '爆晶矿·金','五百强','人才大礼包',
  '免费升舱','以战养战','三费援军','好运令牌·银','健康充值','全队的希望',
  '星变','红钻闪耀','专家招募+','召唤星徽','四费晋升','采购专员·金'];
const snow = 'Unmelting Snow in Memory';
const curios = ['Sealing Wax of The Hunt', snow, 'Window of Fortune'];
const positions = ['left', 'middle', 'right'];

function score(canvas, key, left, top, yRadius = 1) {
  const patch = samples.get(key);
  const dx = left - patch.box[0];
  const dy = top - patch.box[1];
  let best = 0;
  for (let y = -yRadius; y <= yRadius; y++) {
    for (let x = -2; x <= 2; x++) {
      best = Math.max(best, scoreUniversePatch(canvas, patch, dx + x, dy + y));
    }
  }
  return best;
}

function match(canvas, key, left, top, threshold) {
  return score(canvas, key, left, top) >= threshold;
}

function investmentZh(canvas) {
  return match(canvas, 'investmentZh', 392, 37, .74) && match(canvas, 'guideZh', 674, 18, .74);
}

export function hasChineseInvestmentHeader(image) {
  const canvas=makeUniverseCanvas(image);
  return !!canvas && investmentZh(canvas);
}

function layout(canvas) {
  if (investmentZh(canvas)) {
    return { kind:'investment', centers:[211,440,669], top:218, names:investmentsZh };
  }
  if (match(canvas, 'blessingHeader', 46, 30, .78) && match(canvas, 'blessingSub', 597, 21, .76)) {
    return { kind: 'blessing', centers: [221, 440, 659], top: 226, names: [...blessings.keys()] };
  }
  if (match(canvas, 'curioHeader', 46, 30, .78) && match(canvas, 'curioSub', 653, 22, .76) &&
      match(canvas, 'discardBanner', 212, 59, .76)) {
    return { kind: 'curio', centers: [221, 440, 659], top: 230, names: curios };
  }
  if (match(canvas, 'strategy', 681, 19, .78)) {
    // During the investment entrance animation the heading and card titles move
    // by different amounts. Only the two calibrated layouts are recognized.
    for (const [heading, title] of [[39, 218], [52, 227]]) {
      if (match(canvas, 'investmentHeader', 320, heading, .75)) {
        return { kind: 'investment', centers: [211, 440, 669], top: title, names: investments };
      }
    }
  }
  return null;
}

function region(canvas, x, y, width, height) {
  return {
    left: Math.round(canvas.left + x * canvas.scale),
    top: Math.round(canvas.top + y * canvas.scale),
    width: Math.round(width * canvas.scale),
    height: Math.round(height * canvas.scale),
  };
}

function readCard(canvas, page, center, index) {
  const id = positions[index];
  const crop = region(canvas, center - 87, page.top - 3, 174, 160);
  const candidate = { id, region: crop };
  if (page.kind === 'blessing') {
    // Path strips can be similar after game-stream compression. Require a
    // margin for both readings and verify that the two winners agree.
    const rank = (keys, left, top, radius) => keys.map(key => ({ key, score: score(canvas, key, left, top, radius) }))
      .sort((a, b) => b.score - a.score);
    // A 2:1 stream shifts the tiny path strip by two pixels after the
    // viewport is cropped. Search vertically without relaxing the margin.
    const paths = rank([...new Set(blessings.values())], center - 42, 368, 3);
    if (paths[0].score < .78 || paths[0].score - paths[1].score < .09) return candidate;
    candidate.path = paths[0].key;
    const names = rank(page.names, center - 83, page.top);
    if (names[0].score >= .68 && names[0].score - names[1].score >= .15 &&
        candidate.path === blessings.get(names[0].key)) candidate.name = names[0].key;
    return candidate;
  }
  const matches = page.names.filter(name => {
    if (!match(canvas, name, center - 83, page.top, .80)) return false;
    return match(canvas, name + '-detail', center - 75, page.top + 21, .75);
  });
  if (matches.length > 1 && page.names === investmentsZh) {
    // Similar emblem offers share the suffix and most of the description.
    // A title alone must not resolve an ambiguous effect (or vice versa).
    const rank = (suffix, left, top) => matches.map(name =>
      ({ name, value:score(canvas, name + suffix, left, top) })).sort((a, b) => b.value - a.value);
    const titles = rank('', center - 83, page.top);
    const effects = rank('-detail', center - 75, page.top + 21);
    if (titles[0].name === effects[0].name && titles[0].value - titles[1].value >= .08 &&
        effects[0].value - effects[1].value >= .08) candidate.name = titles[0].name;
    return candidate;
  }
  if (matches.length !== 1) return candidate;
  const name = matches[0];
  candidate.name = name;
  if (name === snow) {
    if (!match(canvas, 'snowCost', center - 87, 262, .90) ||
        !match(canvas, 'costDigits', center - 57, 277, .94) ||
        !match(canvas, 'gainDigits', center - 83, 304, .94)) return { id, region: crop };
    candidate.obtainCost = 200;
    candidate.discardGain = 500;
  }
  return candidate;
}

// Read-only. Regions are in the original full JPEG pixel space, never click coordinates.
export function inspectStrategyFrame(rgba, sharedCanvas) {
  if (!Number.isSafeInteger(rgba?.width) || !Number.isSafeInteger(rgba.height) ||
      rgba.width < 572 || rgba.height < 322 || rgba.data?.length !== rgba.width * rgba.height * 4) return null;
  const canvas = sharedCanvas ?? makeUniverseCanvas(rgba);
  if (!canvas) return null;
  const page = layout(canvas);
  if (!page) return null;
  const candidates = page.centers.map((center, i) => readCard(canvas, page, center, i));
  const known = candidates.filter(option => option.name);
  const unique = new Set(known.map(option => option.name)).size === known.length;
  const reviewRegions = candidates.filter(option => !option.name || !unique).map(option => option.region);
  return { kind: 'strategy', choiceKind: page.kind, candidates, complete: reviewRegions.length === 0, reviewRegions };
}

// Version, game mode and actual run state must come from the current session.
export function compareStrategyFrame(view, scope, indexEntries) {
  if (view?.kind !== 'strategy' || !view.complete || view.candidates?.length !== 3 ||
      !view.candidates.every(option => option.name) ||
      (view.choiceKind === 'curio' && scope?.state?.windowStep !== 'discard')) {
    return { candidates: [], preferredIds: [], missing: ['请核对本帧候选与当前选择阶段。'] };
  }
  return adviseGameChoice({ ...scope, kind: view.choiceKind, candidates: view.candidates }, indexEntries);
}
