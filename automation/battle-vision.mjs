import { Buffer } from 'node:buffer';
import { battleTemplates, shopLabels, shopPrices, shopPortraits, bankStrokes } from './battle-templates.mjs';
import { readCurrencyShopCoins, readCurrencyBoardCoins } from './currency-coins.mjs';
import { currencyPlacementWarnings, readCurrencySlots, bindSelectedUnit } from './currency-placement.mjs';
import { bindCurrencyGearBoard, captureCurrencyTracking } from './currency-gear.mjs';
import { readCurrencyDrops } from './currency-rewards.mjs';

function preparePatch(patch,height=patch.height) {
  const pixels = Buffer.from(patch.pixels, 'base64').subarray(0,patch.width*height);
  const mean = pixels.reduce((sum, value) => sum + value, 0) / pixels.length;
  const centered = Float32Array.from(pixels, value => value - mean);
  const energy = centered.reduce((sum, value) => sum + value * value, 0);
  return {...patch,height,centered,mean,energy};
}
const templates=Object.fromEntries(Object.entries(battleTemplates).map(([name,p])=>[name,preparePatch(p)]));
// The top edge of the XP fill moves across both the level and its label.
const xpHeaderZh={...preparePatch(battleTemplates.cwBuyXpZh,14),maxMeanError:112};

// Remove the horizontal XP fill from the glyph comparison. Its moving
// highlight can otherwise make a six look more like a pale eight.
function horizontalStrokes(patch) {
  const {width}=patch,centered=patch.centered.slice();
  for(let i=0;i<centered.length;i+=width){
    let sum=0;
    for(let x=0;x<width;x++)sum+=centered[i+x];
    for(let x=0;x<width;x++)centered[i+x]-=sum/width;
  }
  const energy=centered.reduce((sum,v)=>sum+v*v,0);
  return {...patch,centered,energy,byRow:true,maxMeanError:115};
}
const xpStrokesZh=horizontalStrokes(xpHeaderZh);
const levelDigits=[3,4,5,6,7,8,9];
const levelShapes=levelDigits.map(capacity=>({capacity,
  patches:['En','Zh','PaleEn'].map(s=>templates['cwLevel'+capacity+s]).filter(Boolean).map(horizontalStrokes)
}));
const upperShapes=levelShapes.map(({capacity,patches})=>({capacity,
  patches:patches.map(p=>horizontalStrokes(preparePatch(p,16)))
}));

function rankLevelShapes(view,shapes) {
  return shapes.map(({capacity,patches})=>({
    capacity,score:Math.max(...patches.map(p=>matchScore(view,p,2)))
  })).sort((a,b)=>b.score-a.score);
}

function luma(data, i) {
  return (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) / 256;
}

// Use only the fixed name and price strips. In particular, never learn a
// player's custom display name from the Trailblazer card.
const shopNames = Object.entries(shopLabels).filter(([,entry])=>entry[1]).map(([name, [cost, encoded]]) =>
  ({ name, cost, pixels: Buffer.from(encoded, 'base64') }));
const priceDigits = shopPrices.map((encoded, i) =>
  ({ cost: i + 1, pixels: Buffer.from(encoded, 'base64') }));

function readShopStrip({ data, scale, left, top, stride }, slot, x, width) {
  const out = new Uint8Array(width * 14);
  for (let i = 0; i < out.length; i++) {
    const px = left + (x + slot * 123.1 + i % width + .5) * scale - .5;
    const py = top + (132.5 + Math.floor(i / width) + .5) * scale - .5;
    const ix = Math.floor(px), iy = Math.floor(py);
    const off = stride * iy + ix * 4, fx = px - ix, fy = py - iy;
    const above = luma(data, off) * (1 - fx) + luma(data, off + 4) * fx;
    const below = luma(data, off + stride) * (1 - fx) + luma(data, off + stride + 4) * fx;
    out[i] = Math.round(above * (1 - fy) + below * fy);
  }
  return out;
}

function stripScore(strip, pixels) {
  let s = 0, t = 0, ss = 0, tt = 0, st = 0;
  const n = strip.length;
  for (let i = 0; i < n; i++) {
    const a = strip[i], b = pixels[i];
    s += a; t += b; ss += a * a; tt += b * b; st += a * b;
  }
  const variance = ss - s * s / n;
  const energy = tt - t * t / n;
  if (variance < energy * .25 || Math.abs(s - t) > n * 45) return -1;
  return (st - s * t / n) / Math.sqrt(variance * energy);
}

function shopMatch(view, slot, x, width, library, minimum, margin, strongPrice = false) {
  // Columns fall between sampled pixels at some widths. Compare the best
  // alignment per distinct label before checking the runner-up.
  const strips = [0, -.38, .38].map(dx => readShopStrip(view, slot, x + dx, width));
  let best = -1, runner = -1, match;
  for (const entry of library) {
    const score = Math.max(...strips.map(strip => stripScore(strip, entry.pixels)));
    if (score > best) {
      runner = best;
      best = score;
      match = entry;
    } else if (score > runner) runner = score;
  }
  // Gold labels lose contrast. Only use the lower bound on an unambiguous
  // name and an independently strong price. Both must still agree on cost.
  if (best >= minimum && best - runner >= margin ||
      strongPrice && best >= .82 && best - runner >= .22) return {...match, score:best};
  return null;
}

