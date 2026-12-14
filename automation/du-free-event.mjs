import { Buffer } from 'node:buffer';
import { scoreUniversePatch } from './universe-room-vision.mjs';
import { cardPrint, sameDuCards } from './du-choice.mjs';
import { ferryLabels } from './du-ferry-labels.mjs';
import { emptyOptions } from './du-dialogue.mjs';

const labels = Object.fromEntries(Object.entries(ferryLabels).map(([id, p]) =>
  [id, { ...p, pixels: Buffer.from(p.pixels, 'base64') }]));
const shifts = [0, -1, 1, -2, 2];

export function inspectFreeEvent(c, state) {
  const hit = (key, min = .82) => ['', 'Alt'].some(s => labels[key + s] && shifts.some(y => shifts.some(x =>
    scoreUniversePatch(c, labels[key + s], x, y) >= min)));
  const all = (...keys) => keys.every(k => hit(k));
  const at = (x, y) => [(c.left + x * c.scale) / c.width, (c.top + y * c.scale) / c.height];
  if (all('enhance', 'already', 'arrow', 'left', 'right')) {
    const noticePrints = [cardPrint(c, 559, 146), cardPrint(c, 559, 225), cardPrint(c, 559, 272)];
    if (!sameDuCards(noticePrints, noticePrints)) return null;
    return { kind: 'dismiss', phase: 'blessingEnhanced', noticePrints, at: at(305, 456) };
  }
  if (state?.autoFreeEvents !== true) return null;
  // Only the free draw following our own fruit-candy choice and receipt.
  // A run that plans to rewrite equations should review the surcharge.
  if (state.fruitDraw === true && state.noRewrite === true && all('drawHead', 'drawLeft', 'drawCentre',
      'drawRight', 'repairEffect', 'boostEffect', 'penalty', 'blockedEffect')) {
    const lit = all('drawLit', 'drawMarker');
    if (!lit && (!hit('drawIdle') || hit('drawMarker'))) return null;
    const cardPrints = [221, 440, 659].map(x => cardPrint(c, x));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    return { kind: 'curio', signature: 'shopping:eye', pick: 'middle', windowDraw: false,
      action: lit ? 'confirm' : 'select', selected: lit ? 'middle' : null,
      at: lit ? at(784, 448) : at(440, 201), cardPrints, candidates: [
        { id: 'left', name: 'Seaflow Chakra Prototype', score: 1 },
        { id: 'middle', name: 'Doomsday Compound Eye — Early Access Version', score: 3 },
        { id: 'right', name: 'Genius Society’s Dangerous Gossip', score: 0, blocked: true },
      ] };
  }
  const cake = all('cakeTitle', 'cakeArt', 'cakeWhere');
  if (!hit('where') && !cake) return null;
  const sailing = all('sailing', 'ship');
  const shop = all('shopTitle', 'shopArt');
  const jim = all('jimHeader', 'jimArt');
  const wax = all('waxHeader', 'waxArt');
  const ocean = all('oceanHeader', 'oceanArt');
  const paint = all('paintHeader', 'paintArt');
  const dance = all('danceHeader', 'purpleArt');
  const dash = all('dashHeader', 'purpleArt');
  const duel = all('duelHeader', 'duelArt');
  const mirror = all('mirrorTitle', 'mirrorArt');
  const bargain = all('bargainTitle', 'duelArt');
  const flea = all('fleaHeader', 'fleaArt');
  const life = all('lifeHead', 'lifeArt') && hit('lifeOne', .86);
  const meal = all('mealTitle', 'mealArt') && hit('mealOne', .86);
  const events = { cake, meal, life, flea, sailing, shopping: shop, jim, wax, ocean, paint, dance, dash, duel, mirror, bargain };
  const found = Object.keys(events).filter(k => events[k]);
  if (found.length !== 1) return null;
  const phase = found[0];
  if ((cake && hit('cakeNews') || meal && hit('mealLine4') || life || flea || mirror || bargain || duel && hit('duelLast') || dash || paint || dance && hit('danceLast')) &&
      hit('select') && (hit('end') || hit('streetEnd')) && !hit('more')) {
    return { kind: 'dialogue', phase, signature: phase + ':options', at: at(724, 340) };
  }
  if (wax && all('waxQuestion', 'select', 'end') && !hit('more')) {
    return { kind: 'dialogue', phase: 'wax', signature: 'wax:options', at: at(724, 340) };
  }
  if (ocean && all('oceanLast', 'select', 'end') && !hit('more')) {
    return { kind: 'dialogue', phase: 'ocean', signature: 'ocean:options', at: at(724, 340) };
  }
  if (jim && all('jimRequest', 'select', 'end') && !hit('more')) {
    return { kind: 'dialogue', phase: 'jim', signature: 'jim:options', at: at(724, 340) };
  }
  if (shop && all('shopFirst', 'shopSecond', 'shopLast') && !hit('more')) {
    return { kind: 'dialogue', phase: 'shopping', signature: 'shopping:glory', at: at(723, 340) };
  }
  if (shop && all('won', 'candy', 'select', 'end') && !hit('more')) {
    return { kind: 'dialogue', phase: 'shopping', signature: 'shopping:options', at: at(724, 340) };
  }
  if (sailing && all('start2', 'line2', 'select', 'end') && !hit('more')) {
    return { kind: 'dialogue', phase: 'sailing', signature: 'sailing:options', at: at(724, 340) };
  }
  // Intro and epilogue use the same arrow. Re-read three regions of
  // prose so a fading arrow never causes a double press on the same page.
  // The cursor can sit directly on the continue glyph. In this case
  // verify the exact prose and the cursor over the arrow, with no options.
  const lifeProse = life && ['History', 'Scheme'].some(k =>
    hit('life' + k) && hit('life' + k + 'Arrow', .87));
  const mealProse = meal && (hit('mealPointer', .84) || hit('mealArrow', .86)) &&
    [1, 2, 3, 4].some(i => hit('mealLine' + i));
  const lastCursor = life && all('lifeExile', 'lifeExileArrow') && hit('lifeExilePointer', .88) ? 'life' :
    meal && hit('mealEnd') && hit('mealResultCursor', .87) ? 'meal' : null;
  const cakeProse = cake && (all('cakeNews', 'cakeNext') || all('cakeIssue', 'cakeArrow'));
  if ((hit('more') || lifeProse || mealProse || cakeProse) && emptyOptions(c, lastCursor)) {
    const rows = meal || cake ? [198, 221, 260] : life || flea || duel || mirror || bargain ? [224, 249, 262] :
      wax ? [177, 216, 260] : ocean ? [145, 235, 260] : jim ? [162, 210, 255] :
      dance || paint || dash ? [191, 219, 244] : [105, 150, 225];
    const noticePrints = rows.map(y => cardPrint(c, meal ? 718 : 704, y));
    if (!sameDuCards(noticePrints, noticePrints)) return null;
    return { kind: 'dismiss', phase: 'eventText', signature: phase + ':continue',
      noticePrints, at: at(724, 334) };
  }
  // Three fragment purchases precede a fourth choice below the fold.
  // Leave the scrolled list and any combat decision to the caller.
  if (ocean || paint || dash || bargain) return null;
  if (cake) {
    // Only the middle option earns fragments. The first and last spend them.
    if (!all('cakeBribe', 'cakeFight', 'cakeWin', 'cakeLast') || !hit('cakeAmount', .88)) return null;
    const active = all('cakeOk', 'cakeEdge');
    if (!active && (hit('cakeOk') || hit('cakeEdge') || [175, 285, 381].some(y =>
      [750, 784, 810].some(x => c.gray[y * 880 + x] > 150)))) return null;
    const cardPrints = [117, 219, 324].map(y => cardPrint(c, 708, y));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    return { kind: 'freeEvent', phase, signature: 'cake:fight', pick: 'fight', cardPrints,
      action: active ? 'confirm' : 'select', selected: active ? 'fight' : null,
      at: active ? at(780, 284) : at(690, 235), candidates: [
        { id: 'bribe', name: 'Pay 100 fragments', score: -1, blocked: true },
        { id: 'fight', name: 'Combat for 100 fragments and a Normal Miracle', score: 1 },
        { id: 'bake', name: 'Pay 500 fragments', score: -1, blocked: true },
      ] };
  }
  if (meal) {
    if (!all('mealCurios', 'mealBlessings', 'mealLater') || !hit('mealQuantity', .87) ||
        !hit('mealRange', .86)) return null;
    const active = all('mealOk', 'mealEdge');
    if (!active && (hit('mealOk') || [179, 275, 370].some(y =>
      [751, 783, 813].some(x => c.gray[y * 880 + x] > 150)))) return null;
    const cardPrints = [117, 211, 310].map(y => cardPrint(c, 708, y));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    return { kind: 'freeEvent', phase, signature: 'meal:stew', pick: 'stew', cardPrints,
      action: active ? 'confirm' : 'select', selected: active ? 'stew' : null,
      at: active ? at(782, 275) : at(710, 217), candidates: [
        { id: 'meal', name: 'Xianzhou collab set meal', score: 1 },
        { id: 'stew', name: 'Terrorbird-fruit stew', score: 2 },
        { id: 'later', name: 'Future recommendations', score: 0 },
      ] };
  }
  if (life) {
    if (state.skipOptionalRisks !== true || !all('lifeRisk', 'lifeFix', 'lifeGain') || !hit('lifeCount', .86)) return null;
    const active = all('lifeOk', 'lifeEdge');
    if (!active && (hit('lifeOk') || [239, 339].some(y =>
      [751, 783, 813].some(x => c.gray[y * 880 + x] > 150)))) return null;
    const cardPrints = [162, 198, 270].map(y => cardPrint(c, 708, y));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    return { kind: 'freeEvent', phase, signature: 'life:correct', pick: 'correct', cardPrints,
      action: active ? 'confirm' : 'select', selected: active ? 'correct' : null,
      at: active ? at(782, 339) : at(710, 283), candidates: [
        { id: 'ignore', name: 'Ignore the mistakes', score: 0, blocked: true },
        { id: 'correct', name: 'Perform corrections', score: 1 },
      ] };
  }
  if (duel || mirror || dance) {
    if (duel && (!all('duelName', 'duelGift', 'duelBribe', 'duelHelp') ||
        !hit('duelNumber', .89) || !hit('duelRange', .86))) return null;
    if (mirror && (state.skipOptionalRisks !== true || !all('mirrorLeave', 'mirrorCandle'))) return null;
    if (dance && (state.skipOptionalRisks !== true || !hit('danceCost', .87) ||
        !all('dancePrice', 'danceDecline', 'danceText'))) return null;
    const button = duel ? 'duelConfirm' : phase + 'Ok';
    const edge = phase + 'Edge';
    // The mouse can already be hovering over Refuse. Its white outline
    // is distinct from the golden selection with a lit Confirm button.
    const gold = [279, 294, 308].every(y => [610, 611, 612].some(x => {
      const i = (880 * y + x) * 3;
      return c.rgb[i] > 88 && c.rgb[i] > c.rgb[i + 2] + 35;
    }));
    const selectedEdge = hit(edge) && (!dance || gold);
    const active = hit(button) && selectedEdge;
    const ys = duel ? [158, 270, 410] : [235, 317];
    if (!active && (hit(button) || selectedEdge || ys.some(y =>
      [751, 783, 813].some(x => c.gray[y * 880 + x] > 150)))) return null;
    const cardPrints = (duel ? [95, 211, 337] : [161, 181, 260]).map(y => cardPrint(c, 708, y));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    const pick = duel ? 'fair' : 'leave';
    return { kind: 'freeEvent', phase, signature: phase + ':' + pick, pick,
      action: active ? 'confirm' : 'select', selected: active ? pick : null, cardPrints,
      at: active ? at(783, duel ? 158 : 317) : at(710, duel ? 114 : 284),
      candidates: duel ? [
        { id: 'fair', name: 'Fair duel', score: 2 },
        { id: 'bribe', name: 'Extra enemy help', score: -1, blocked: true },
        { id: 'help', name: 'Super-strong enemy help', score: -1, blocked: true },
      ] : dance ? [
        { id: 'pay', name: 'Tell fortune', score: 0, blocked: true },
        { id: 'leave', name: 'Refuse invitation', score: 1 },
      ] : [
        { id: 'candle', name: 'Light the first candle', score: 0, blocked: true },
        { id: 'leave', name: 'Leave without a wish', score: 1 },
      ] };
  }
  if (wax) {
    if (!hit('waxPrayer', .80) || !all('waxOffer', 'waxLater') || !hit('waxCount', .88)) return null;
    const active = all('waxLit', 'waxLine');
    if (!active && (hit('waxLit') || hit('waxLine') || [220, 331].some(y =>
      [754, 783, 813].some(x => c.gray[y * 880 + x] > 150)))) return null;
    const cardPrints = [157, 251, 275].map(y => cardPrint(c, 708, y));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    return { kind: 'freeEvent', phase: 'wax', signature: 'wax:prayer', pick: 'prayer',
      action: active ? 'confirm' : 'select', selected: active ? 'prayer' : null,
      at: active ? at(783, 221) : at(710, 183), cardPrints, candidates: [
        { id: 'prayer', name: 'Sealing Wax Prayer', score: 2 },
        { id: 'discussion', name: 'Sealing Wax Discussion', score: 1 },
      ] };
  }
  if (jim) {
    if (!all('jimOffer', 'jimGift', 'jimMoney', 'jimHp') || !hit('jimFree', .88)) return null;
    const active = all('jimOk', 'jimFrame');
    if (!active && (hit('jimOk') || hit('jimFrame') || [173, 254, 382].some(y =>
      [751, 784, 810].some(x => c.gray[y * 880 + x] > 150)))) return null;
    const cardPrints = [109, 207, 299].map(y => cardPrint(c, 708, y));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    return { kind: 'freeEvent', phase: 'jim', signature: 'jim:collection', pick: 'collection',
      action: active ? 'confirm' : 'select', selected: active ? 'collection' : null,
      at: active ? at(783, 173) : at(710, 139), cardPrints, candidates: [
        { id: 'collection', name: 'Jim Hulk’s collection', score: 2 },
        { id: 'walk', name: '150 Cosmic Fragments', score: 1 },
        { id: 'repair', name: 'Pay half of current HP', score: -1, blocked: true },
      ] };
  }
  if (shop) {
    if (!all('negative', 'fruit', 'negativeCount') || !hit('threeHundred', .88)) return null;
    const active = all('fruitConfirm', 'fruitActive');
    if (!active && (hit('fruitConfirm') || hit('fruitActive') || c.gray[225 * 880 + 755] > 150)) return null;
    const cardPrints = [154, 255, 275].map(y => cardPrint(c, 706, y));
    if (!sameDuCards(cardPrints, cardPrints)) return null;
    return { kind: 'freeEvent', phase: 'shopping', signature: 'shopping:fruit', pick: 'fruit',
      action: active ? 'confirm' : 'select', selected: active ? 'fruit' : null,
      at: active ? at(784, 335) : at(716, 278), cardPrints, candidates: [
        { id: 'gummy', name: 'Gummy candies', score: -1, blocked: true },
        { id: 'fruit', name: 'Fruit candies', score: 1 },
      ] };
  }
  // Never use the five-reward path if the quantity or the alternative
  // outcomes changed. The opt-in only covers these three free options.
  if (!all('build', 'effect', 'delay', 'random') || !hit('five', .88) || !hit('range', .87)) return null;
  const active = all('lit', 'line', 'opt');
  if (!active && (hit('lit') || hit('opt') || [165, 280, 395].some(y =>
    [749, 781, 820].some(x => c.gray[y * 880 + x] > 150)))) return null;
  const cardPrints = [104, 198, 326].map(y => cardPrint(c, 706, y));
  if (!sameDuCards(cardPrints, cardPrints)) return null;
  return { kind: 'freeEvent', phase: 'sailing', signature: 'sailing:five', pick: 'build',
    action: active ? 'confirm' : 'select', selected: active ? 'build' : null,
    at: active ? at(786, 166) : at(710, 128), cardPrints, candidates: [
      { id: 'build', name: 'Build a ship', score: 5 },
      { id: 'delay', name: 'Perhaps not yet', score: 0 },
      { id: 'borrow', name: 'Borrow the ferryman’s ship', score: 0 },
    ] };
}