// Compare local brightness changes inside the shop portrait, clear of
// star effects, corner badges, translated names and bond text.
function shopSignature({ data, scale, left, top, stride }, slot) {
  const light = [];
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 10; col++) {
      let sum = 0;
      for (const dy of [-2,-1,0,1,2]) for (const dx of [-3,-2,-1,0,1,2,3]) {
        const x = left + (177 + 123.1*slot + col*8 + dx) * scale - .5;
        const y = top + (45.5 + row*5.5 + dy) * scale - .5;
        const X = Math.floor(x), Y = Math.floor(y), rx = x-X, ry = y-Y;
        const i = stride*Y + X*4;
        sum += (1-ry)*((1-rx)*luma(data,i)+rx*luma(data,i+4)) +
          ry*((1-rx)*luma(data,i+stride)+rx*luma(data,i+stride+4));
      }
      light.push(sum);
    }
  }
  const bits = new Uint8Array(16);
  let n = 0;
  for (let i=0; i<light.length; i++) {
    for (const j of [i%10===9 ? -1 : i+1, i+10]) {
      if (j < 0 || j >= light.length) continue;
      if (light[i] > light[j]) bits[n>>3] |= 1<<(n%8);
      n++;
    }
  }
  return bits;
}

function shopDistance(a,b) {
  let errors = 0;
  for (let i=0; i<a.length; i++) {
    for (let x=a[i]^b[i]; x; x &= x-1) errors++;
  }
  return errors;
}

// Upgrade markers and glow change portrait contrast. Pool variants per
// character before taking the runner-up. Price stays an independent check.
const variants = new Map([
  ['镜流', 'becc11b02e887f5e7df732b147e10f07'],
  ['桂乃芬', '2f7e1e752769d75f875a09fe0fe61d03'],
  ['飞霄', '2e6424746f80e34b754e303553fd1b07'],
]);
const portraits = Object.entries(shopPortraits).map(([name, code]) =>
  ({ name, signature:Buffer.from(code, 'hex'), cost:shopLabels[name][0],
    alternate:variants.has(name) ? Buffer.from(variants.get(name),'hex') : undefined }));

// Rank the entire roster before checking price. A mismatched price must
// reject the card even if some less similar portrait would cost that amount.
export function matchCurrencyPortrait(signature, price) {
  if (!(signature instanceof Uint8Array) || signature.length !== 16) return;
  let best = Infinity, second = Infinity, unit;
  for (const entry of portraits) {
    const distance = Math.min(shopDistance(signature, entry.signature),
      entry.alternate ? shopDistance(signature,entry.alternate) : Infinity);
    if (distance < best) {
      second = best; best = distance; unit = entry;
    } else if (distance < second) second = distance;
  }
  if (best <= 20 && second - best >= 10 && unit?.cost === price) return unit.name;
}

function inspectEnglishShop(view) {
  const offers = [], unresolved = [], soldOut = [];
  for (let slot = 0; slot < 5; slot++) {
    // In the two observed cloud layouts the labels spread out differently.
    // Require independent evidence for a price and reject competing reads.
    const reads = [.34*slot, -.38+.10*slot, -.19+.22*slot].map(dx => {
      const aligned={...view,left:view.left+dx*view.scale};
      const price=shopMatch(aligned,slot,265.5,11,priceDigits,.90,.08);
      if (!price) return;
      const name=matchCurrencyPortrait(shopSignature(aligned,slot),price.cost);
      return {name, cost:price.cost};
    }).filter(Boolean);
    const id = 's' + (slot + 1);
    const hit = reads.find(x=>x.name);
    if (hit && reads.every(r=>r.cost===hit.cost && (!r.name||r.name===hit.name))) {
      offers.push({id,...hit});
    } else if (!reads.length && matches(view, {...templates.cwStoreEmptyEn, maxMeanError:12,
        x:templates.cwStoreEmptyEn.x+123.4*slot}, .78, 2)) soldOut.push(id);
    else unresolved.push(id);
  }
  return { readOnly:true, language:'en', complete:!unresolved.length, offers, unresolved, soldOut };
}

function inspectShop(view) {
  const offers = [], unresolved = [], soldOut = [];
  for (let slot = 0; slot < 5; slot++) {
    const price = shopMatch(view, slot, 265.5, 11, priceDigits, .90, .08);
    const unit = price && shopMatch(view, slot, 173.9, 69, shopNames, .85, .06, price.score >= .94);
    const id = 's' + (slot + 1);
    const portrait=price && !unit && matchCurrencyPortrait(shopSignature(view,slot),price.cost);
    if (unit && unit.cost === price.cost) offers.push({ id, name: unit.name, cost: price.cost });
    else if (portrait && price.score>=.94) offers.push({id,name:portrait,cost:price.cost});
    // Current Chinese clients use the same narrow, dark empty card as
    // the English shelf. A missing digit alone never establishes a sale.
    else if (!price && (matches(view, {
      ...templates.cwSoldOut, x:templates.cwSoldOut.x + 123.1 * slot,
    }, .88, 2) || matches(view, {...templates.cwStoreEmptyEn, maxMeanError:12,
      x:templates.cwStoreEmptyEn.x + 123.1 * slot}, .78, 2))) soldOut.push(id);
    else unresolved.push(id);
  }
  return { readOnly: true, complete: !unresolved.length, offers, unresolved, soldOut };
}

// Sample only the required HUD patches. A full 16:9 frame need not be
// allocated or rescaled between two consecutive battle observations.
function matches(view, patch, minimum, xRadius = 3, yOffsets = [0, -1, 1]) {
  return matchScore(view,patch,xRadius,yOffsets,minimum)>minimum;
}

function matchScore(view, patch, xRadius, yOffsets=[0,-1,1], early=1) {
  let best=-1;
  const { data, scale, left, top, stride } = view;
  const { x, y, step, width, height, centered, energy, mean } = patch;
  const count = width * height;
  const pitch = step * scale;
  for (const dy of yOffsets) {
    for (let dx = -xRadius; dx <= xRadius; dx++) {
      const x0 = left + (x + dx + 0.5) * scale - 0.5;
      const y0 = top + (y + dy + 0.5) * scale - 0.5;
      let sum = 0, square = 0, product = 0, rowMeans = 0;
      for (let row = 0, k = 0; row < height; row++) {
        const previous = sum;
        const py = y0 + row * pitch;
        const iy = Math.floor(py);
        const fy = py - iy;
        for (let col = 0; col < width; col++, k++) {
          const px = x0 + col * pitch;
          const ix = Math.floor(px);
          const fx = px - ix;
          const i = stride * iy + 4 * ix;
          const upper = luma(data, i) * (1 - fx) + luma(data, i + 4) * fx;
          const lower = luma(data, i + stride) * (1 - fx) + luma(data, i + stride + 4) * fx;
          const value = upper * (1 - fy) + lower * fy;
          product += value * centered[k];
          sum += value;
          square += value * value;
        }
        if (patch.byRow) rowMeans += (sum-previous)*(sum-previous)/width;
      }
      const variance = square - (patch.byRow ? rowMeans : sum * sum / count);
      if (Math.abs(sum / count - mean) < (patch.maxMeanError ?? 58) && variance > energy * 0.23) {
        best=Math.max(best,product/Math.sqrt(energy*variance));
        if (best>early) return best;
      }
    }
  }
  return best;
}

// Cloud scaling can place lower Currency Wars controls two reference pixels lower.
const currencyOffsets = [0, -1, 1, 2];
const resultOffsets = [0, -1, 1, 2, 3];
const exitLabel = { ...templates.exit, maxMeanError: 30 };
// The same victory text sits on a darker background than in Currency Wars.
// A double-drop notice moves both the heading and conversion row upwards.
const relicLayouts = [0, -18].map(shift => ({
  title: { ...templates.completed, y: templates.completed.y + 9 + shift, mean: templates.completed.mean - 60 },
  conversion: { ...templates.conversion, y: templates.conversion.y + shift },
}));

function relicVictory(view) {
  if (matches(view, { ...templates.exitZh, maxMeanError: 30 }, .82, 3, resultOffsets) &&
      matches(view, templates.repeatZh, .80, 5, resultOffsets) &&
      matches(view, templates.lineupZh, .78, 4, resultOffsets) &&
      matches(view, templates.relicSettingsZh, .78, 12, resultOffsets)) {
    return [0, -18].some(shift =>
      matches(view, { ...templates.victoryZh, y: templates.victoryZh.y + shift }, .84, 3, resultOffsets) &&
      matches(view, { ...templates.conversionZh, y: templates.conversionZh.y + shift }, .78, 8, resultOffsets));
  }
  // Planar results also show Relic Settings but lack Change Lineup. Calyx
  // victories have Change Lineup but lack the relic header and conversion row.
  if (!matches(view, exitLabel, 0.76, 3, resultOffsets) ||
      !matches(view, templates.repeat, 0.77, 5, resultOffsets) ||
      !matches(view, templates.changeLineup, 0.74, 4, resultOffsets) ||
      !matches(view, templates.relicSettings, 0.77, 20, resultOffsets)) return false;
  return relicLayouts.some(layout => matches(view, layout.title, 0.83, 3, resultOffsets) &&
    matches(view, layout.conversion, 0.74, 8, resultOffsets));
}

// The Beast Garden panel leaves Battle and the bench visible. Match the
// mint header and green footer in the centered 880 x 495 game area.
function chimeraPanel({ data, scale, left, top, stride }) {
  function green(x, y, min) {
    const i = stride * Math.round(top + y * scale) + 4 * Math.round(left + x * scale);
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    return g > min && g - r > 32 && g > b && b - r > 20;
  }
  return [425, 528, 601].filter(x => green(x, 35, 155)).length >= 2 &&
    [420, 477, 550].some(x => green(x, 215, 85));
}

// Read-only handoff for the red enemy banner over a blurred board.
function bossPreview({ data, scale, left, top, stride }) {
  function patch(x, y, red) {
    const i = stride * Math.round(top + y * scale) + 4 * Math.round(left + x * scale);
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    return red ? r > 70 && r > 2 * g && r > 1.8 * b : Math.max(r, g, b) < 55 && b > g;
  }
  return patch(410, 175, true) && patch(410, 205, true) && patch(410, 218, true) &&
    patch(70, 180, true) && patch(95, 240, true) && patch(410, 226) && patch(700, 182) &&
    patch(680, 275) && patch(620, 210);
}

// Only identify the transition for visual review. Neither the plane badge
// nor the route below it authorizes a click or proves a victory.
function currencyPlane({ data, scale, left, top, stride }) {
  function color(x, y, gold) {
    const i = stride * Math.round(top + y * scale) + 4 * Math.round(left + x * scale);
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    return gold ? r > 190 && g > 140 && b < 150 && r - b > 75 : b > r + 18 && b > g + 16 && r < 100;
  }
  if (![200, 240, 414, 470, 645].every(x => color(x, 291, false) && color(x, 407, false))) return;
  if (color(414, 188, true) && color(440, 188, true) && color(470, 225, true) && color(645, 225, false)) return 2;
  if (color(663, 188, true) && color(693, 188, true) && color(645, 225, true) && color(414, 225, false)) return 3;
}

function goldAutoIndicator({ data, scale, left, top, stride }) {
  let gold = 0;
  for (let y = 16; y < 28; y++) {
    const row = stride * Math.floor(top + (y + 0.5) * scale);
    for (let x = 799; x < 819; x++) {
      const i = row + 4 * Math.floor(left + (x + 0.5) * scale);
      if (data[i] > 155 && data[i + 1] > 128 && data[i] - data[i + 2] > 25) gold++;
    }
  }
  return gold >= 32;
}

// Labels only. A similar gold background or a single generic "next" button
// must not be enough to leave the current screen.
function indexTitle({data,stride,left,top,scale}, code) {
  const x = code==='b'?272:code==='g'?656:607;
  const y = code==='b'?69:code==='u'||code==='g'?54:55;
  const bits = Buffer.alloc(64);
  // Pool the strokes in the label only. Exclude portraits, counters, stats,
  // and the region containing any custom player name from the public set.
  for (let j=0;j<8;j++) for (let i=0;i<64;i++) {
    const ix = Math.round(left + (x+i*2+.65)*880/832*scale-1);
    const iy = Math.round(top + (y+j*2+.65)*880/832*scale-1);
    const k=iy*stride+ix*4;
    const value=(luma(data,k)+luma(data,k+4)+luma(data,k+stride)+luma(data,k+stride+4))*.25;
    if (value>=154) bits[i]|=1<<j;
  }
  return bits;
}

const banks = [
  ['u','Unit','Units','lineup-character'], ['g','Item','Items','currency-equipment'],
  ['i','Policy','Policies','investment'], ['e','Env','Envs','investment-environment'],
  ['p','Plot','Plots','plot-armor'], ['b','Bond','Bonds','bond'],
];
const titleSamples = bankStrokes.map(([code,name,bytes])=>({code,name,bits:Buffer.from(bytes,'base64')}));
const bitCount = Uint8Array.from({length:256},(_,i)=>i.toString(2).replaceAll('0','').length);

function indexPage(view,has) {
  if (!has('cwIndexBack',.77)) return null;
  const seen={kind:'currencyIndex',family:'currency',readOnly:true};
  if (has('cwIndexHead') && has('cwIndexGear') && has('cwIndexPlan')) return {...seen,category:'overview'};
  for (const [code,label,anchor,category] of banks) {
    if (!has('cwIndex'+label,.82,1) || !has('cwIndex'+anchor,.80,1)) continue;
    const bits=indexTitle(view,code);
    let best=0,runner=0,name;
    for (const sample of titleSamples) {
      if (code!==sample.code) continue;
      let common=0,total=0;
      for(let i=0;i<bits.length;i++) {
        common+=bitCount[bits[i]&sample.bits[i]];
        total+=bitCount[bits[i]]+bitCount[sample.bits[i]];
      }
      const score=2*common/(total||1);
      if (score>best) { runner=best; best=score; name=sample.name; }
      else if(score>runner) runner=score;
    }
    const known=best>=.82 && best-runner>=.055;
    return {...seen,category,name:known?name:null};
  }
  return null;
}

// Standard rank play can show an unclickable Battle Rating animation
// followed by a separate Rank Increased panel. Its Next button is lower
// than the identically named control on the lineup report.
function englishFinale(view, has) {
  const page = (phase, y) => ({ kind:'currencyResult', family:'currency', phase, language:'en',
    exit:[Math.round(view.left + 440 * view.scale), Math.round(view.top + y * view.scale)] });
  if (has('cwSettleEn') && has('cwProgressEn') && has('cwBossEn', .8, 4) && has('cwWinEn')) {
    return page('victory', 411);
  }
  if (has('cwNextRankEn', .82) && has('cwIncreasedEn') && has('cwRankFrameEn')) {
    return page('rating', 435);
  }
  // Ordinary wins put Current Rank beside Battle Rating. Verify both
  // headings before using the higher Next shared with the lineup report.
  // The centred HP label moves when the remaining HP has two digits.
  // During the slide, the grade moves before Current Rank and Next appear.
  if (has('cwWonEn') && has('cwRatingHpEn', .72, 4)) {
    if (has('cwPageEn', .82) && has('cwCurrentEn') && has('cwLeftRatingEn')) {
      return page('rating', 411);
    }
    if (!has('cwPageEn', .70)) {
      return { kind:'currencyNotice', family:'currency', phase:'promotion', language:'en' };
    }
  }
  // At a rank gate the lineup heading changes to "Trigger Ascension Match".
  // The same words on the rating page sit lower and never identify a lineup.
  if (has('cwPageEn', .82) && has('cwLineupEn') && has('cwBondsEn') &&
      (has('cwTeamWinEn') || has('cwVictoryEn') || has('cwTriggerEn', .82))) {
    return page('team', 413);
  }
  // The three headings shift left by 4–5 px on the ordinary win report.
  if (has('cwBackEn') && has('cwEconomyEn', .78, 5) && has('cwValueEn', .78, 5) && has('cwHpEn', .78, 5)) {
    return page('damage', 413);
  }
  if (has('cwHomeEn') && has('cwBookEn') && has('cwStartEn')) return { kind:'currencyHub', language:'en' };
}

function currencyPage(view) {
  const has = (key, min = .78, radius = 2) => matches(view, templates[key], min, radius, [0, -1, 1, -2, 2]);
  const bank = indexPage(view,has);
  if (bank) return bank;
  const page = phase => ({ kind: 'currencyResult', family: 'currency', phase });
  // In standard play the HP tooltip and extra-life indicator shift this
  // centered phrase left. Keep the other four labels fixed.
  if (has('cwContinue') && has('cwCoins') && has('cwStats') &&
      (has('cwHealth') || matches(view, { ...templates.cwHealth, x:templates.cwHealth.x - 10 }, .78, 5))) {
    if (has('cwPartial')) return { kind: 'currencyNotice', family: 'currency', phase: 'incomplete' };
    if (has('cwWin')) return { kind: 'battleResult', family: 'currency', victory: true, finalNode: false };
  }
  if (has('cwSettle') && has('cwProgress') && has('cwBoss') && has('cwWin')) return page('victory');
  // The HP animation precedes the results table. Its plain text prompt is
  // not a button. Do not authorize Continue, Settle or a blank-space click.
  if ((has('cwTapContinueZh',.82) || has('cwTapBrightZh',.82)) &&
      (has('cwWin',.83) || has('cwPartial',.83))) {
    return {kind:'currencyNotice',family:'currency',phase:'outcome-animation',language:'zh',readOnly:true};
  }
  if (has('cwWon')) {
    const promotion = has('cwRankRating') && has('cwRankTitle');
    if (has('cwNext') && (has('cwRating') || promotion)) return page('rating');
    // The badge can animate for several seconds before Next exists.
    if (promotion) return { kind:'currencyNotice', family:'currency', phase:'promotion' };
  }
  // The extra reward/opponent tabs on the standard report move only
  // the win heading up one line. Keep the page button and table fixed.
  if (has('cwPage') && has('cwLineup') && has('cwBonds') &&
      (has('cwTeamWin') || matches(view, { ...templates.cwTeamWin, y:templates.cwTeamWin.y - 10 }, .78, 2, [0,-1,1,-2,2]))) {
    return page('team');
  }
  if (has('cwBack') && has('cwEconomy') && has('cwValue') && has('cwHp')) return page('damage');
  const english = englishFinale(view, has);
  if (english) return english;
  if (has('cwHubMenu') && has('cwHub') && has('cwHome')) return { kind:'currencyHub' };
  if (has('cwDamage', .74) && has('cwBondsTab', .74) && has('cwProgressIcon', .74)) {
    return { kind:'currencyBattle', family:'currency' };
  }
  const notice = phase => ({ kind: 'currencyNotice', family:'currency', phase });
  if (has('cwWarning') && has('cwWarningIcon') && has('cwAcknowledge')) return notice('boss');
  if (has('cwSupply') && has('cwSupplyBack') && has('cwDetail') && has('cwChoiceCount')) return notice('supply');
  if (has('cwEncounter') && has('cwReturnPrep') && has('cwEncounterWarning')) return notice('encounter');
  if ((has('cwPlane') || has('cwPlaneThree')) && has('cwPlaneBlank')) return notice('plane');
  if (has('cwEventIntro') && has('cwEventSunday')) return notice('event');
  if (has('cwPlotHeader') && has('cwPlotBack') && has('cwPlotSlot')) return notice('plot-armor');
  if (has('cwShop') && (has('cwDeploy') || has('cwRole'))) {
    const freeRefresh = has('cwFreeRefresh');
    if (freeRefresh || has('cwRefresh')) {
      const shop={...inspectShop(view),freeRefresh};
      if (has('cwStoreHideZh')) {
        shop.language='zh';
        if(freeRefresh)shop.refreshCost=0;
        else if(has('cwStoreTwoEn',.84))shop.refreshCost=2;
      }
      return { kind:'preparation', family:'currency', shopOpen:true, shop,
        ...(!has('cwDeploy') && has('cwRole') ? {alternate:'protagonist'}:{}) };
    }
  }
  if (has('cwBook') && has('cwPhase') && (has('cwDeploy') || has('cwPurchase') || has('cwRole'))) {
    if (chimeraPanel(view)) return { kind: 'choice', family: 'currency', choiceKind: 'chimera' };
    const closed=(has('cwDeploy') || has('cwRole')) && has('cwStoreClosedZh') && !has('cwStoreHideZh');
    return { kind: 'preparation', family: 'currency', guideAvailable: true,
      ...(closed ? {shopOpen:false,language:'zh'}:{}),
      ...(!has('cwDeploy') && has('cwRole') ? {alternate:'protagonist'}:{}) };
  }
  if (has('cwGuideMenu') && has('cwGuideTab') && has('cwGuideBtn')) return { kind:'currencyGuide', phase:'list' };
  if (has('cwGuideDetail') && has('cwPlanTeam') && has('cwPlanNotes')) {
    return { kind:'currencyGuide', phase:'details', applied:has('cwApplied') ? true : has('cwApply') ? false : null };
  }
}

function readCurrencyLevel(view,deployed,zh=false) {
  if(matches(view,templates.cwLevel10En,.83) &&
      matches(view,zh?templates.cwPurchase:templates.cwMaxLevelEn,.81))
    return {readOnly:true,capacity:10};
  // A bright progress bar is only a candidate when both the header and
  // the four-coin price are separately legible. Keep all digit competitors.
  const header=zh && matches(view,templates.cwBuyXpZh,.84);
  const strokes=zh && matchScore(view,xpStrokesZh,2);
  const bright=zh && (matches(view,xpHeaderZh,.91,2) || strokes>.92) &&
    [templates.cwXpLightEn,templates.cwXpPaleEn].some(p=>matches(view,p,.91,2));
  // Recompressed previews lose some thin text strokes. Only accept this
  // weaker header with a *stronger* independent quote and level digit.
  const compressed=zh && !header && !bright;
  if(zh?compressed && !(strokes>.82 &&
      [templates.cwXpLightEn,templates.cwXpPaleEn].some(p=>matches(view,p,.92,2))):
    !matches(view,templates.cwExperienceEn,.77) && !matches(view,templates.cwXpButtonEn,.80) &&
    !matches(view,templates.cwXpButtonPaleEn,.83) && !matches(view,templates.cwXpAlternateEn,.83)) return;
  // The 3, 5 and 8 templates can all clear a fixed threshold on the same
  // JPEG. Rank all digits before applying the independent population check.
  // Do not promote a runner-up when the best match is impossible.
  if (zh) {
    const [first,next]=rankLevelShapes(view,levelShapes);
    // An already running XP purchase can obscure the lower part of the
    // digit. This evidence may neither start a purchase nor settle it.
    if(!(bright && header) && strokes>.85 && first.capacity===deployed &&
        first.score>.74 && first.score-next.score>.13 &&
        [templates.cwXpLightEn,templates.cwXpPaleEn].some(p=>matches(view,p,.925,2)) &&
        first.score<=.90) {
      const [top,runner]=rankLevelShapes(view,upperShapes);
      if(top.capacity===first.capacity && top.score>.895 && top.score-runner.score>.15)
        return {readOnly:true,capacity:first.capacity,cost:4,interim:true};
    }
    if(compressed && (first.score<=.92 || first.score-next.score<.14))return;
    const band=bright && header && first.capacity===deployed && first.score>.87 && first.score-next.score>.17;
    if(first.score>.90 || band){
      if(first.score-next.score<.10 || first.capacity<deployed)return;
      return levelQuote(view,first.capacity,zh);
    }
    // A mouse pointer or XP highlight can cover the foot of the digit.
    // The top must independently win against every other digit. A full
    // lineup, the header and a clear price are all required as well.
    if(bright && header && first.capacity===deployed && first.score>.72 && first.score-next.score>.12){
      const [top,runner]=rankLevelShapes(view,upperShapes);
      if(top.capacity===first.capacity && top.score>.90 && top.score-runner.score>.14)
        return levelQuote(view,first.capacity,zh);
    }
  }
  const scores=levelDigits.map(capacity=>{
    const local=zh && templates['cwLevel'+capacity+'Zh'];
    const normal=Math.max(matchScore(view,templates['cwLevel'+capacity+'En'],2),
      local?matchScore(view,local,2):-1);
    const pale=capacity===8?matchScore(view,templates.cwLevel8PaleEn,2):-1;
    const filled=bright?matchScore(view,{...templates['cwLevel'+capacity+'En'],maxMeanError:115},2):-1;
    return {capacity,score:Math.max(normal,pale,filled),valid:normal>.81 || pale>.86 || filled>.89};
  }).sort((a,b)=>b.score-a.score);
  const [best,other]=scores;
  if(!best.valid || best.score-other.score<.055 || best.capacity<deployed) return;
  return levelQuote(view,best.capacity,zh);
}

function levelQuote(view,capacity,zh) {
  const result={readOnly:true,capacity};
  if(['cwXpDarkEn','cwXpLightEn','cwXpPaleEn'].some(id=>matches(view,templates[id],.85,2)) ||
      zh && (matches(view,templates.cwQuoteZh,.9,2) || matches(view,templates.cwQuoteDarkZh,.94,2))) result.cost=4;
  return result;
}

function benchItems(view,slots) {
  const items=[];
  for(let i=0;i<9;i++) {
    if (slots.bench[i]==='.') continue;
    const local=(name,base,threshold)=>matches(view,{...templates[name],
      x:templates[name].x+(i-base)*57.2},threshold,2,[0,-1,1,-4,-5,-6,4,5,6]);
    if(local('cwBoxOpenZh',6,.84) || local('cwBoxGoldOpenZh',0,.84)){
      let diff=0;
      for(let y=396;y<=411;y++)for(let x=-9;x<=9;x++){
        const p=Math.floor(view.top+y*view.scale)*view.stride+4*Math.floor(view.left+(201+57.2*i+x)*view.scale);
        diff+=view.data[p]-view.data[p+2];
      }
      diff/=304;
      const gold=diff>78 && local('cwBoxGoldZh',0,.86);
      const silver=diff<5 && diff>-44 && local('cwBoxSilverZh',6,.86);
      items.push({slot:i+1,kind:gold!==silver?'equipment-box':'activatable'});
      continue;
    }
    const check=(patch,thresh)=>matches(view,{...patch,x:patch.x+(i-2)*57.2},thresh,2,[0,-1,1,-4,-5,-6]);
    if (!check(templates.cwActivateEn,.80)) continue;
    items.push({slot:i+1,kind:check(templates.cwBoxIconEn,.85)?'basic-weapon-box':'activatable'});
  }
  return items;
}

// White selection borders are independent of both portrait colours and the
// sell button. The ninth bench tile can be covered by the detail panel.
function selectedBench({data,stride,left,top,scale},zh=false) {
  const bright=(x,y)=>{
    const offset=Math.floor(top+y*scale)*stride+4*Math.floor(left+x*scale);
    return Math.min(data[offset],data[offset+1],data[offset+2])>174;
  };
  const stripe=(x,y,horizontal,length=21,min=17)=>[-2,-1,0,1,2].some(d=>{
    let n=0;
    for(let i=0;i<length;i++) if(bright(x+(horizontal?2*i:d),y+(horizontal?d:2*i)))n++;
    return n>=min;
  });
  const selected=[];
  for(let k=0;k<8;k++){
    const cx=201+57.2*k;
    // A role badge overlaps the top of the right border on Chinese cards.
    const right=zh?stripe(cx+25,401,false,16,14):stripe(cx+25,388,false);
    if(stripe(cx-25,388,false)&&right&&
        stripe(cx-20,383,true)&&stripe(cx-20,440,true)) selected.push(k+1);
  }
  if(selected.length===1)return selected[0];
}

function equipmentCount(view) {
  const {data,left,top,scale,stride}=view;
  let count=0;
  for(const dx of [-40,0,40]){
    const patch={...templates.cwSellEmptyEn,x:templates.cwSellEmptyEn.x+dx};
    if(matches(view,patch,.79,2))continue;
    // A missing empty-slot match alone is not evidence of an equipped item.
    let sum=0,square=0,n=0;
    for(let y=0;y<patch.height;y+=2)for(let x=0;x<patch.width;x+=2){
      const p=Math.floor(top+(patch.y+y+.5)*scale)*stride+4*Math.floor(left+(patch.x+x+.5)*scale);
      const v=luma(data,p);
      sum+=v;square+=v*v;n++;
    }
    if(sum/n<75 || square/n-(sum/n)**2<25**2)return;
    count++;
  }
  return count;
}

function chineseUnitDetails(view) {
  const result={kind:'currencyUnit',family:'currency',language:'zh',readOnly:true};
  const slot=selectedBench(view,true);
  if(!slot || !matches(view,templates.cwBook,.82) || !matches(view,templates.cwPhase,.83) ||
      !matches(view,templates.cwStoreClosedZh,.82))return result;
  const stars=[templates.cwUnitOneZh,templates.cwUnitTwoZh].map(p=>matchScore(view,p,2));
  const prices=[templates.cwRefund1En,templates.cwRefund2Zh,templates.cwRefund3En,
    templates.cwRefund4En,templates.cwRefund5Zh].map((p,i)=>({refund:i+1,score:matchScore(view,p,1)}))
    .sort((a,b)=>b.score-a.score);
  const lead=prices[0].score-prices[1].score;
  const requiredLead=prices[0].score<.92 ? .09 : .04;
  if(Math.max(...stars)<.91 || Math.abs(stars[0]-stars[1])<.15 ||
      prices[0].score<.91 || lead<requiredLead)return result;
  const equipped=equipmentCount(view);
  if(equipped===undefined)return result;
  result.sale={slot,stars:stars[0]>stars[1]?1:2,refund:prices[0].refund,equipped,emptyEquipment:equipped===0};
  bindSelectedUnit(result.sale,view);
  return result;
}

function unitDetails(view) {
  if(matches(view,templates.cwSellDetailsZh,.88) && matches(view,templates.cwSellWordZh,.85) &&
      matches(view,templates.cwSellPlusEn,.87))return chineseUnitDetails(view);
  if (!matches(view,templates.cwSellDetailsEn,.84) || !matches(view,templates.cwSellWordEn,.83) ||
      !matches(view,templates.cwSellPlusEn,.83)) return;
  const at=(patch,dx,threshold)=>matches(view,{...patch,x:patch.x+dx},threshold,2);
  if (matches(view,templates.cwRecEquipmentEn,.84) && matches(view,templates.cwRecArmorEn,.82)) {
    const options=[];
    for(let n=0;n<3;n++) {
      const synth=at(templates.cwRecSynthesisEn,n*62.6,.84);
      const wear=at(templates.cwRecEquipEn,(n-1)*62.6,.85);
      if(synth!==wear) options.push({slot:n+1,kind:synth?'synthesis':'equip'});
    }
    return {kind:'currencyGear',family:'currency',readOnly:true,options};
  }
  const result={kind:'currencyUnit',family:'currency',readOnly:true};
  const prices=[1,3,4].filter(n=>matches(view,templates['cwRefund'+n+'En'],.92,1));
  const slot=selectedBench(view);
  if (slot && prices.length===1 && matches(view,templates.phase,.80) &&
      matches(view,templates.cwStoreClosedEn,.81) &&
      [-40,0,40].every(dx=>at(templates.cwSellEmptyEn,dx,.79))) {
    result.sale={slot,refund:prices[0],emptyEquipment:true};
    bindSelectedUnit(result.sale,view);
  }
  return result;
}

function inspectPreparation(image, view, page) {
  if (page.shopOpen) {
    if(matches(view,templates.cwStoreUnlocked,.88))page.shop.locked=false;
    const coins = readCurrencyShopCoins(image, page);
    if (coins !== null) page.shop.coins = coins;
  } else if(page.shopOpen===false){
    const rewards=readCurrencyDrops(image,page);
    if(rewards)page.rewards=rewards;
    const coins=readCurrencyBoardCoins(image,page);
    if(coins!==null)page.boardCoins=coins;
  }
  const warnings = currencyPlacementWarnings(view, page.shopOpen);
  if (warnings.length) page.placement = { readOnly:true, warnings };
  const slots = readCurrencySlots(view, page.shopOpen);
  if (slots) {
    page.slots = slots;
    const items=benchItems(view,slots);
    if(items.length)page.benchItems=items;
    if (page.shopOpen===false) bindCurrencyGearBoard(slots,view);
    const level=readCurrencyLevel(view,slots.deployed,(page.shop?.language??page.language)==='zh');
    if(level?.interim) page.xpProgress=level;
    else if(level) page.level=level;
  }
  return page;
}

// Read-only evidence. Missing controls during an animation, dim overlays,
// and a colorless auto icon are all inconclusive. Callers separately verify
// login and blockers before waiting, and recheck after every short interval.
export function inspectBattleFrame(image) {
  const { data, width, height } = image ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      data?.length !== width * height * 4) return null;
  const scale = Math.min(width / 880, height / 495);
  if (scale < 0.75) return null;
  const view = { data, scale, stride: width * 4, left: (width - 880 * scale) / 2, top: (height - 495 * scale) / 2 };
  // The highlighted side of the gold bow tie alternates during its animation.
  if (goldAutoIndicator(view) &&
      (matches(view, templates.auto, 0.77, 4) || matches(view, templates.autoLeft, 0.77, 4)) &&
      (matches(view, templates.pause, 0.78, 4) || matches(view, templates.speed, 0.78, 4))) {
    return { kind: 'battle', autoBattle: true };
  }
  const hasBattle = matches(view, templates.battle, 0.75, 3, currencyOffsets);
  if(matches(view,templates.cwBoxTitleZh,.85) && matches(view,templates.cwBoxChoicesZh,.84))
    return {kind:'currencyBox',family:'currency',readOnly:true,item:'equipment-box'};
  if (matches(view,templates.cwBasicWeaponEn,.84) && matches(view,templates.cwSelectOneEn,.85)) {
    return {kind:'currencyBox',family:'currency',readOnly:true,item:'basic-weapon-box'};
  }
  if (!hasBattle) {
    const details=unitDetails(view);
    if (details) return details;
  }
  if (!hasBattle && matches(view,templates.cwTrackingTitleEn,.84) &&
      matches(view,templates.cwTrackingActiveEn,.83) && matches(view,templates.cwTrackingRowEn,.80)) {
    return {kind:'currencyTracking', family:'currency', tracking:captureCurrencyTracking(view)};
  }
  const canSkip = !hasBattle && matches(view,templates.cwSkipArrowEn,.83) &&
    matches(view,templates.cwSkipWordEn,.84);
  const alternate = canSkip ? {alternate:'skip'} : {};
  // The open English shop covers the usual preparation label. Its header,
  // refresh button and Hide label must all be visible on the same board.
  const english = (hasBattle || canSkip) && matches(view, templates.cwStoreTitleEn, .80) &&
    matches(view, templates.cwStoreHideEn, .80);
  const free = english && matches(view, templates.cwStoreFreeRefreshEn, .80);
  if (english && (free || matches(view, templates.cwStoreRefreshEn, .80))) {
    if (chimeraPanel(view)) return { kind: 'choice', family: 'currency', choiceKind: 'chimera' };
    const result = { kind: 'preparation', family: 'currency', shopOpen: true, ...alternate,
      shop: inspectEnglishShop(view) };
    if (free) {
      result.shop.freeRefresh = true;
      result.shop.refreshCost = 0;
    } else if (matches(view, templates.cwStoreTwoEn, .83)) result.shop.refreshCost = 2;
    return inspectPreparation(image, view, result);
  }
  if ((hasBattle || canSkip) && (matches(view, templates.bench, 0.73, 3, currencyOffsets) || matches(view, templates.phase, 0.80))) {
    if (chimeraPanel(view)) return { kind: 'choice', family: 'currency', choiceKind: 'chimera' };
    // Loot and store cards overlap. Only a visible Store button and the
    // unobstructed phase header can positively establish a closed store.
    const closed = !english && matches(view, templates.cwStoreClosedEn, .83) &&
      matches(view, templates.phase, .80);
    const guide=closed && matches(view,templates.cwGuideBookEn,.81) &&
      matches(view,templates.cwGuideAdjacentEn,.81);
    const track=closed && matches(view,templates.cwTrackConfirmEn,.80) && matches(view,templates.cwTrackCancelEn,.81);
    return inspectPreparation(image, view, { kind: 'preparation', family: 'currency', ...alternate,
      ...(closed ? {shopOpen:false} : {}), ...(guide && !track ? {guideAvailable:true} : {}),
      ...(track ? {quickEquip:{readOnly:true}} : {}) });
  }
  if (matches(view, templates.coins, 0.76) && matches(view, templates.continueChallenge, 0.75, 3, currencyOffsets)) {
    if (matches(view, templates.cwEndedEn, .80) && matches(view, templates.cwStatisticsEn, .78)) {
      return { kind:'currencyNotice', family:'currency', phase:'incomplete', language:'en' };
    }
    if (matches(view, templates.completed, 0.78)) return { kind: 'battleResult', family: 'currency', victory: true };
  }
  const cw = currencyPage(view);
  if (cw) return cw.kind === 'preparation' ? inspectPreparation(image, view, cw) : cw;
  const plane = currencyPlane(view);
  if (plane) return { kind: 'planeTransition', family: 'currency', plane };
  if (bossPreview(view)) return { kind: 'bossPreview', family: 'currency' };
  if (relicVictory(view)) {
    return { kind: 'battleResult', family: 'relic', victory: true,
      exit: [Math.round(view.left + 328 * scale), Math.round(view.top + 447 * scale)] };
  }
  return null;
}
