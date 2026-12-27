import { Buffer } from 'node:buffer';
import { battleTemplates, shopLabels, shopPrices, shopPortraits, bankStrokes } from './battle-templates.mjs';
import { readCurrencyShopCoins, readCurrencyBoardCoins, bindXpFraction } from './currency-coins.mjs';
import { currencyPlacementWarnings, readCurrencySlots, readBenchUpgrades, bindSelectedUnit, bindSkippedOffer,
  inspectOfferRows, inspectMergeOffers } from './currency-placement.mjs';
import { bindCurrencyGearBoard, captureCurrencyTracking } from './currency-gear.mjs';
import { readCurrencyDrops } from './currency-rewards.mjs';
import { inspectRedShelf } from './currency-shelf.mjs';

function preparePatch(patch,height=patch.height) {
  const pixels = Buffer.from(patch.pixels, 'base64').subarray(0,patch.width*height);
  const mean = pixels.reduce((sum, value) => sum + value, 0) / pixels.length;
  const centered = Float32Array.from(pixels, value => value - mean);
  const energy = centered.reduce((sum, value) => sum + value * value, 0);
  return {...patch,height,centered,mean,energy};
}
const templates=Object.fromEntries(Object.entries(battleTemplates).map(([name,p])=>[name,preparePatch(p)]));
// The fifth offer covers the start of the single-portrait tracking title.
// Keep the remaining four glyphs at their own offset. This cue is valid
// only together with the green check and the complete Cancel button.
const trackingSuffixZh=(()=>{
  const t=battleTemplates.cwTrackTitleZh;
  const pixels=Buffer.from(t.pixels,'base64').filter((_,i)=>i%t.width>=12);
  return preparePatch({...t,x:t.x+24,width:t.width-12,pixels:pixels.toString('base64')});
})();
// The top edge of the XP fill moves across both the level and its label.
const xpHeaderZh={...preparePatch(battleTemplates.cwBuyXpZh,14),maxMeanError:112};
// With less than two coins the refresh label changes from dark-on-light
// to muted light-on-dark. Match the same strokes at the reduced contrast.
const disabledRefreshZh={...templates.cwRefresh,mean:34,maxMeanError:26,
  centered:templates.cwRefresh.centered.map(x=>-.45*x),energy:templates.cwRefresh.energy*.45**2};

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
// At fractional shop pitches the red glyph on a gold label has several
// distinct rasters. These small digit patches contain no portrait data.
const redFive=[
  '1s7Nz9LV1c3X09LGsKSnqaOjn8TO0sSyxOjy6ubHw9TSwrPR6+DW1L+/09K+r8vKnomEkcbQ0se919iso5us39XTua7P6N3j3cm9z9O3psHZ1OT14qPH07+toqaws8zbkL7TyKuYlay51OeOvdPJqrrAusjf15/E09K4x+fq7+W8tdHTyrmmqbm2rrG+0dnLy8O6tcDKzs7T1w==',
  '0NHP1djVzMrP1dTNtZ6dn6enqLLXz8Gh4ebn8OC5n9LLw5zy593jz7Ge0c7Ineq+paWRn6/Sy8ad8L6oqaOsxdPMvJz55N7e5Lmt1s67me3f0Nf8yaDUysOloY2SkeXMo9LPw7Orn6SZ5Myq0tTEqcbDtbvvx6LOz9G4zOPp8vW6nszKz8Wnq6+wqrDH1c/S0c2/uLjAzdvU0A==',
  '29HS09TP0tLNx8PXr6eqlKGosMfUzdOnw+7W5ubUqsbK05zN+tXb1MeqxsvQksvurZOWmrjM1dGWye+1npmnxNHQ0Z7M+9Tb39atyMvPpMTsyNzv9qLAx9akmJ+VmrXwn7vM2LChpLGnvPWSrcHUq7jCvb3S55+8wtW3xt7s8OrNu8rKy8evqbOtravJx8nR08rBtLfDztbV0w=='
].map(v=>Buffer.from(v,'base64'));

function readShopStrip({ data, scale, left, top, stride }, slot, x, width, red=false) {
  const out = new Uint8Array(width * 14);
  for (let i = 0; i < out.length; i++) {
    const px = left + (x + slot * 123.1 + i % width + .5) * scale - .5;
    const py = top + (132.5 + Math.floor(i / width) + .5) * scale - .5;
    const ix = Math.floor(px), iy = Math.floor(py);
    const off = stride * iy + ix * 4, fx = px - ix, fy = py - iy;
    const above = red ? data[off]*(1-fx)+data[off+4]*fx :
      luma(data, off) * (1 - fx) + luma(data, off + 4) * fx;
    const below = red ? data[off+stride]*(1-fx)+data[off+stride+4]*fx :
      luma(data, off + stride) * (1 - fx) + luma(data, off + stride + 4) * fx;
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

function shopMatch(view, slot, x, width, library, minimum, margin, strongPrice = false, red=false) {
  // Columns fall between sampled pixels at some widths. Compare the best
  // alignment per distinct label before checking the runner-up.
  const strips = [0, -.38, .38].map(dx => readShopStrip(view, slot, x + dx, width, red));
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
  ['爻光', '0c5f3cfc27f3b1dea1f8e8ff577f4c03'],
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

// A moving glint can reduce the price score for a single frame as the
// shop opens. Require the digit, an independent full label and the
// portrait to agree. Never fill in an unreadable digit from the roster.
export function corroboratedShopOffer(digit,label,portrait) {
  if(!Number.isFinite(digit?.score) || digit.score<.88 || !Number.isFinite(label?.score) ||
      label.score<.87 || !label.name || label.cost!==digit.cost ||
      matchCurrencyPortrait(portrait,digit.cost)!==label.name)return;
  return {name:label.name,cost:digit.cost};
}

// Prices above the current balance turn red, which destroys contrast in
// luma. Confirm the ink colour and the actual digit independently. This
// path can only identify a card that the current balance cannot buy.
function readRedShopQuote(view,slot,coins) {
  if(!Number.isSafeInteger(slot) || slot<0 || slot>=5 ||
      !Number.isSafeInteger(coins) || coins<0 || coins>=5)return;
  const {data,stride,left,top,scale}=view;
  let red=0;
  for(let y=0;y<14;y++)for(let x=0;x<11;x++){
    const p=stride*Math.floor(top+(133+y)*scale)+4*Math.floor(left+(266+slot*123.1+x)*scale);
    const r=data[p];
    if(r>145 && r-data[p+1]>56 && r-data[p+2]>24)red++;
  }
  if(red<12 || red>65)return;
  const digit=shopMatch(view,slot,265.5,11,priceDigits,.91,.16,false,true);
  if(digit){
    if(digit.cost<=coins)return;
    const label=shopMatch(view,slot,173.9,69,shopNames,.89,.17);
    if(label)return corroboratedRedOffer(digit,label,shopSignature(view,slot),coins);
  }
  // Only an unaffordable five. Require an exact red raster, the same
  // winning digit among all prices, a distinct full name and the portrait.
  const patch=readShopStrip(view,slot,265.5,11,true);
  if(!redFive.some(t=>stripScore(patch,t)>.98) ||
      shopMatch(view,slot,265.5,11,priceDigits,.83,.055,false,true)?.cost!==5)return;
  const gold=shopMatch(view,slot,173.9,69,shopNames,.82,.22);
  if(gold?.cost===5 && matchCurrencyPortrait(shopSignature(view,slot),5)===gold.name)
    return {name:gold.name,cost:5};
}

export function corroboratedRedOffer(digit,label,portrait,coins) {
  if(!Number.isSafeInteger(coins) || coins<0 || !Number.isSafeInteger(digit?.cost) ||
      digit.cost<=coins || digit.cost>5 || digit.score<.91 || label?.score<.89 ||
      label?.name==='星神★阿哈')return;
  return corroboratedShopOffer(digit,label,portrait);
}

// A hovered Chinese card grows around its own centre. The bottom white
// outline is outside the normal label. Never use the zoomed strip as a
// price alone, even if a neighbouring card is already sold out.
export function hoveredShopViewport(view,slot) {
  if(!Number.isInteger(slot) || slot<0 || slot>4 || view?.scale*880!==1280 ||
      view.left!==0 || view.top!==0 || view.stride!==5120 || view.data?.length!==1280*720*4)return;
  const x=327+179*slot,{data}=view;
  let white=0;
  for(let u=x-68;u<=x+68;u+=2){
    const i=4*(221*1280+u);
    if(Math.min(data[i],data[i+1],data[i+2])>151)white++;
  }
  if(white<60)return;
  // The artwork and caption grow together with the card around y = 143.
  return {...view,scale:view.scale*1.06,left:-x*.06,top:-143*.06};
}
function hoveredShopCard(view,slot) {
  const aligned=hoveredShopViewport(view,slot);
  if(!aligned)return;
  const digit=shopMatch(aligned,slot,265.5,11,priceDigits,.92,.14);
  if(!digit)return;
  const label=shopMatch(aligned,slot,173.9,69,shopNames,.89,.13);
  return corroboratedShopOffer(digit,label,shopSignature(aligned,slot));
}

function inspectShop(view) {
  const offers = [], unresolved = [], soldOut = [];
  for (let slot = 0; slot < 5; slot++) {
    const price = shopMatch(view, slot, 265.5, 11, priceDigits, .90, .08);
    const unit = price && shopMatch(view, slot, 173.9, 69, shopNames, .85, .06, price.score >= .94);
    const id = 's' + (slot + 1);
    const portrait=price && !unit && matchCurrencyPortrait(shopSignature(view,slot),price.cost);
    const glint=!price && shopMatch(view,slot,265.5,11,priceDigits,.88,.18);
    const agreed=glint && corroboratedShopOffer(glint,
      shopMatch(view,slot,173.9,69,shopNames,.87,.16),shopSignature(view,slot));
    const hovered=!price && !agreed && hoveredShopCard(view,slot);
    if (unit && unit.cost === price.cost) offers.push({ id, name: unit.name, cost: price.cost });
    else if (portrait && price.score>=.94) offers.push({id,name:portrait,cost:price.cost});
    else if (agreed) offers.push({id,...agreed});
    else if (hovered) offers.push({id,...hovered});
    // Aha's remaining copies can turn gold on the same shelf. The base
    // label stays at four. A five-coin quote needs the digit, matching
    // name strokes and an independent portrait match, all on this frame.
    else if ((!unit || unit.name==='星神★阿哈') &&
        (price??shopMatch(view,slot,265.5,11,priceDigits,.87,.11))?.cost===5 &&
        (unit??shopMatch(view,slot,173.9,69,shopNames,.75,.13))?.name==='星神★阿哈' &&
        matchCurrencyPortrait(shopSignature(view,slot),4)==='星神★阿哈') {
      offers.push({id,name:'星神★阿哈',cost:5,variablePrice:true});
    }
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

// Each template comparison slides over many of the same reference pixels.
// Resample their union once for this frame. In particular every possible
// level (and both languages) reads the very same 20 x 26 rectangle.
// Never reuse pixels across captures, even if the caller reuses its buffer.
function patchWindow(view,p,radius,offsets) {
  const minY=Math.min(...offsets),maxY=Math.max(...offsets);
  const key=[p.x,p.y,p.width,p.height,radius,minY,maxY].join('/');
  const windows=view.windows??=new Map();
  let grid=windows.get(key);
  if(grid)return grid;
  const {data,scale,left,top,stride}=view;
  const width=p.width+2*radius,height=p.height+maxY-minY;
  const values=new Float64Array(width*height);
  const xs=new Int32Array(width),fractions=new Float64Array(width);
  for(let x=0;x<width;x++){
    const px=left+(p.x-radius+x+.5)*scale-.5;
    xs[x]=4*Math.floor(px);
    fractions[x]=px-Math.floor(px);
  }
  for(let y=0,k=0;y<height;y++){
    const py=top+(p.y+minY+y+.5)*scale-.5;
    const base=stride*Math.floor(py),fy=py-Math.floor(py);
    for(let x=0;x<width;x++,k++){
      const i=base+xs[x],fx=fractions[x];
      const upper=luma(data,i)*(1-fx)+luma(data,i+4)*fx;
      const lower=luma(data,i+stride)*(1-fx)+luma(data,i+stride+4)*fx;
      values[k]=upper*(1-fy)+lower*fy;
    }
  }
  grid={width,values,minY};
  windows.set(key,grid);
  return grid;
}

function windowScore(view,patch,xRadius,yOffsets,early) {
  const {width,height,centered,energy,mean,byRow,maxMeanError=58}=patch;
  const grid=patchWindow(view,patch,xRadius,yOffsets);
  const count=width*height;
  let best=-1;
  for(const dy of yOffsets){
    for(let dx=0;dx<=2*xRadius;dx++){
      let sum=0,square=0,product=0,rowMeans=0;
      let offset=(dy-grid.minY)*grid.width+dx;
      for(let row=0,k=0;row<height;row++,offset+=grid.width){
        const previous=sum;
        for(let col=0;col<width;col++,k++){
          const value=grid.values[offset+col];
          product+=value*centered[k];
          sum+=value;
          square+=value*value;
        }
        if(byRow)rowMeans+=(sum-previous)*(sum-previous)/width;
      }
      const variance=square-(byRow?rowMeans:sum*sum/count);
      if(Math.abs(sum/count-mean)<maxMeanError && variance>energy*.23){
        best=Math.max(best,product/Math.sqrt(energy*variance));
        if(best>early)return best;
      }
    }
  }
  return best;
}

function matchScore(view, patch, xRadius, yOffsets=[0,-1,1], early=1) {
  if(patch.step===1 && Number.isInteger(xRadius) && xRadius>=1 && yOffsets.every(Number.isInteger))
    return windowScore(view,patch,xRadius,yOffsets,early);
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

// An alternate blue node entry can occupy the deployment button. Recognize
// only the handoff, never assume this is a battle or infer a choice.
function alternateNodeEntry({data,scale,stride,left,top}) {
  let cyan=0,text=0;
  for(let y=330;y<=359;y+=2)for(let x=761;x<872;x+=2) {
    const p=Math.floor(top+y*scale)*stride+4*Math.floor(left+x*scale);
    const r=data[p],g=data[p+1],b=data[p+2];
    if(x<=775 && b>165 && g>125 && b-r>105 && g-r>72)cyan++;
    if(x>=800 && r>183 && g>187 && b>190)text++;
  }
  return cyan>=68 && text>=10;
}

// Look inside the filled part of the heart, not at the golden outline or
// the background. A low or unreadable HP bar must go to the reviewer.
function survivingSquad({data,left,top,stride,scale}) {
  let gold=0;
  for(const y of [194,197,200,203])for(const x of [348,352,356]){
    const i=Math.floor(top+y*scale)*stride+4*Math.floor(left+x*scale);
    const r=data[i],g=data[i+1],b=data[i+2];
    if(r>=220 && g>=162 && b<135 && g-b>=86 && r-b>=130)gold++;
  }
  if(gold>=10)return true;
  // At low positive HP only the narrowing tip of the heart is filled.
  // Require a dull amber upper interior, an unbroken gold wedge, the
  // shadow on each side and a dark pixel below. Never infer a number.
  const hit=(x,y,fn)=>{
    const p=Math.floor(top+y*scale)*stride+4*Math.floor(left+x*scale);
    return fn(data[p],data[p+1],data[p+2]);
  };
  const amber=(r,g,b)=>r>104 && r<207 && g>66 && r-g>20 && g-b>23;
  const fill=(r,g,b)=>r>=210 && g>=180 && r-b>=55 && g-b>=44;
  const dark=(r,g,b)=>Math.max(r,g,b)<106;
  return [193,196,199].every(y=>[347,351,355].every(x=>hit(x,y,amber))) &&
    [347,349,351,353,355].every(x=>hit(x,207,fill)) &&
    [349,351,353].every(x=>hit(x,209,fill)) && hit(351,210,fill) &&
    hit(347,209,dark) && hit(355,209,dark) && hit(351,214,dark);
}

function currencyPage(view,image) {
  const has = (key, min = .78, radius = 2) => matches(view, templates[key], min, radius, [0, -1, 1, -2, 2]);
  const bank = indexPage(view,has);
  if (bank) return bank;
  const page = phase => ({ kind: 'currencyResult', family: 'currency', phase });
  // Rank-up replaces the ordinary rating page. Its Next button is
  // lower than the team report and is absent during the badge animation.
  if(has('cwRaisedTitleZh',.85) && has('cwRaisedFrameZh',.82)){
    if(has('cwRaisedNextZh',.86))return {...page('rating'),language:'zh',promoted:true,
      exit:[Math.round(view.left+440*view.scale),Math.round(view.top+435*view.scale)]};
    return {kind:'currencyNotice',family:'currency',phase:'promotion',language:'zh',readOnly:true};
  }
  // In standard play the HP tooltip and extra-life indicator shift this
  // centered phrase left. Keep the other four labels fixed.
  if (has('cwContinue') && has('cwCoins') && has('cwStats') &&
      (has('cwHealth') || matches(view, { ...templates.cwHealth, x:templates.cwHealth.x - 10 }, .78, 5))) {
    if (has('cwPartial')) return { kind: 'currencyNotice', family: 'currency', phase: 'incomplete',
      ...(survivingSquad(view) && has('cwContinue',.86) && !has('cwWin') && !has('cwSettle') && !has('cwBrokenZh',.83) ?
        {language:'zh',continuable:true}:{}) };
    if (has('cwWin')) return { kind: 'battleResult', family: 'currency', victory: true, finalNode: false };
  }
  if (has('cwSettle') && has('cwWin')) {
    if (has('cwProgress') && has('cwBoss')) return page('victory');
    // A double-digit streak pushes the boss tag left. The green HP
    // reward banner overlaps the progress title on the last animation.
    const boss={...templates.cwBoss,x:templates.cwBoss.x-3};
    if (has('cwSettle',.90) && has('cwWin',.86) && has('cwProgress',.67) &&
        matches(view,boss,.85,1))return page('victory');
    // The narrow strokes of Settle soften on a resized victory receipt.
    // Keep the other three regions tighter and exclude the Continue button.
    if (has('cwSettle',.88) && has('cwWin',.90) && has('cwProgress',.73) &&
        !has('cwContinue') && matches(view,boss,.90,1))return page('victory');
  }
  // A depleted squad ends the run even at an ordinary node. The broken
  // heart and end label must accompany the settle button and progress.
  // Never substitute the red intermediate HP animation or a partial clear.
  const loss=phase=>({...page(phase),language:'zh',eliminated:true});
  if(has('cwSettle',.87) && has('cwProgress',.80) && has('cwEndedZh',.86) &&
      has('cwBrokenZh',.83) && !has('cwWin') && !has('cwContinue'))return loss('eliminated');
  if(has('cwNext',.85) && has('cwFailedZh',.86) && has('cwNoLifeZh',.85) &&
      !has('cwWon') && !has('cwLineup'))return loss('loss-rating');
  // Both CN reports share the badge and the word 晋升. Read only the
  // distinct suffix, and corroborate 成功 with the independent rank banner.
  if(has('cwPage',.85) && has('cwLineup') && has('cwBonds')){
    const failed=has('cwRankFailedZh',.86),success=has('cwRankSuccessZh',.86);
    const promoted=has('cwRankChangedZh',.83);
    if(success && promoted && !failed)return {...page('team'),language:'zh',promoted:true};
    if(failed && !success && !promoted && !has('cwTeamWin') && !has('cwTeamPlayoff',.86))return loss('loss-team');
    // The rank banner is also shown on an ordinary win that *opens*
    // a promotion match. Let its independently verified heading through.
    if(failed || success)return;
  }
  // The HP animation precedes the results table. Its plain text prompt is
  // not a button. Do not authorize Continue, Settle or a blank-space click.
  if ((has('cwTapContinueZh',.82) || has('cwTapBrightZh',.82)) &&
      (has('cwWin',.83) || has('cwPartial',.83))) {
    return {kind:'currencyNotice',family:'currency',phase:'outcome-animation',language:'zh',readOnly:true};
  }
  if (has('cwWon')) {
    const promotion = has('cwRankRating') && (has('cwRankTitle') ||
      has('cwRankRating',.90) && has('cwWon',.87) && has('cwRankTitle',.71));
    if (has('cwNext') && (has('cwRating') || promotion)) return page('rating');
    // The badge can animate for several seconds before Next exists.
    if (promotion) return { kind:'currencyNotice', family:'currency', phase:'promotion' };
  }
  // The standard report can replace the win heading with the promotion
  // match notice. Keep the page button and both table headings mandatory.
  if (has('cwPage') && has('cwLineup') && has('cwBonds') &&
      (has('cwTeamWin') || matches(view, { ...templates.cwTeamWin, y:templates.cwTeamWin.y - 10 }, .78, 2, [0,-1,1,-2,2]) ||
        has('cwTeamPlayoff',.86))) {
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
  const special=alternateNodeEntry(view) && !has('cwDeploy') && !has('cwRole');
  // A known intermission leaves the shelf usable. A generic blue button
  // is just an observation. Neither is an entry ticket for the node.
  const tea=special && has('cwTeaBreakZh',.86) && has('cwStoreHideZh') && has('cwShop');
  if(special && !tea && (has('cwShop') && has('cwStoreHideZh') &&
       (has('cwRefresh') || has('cwFreeRefresh')) ||
       has('cwBook') && has('cwPhase') && has('cwStoreClosedZh')))
    return {...notice('special-preparation'),language:'zh',readOnly:true};
  if (has('cwShop') && (has('cwDeploy') || has('cwRole') || tea)) {
    const freeRefresh = has('cwFreeRefresh');
    if (freeRefresh || has('cwRefresh')) {
      const shop={...inspectShop(view),freeRefresh};
      if (has('cwStoreHideZh')) {
        shop.language='zh';
        if(freeRefresh)shop.refreshCost=0;
        else if(has('cwStoreTwoEn',.84))shop.refreshCost=2;
      }
      return { kind:'preparation', family:'currency', shopOpen:true, shop,
        ...(tea ? {alternate:'tea-break'} : !has('cwDeploy') && has('cwRole') ? {alternate:'protagonist'}:{}) };
    }
    if (has('cwStoreHideZh') && has('cwDeploy') && matches(view,disabledRefreshZh,.86,2)) {
      // A disabled control never quotes a refresh price. Require the
      // separate balance glyph as well as the shop and deploy controls.
      const page={kind:'preparation',family:'currency',shopOpen:true,
        shop:{...inspectShop(view),language:'zh',refreshDisabled:true}};
      const coins=readCurrencyShopCoins(image,page);
      if(coins===0 || coins===1)return page;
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

// The +1 XP bonus can replace the entire purchase label for several
// seconds. Require a blue mark between both bright ends of that label.
// This cue has no authority outside a previously quoted XP group.
function xpBonusFlash({data,scale,stride,top,left}) {
  let blue=0,west=0,east=0;
  for(let y=389;y<402;y++){
    const base=Math.floor(top+(y+.5)*scale)*stride;
    for(let x=111;x<163;x++){
      const i=base+4*Math.floor(left+(x+.5)*scale);
      const r=data[i],g=data[i+1],b=data[i+2];
      if(r>180 && g>215 && b>220){
        if(x<123)west++;
        if(x>=151)east++;
      }else if(x>=125 && x<149 && g-r>8 && b-g>36 && b>=185 && r<164)blue++;
    }
  }
  return west>=116 && east>=116 && blue>=22 && blue<=128;
}

// The green 千星商会 +1 ribbon replaces the header, not the level digit.
// Match both lines independently on the native Chinese board. This cue
// can corroborate an existing paid roll, never a purchase or a new plan.
const guildRibbon=Buffer.from('AAAAAAAAwCPyUQAAECKKCADgr6AAAAAQCp8PAACBolAAABA+kA8AAAAAAAAAAAAAAAAAAAAAAAAAEAAAAACAAwMAAAB8IAAAAOAPAgAAAMchAAAAMBkCAAAAOCAAAACAAwIAAAAQAAAAAAAAAAA=','base64');
function guildRefreshLevel(view,deployed){
  const {data,stride,left,top}=view;
  if(stride!==5120 || left!==0 || top!==0 || data.length!==5120*720 || deployed<3 || deployed>9)return;
  let green=0,title=0,grant=0,n=0;
  for(let y=544;y<584;y+=2)for(let x=153;x<241;x+=2,n++){
    const p=y*stride+4*x,g=data[p+1];
    if(g>188 && g-data[p]>43 && g-data[p+2]>26)green++;
    if((g<125)!==!!(guildRibbon[n>>3]&(1<<(n%8)))){
      if(y<562)title++;else grant++;
      if(title>13 || grant>8)return;
    }
  }
  if(green<650 || ![templates.cwXpLightEn,templates.cwXpPaleEn].some(p=>matches(view,p,.94,2)))return;
  const [winner,runner]=rankLevelShapes(view,levelShapes);
  if(winner.capacity===deployed && winner.score>.92 && winner.score-runner.score>.14)
    return {readOnly:true,capacity:deployed,cost:4,bonus:'guild'};
}

// The half-filled Chinese XP bar crosses the bottom of the digit. Both
// clear edges must show the same blue bar, moving from dark to pale.
function xpFootBand({data,stride,left,top,scale}){
  if(left || top || scale*880!==1280 || stride!==5120 || data.length!==720*stride)return false;
  const green=(x,y)=>data[y*stride+4*x+1];
  return [160,168,227,235].every(x=>{
    const above=green(x,605),below=green(x,621);
    return above>=45 && above<=92 && below>=140 && below<=187 &&
      data[605*stride+4*x+2]>=195 && data[621*stride+4*x+2]>=212 &&
      [612,613,614,615,616].some(y=>green(x,y)>=below+20);
  });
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
  if(compressed && deployed>=3 && deployed<=9 && xpBonusFlash(view) &&
      [templates.cwXpLightEn,templates.cwXpPaleEn].some(p=>matches(view,p,.94,2))){
    const [winner,runner]=rankLevelShapes(view,levelShapes);
    if(winner.capacity===deployed && winner.score>.91 && winner.score-runner.score>.13)
      return {readOnly:true,capacity:deployed,cost:4,interim:true};
  }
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
      if(first.score-next.score<.10 && first.score-next.score>.08 &&
          bright && header && strokes>.95 && first.capacity===deployed && xpFootBand(view) &&
          [templates.cwXpLightEn,templates.cwXpPaleEn].some(p=>matches(view,p,.94,2))){
        const [top,runner]=rankLevelShapes(view,upperShapes);
        if(top.capacity===first.capacity && top.score>.95 && top.score-runner.score>.16)
          return levelQuote(view,first.capacity,zh);
      }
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
      // When the XP fill bisects the digit, compression can move the
      // full score across .90 between adjacent frames. Require a distinct
      // full winner, the same very clear upper digit, an independent price
      // and the exact deployed count. Never promote a runner-up.
      if(strokes>.95 && first.score>.885 && first.score-next.score>.14 &&
          top.capacity===first.capacity && top.score>.96 && top.score-runner.score>.08 &&
          [templates.cwXpLightEn,templates.cwXpPaleEn].some(p=>matches(view,p,.94,2)))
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
      zh && (matches(view,templates.cwQuoteZh,.9,2) || matches(view,templates.cwQuoteDarkZh,.94,2) ||
        // At low XP fill the price background is bisected by a thin bright
        // stripe. Verify this exact four and the dark quote independently.
        matches(view,templates.cwQuoteLowZh,.98,1) && matches(view,templates.cwQuoteDarkZh,.89,1))) result.cost=4;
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
  const prices=[[1,templates.cwRefund1En],[2,templates.cwRefund2Zh],[3,templates.cwRefund3En],
    [4,templates.cwRefund4En],[5,templates.cwRefund5Zh],[8,templates.cwRefund8Zh],[11,templates.cwRefund11Zh]]
    .map(([refund,p])=>({refund,score:matchScore(view,p,1)}))
    .sort((a,b)=>b.score-a.score);
  const lead=prices[0].score-prices[1].score;
  const requiredLead=prices[0].score<.92 ? .09 : .04;
  if(Math.max(...stars)<.91 || Math.abs(stars[0]-stars[1])<.15 ||
      prices[0].score<.91 || lead<requiredLead)return result;
  if(prices[0].refund>=8 && stars[0]>stars[1])return result;
  if(prices[0].refund===11 && (prices[0].score<.94 || lead<.08))return result;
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

// A bright blue "preparation" banner can precede an automatic store
// opening. The underlying field is genuine but not yet a durable review.
function enteringPreparation({data,scale,left,top,stride}) {
  const band=(x,y,w,h,cyan,fade=false)=>{
    let n=0,total=0;
    for(let a=x;a<x+w;a+=2)for(let b=y;b<y+h;b+=2){
      const p=4*Math.floor(left+a*scale)+Math.floor(top+b*scale)*stride;
      const r=data[p],g=data[p+1],blue=data[p+2];
      total++;
      if(!cyan ? r<80 && g<125 && blue<160 : fade ?
        g>140 && blue>190 && g-r>42 && blue-r>80 : g>179 && blue>207 && g-r>53 && blue-r>85)n++;
    }
    return n/total;
  };
  // The wings fade before the centre lettering when an investment pays
  // out. A visible banner is a wait-only cue, never a usable board.
  const centre=band(403,224,75,16,true);
  if(centre<=.38 || band(403,224,75,16,false)<=.09)return false;
  return band(343,222,43,22,true)>.78 && band(494,222,43,22,true)>.78 ||
    centre>.48 && band(343,222,43,22,true,true)>.22 && band(494,222,43,22,true,true)>.22;
}

function inspectPreparation(image, view, page) {
  if(page.shopOpen===false && page.language==='zh' && !page.alternate && enteringPreparation(view))
    return {kind:'preparation',family:'currency',language:'zh',entering:true,readOnly:true};
  if (page.shopOpen) {
    if(matches(view,templates.cwStoreUnlocked,.88))page.shop.locked=false;
    const coins = readCurrencyShopCoins(image, page);
    if (coins !== null) page.shop.coins = coins;
    if(page.shop.language==='zh' && page.shop.unresolved.length && coins!==null && coins<5){
      const shop=page.shop;
      const remain=[];
      for(const id of shop.unresolved){
        const quote=readRedShopQuote(view,Number(id.slice(1))-1,coins);
        if(quote)shop.offers.push({id,...quote});
        else remain.push(id);
      }
      shop.offers.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
      shop.unresolved=remain;
      shop.complete=!remain.length;
    }
    if(!page.alternate && !page.pendingChoice && page.shop.language==='zh' &&
        page.shop.unresolved?.length===1 && page.shop.unresolved[0]==='s5' &&
        matches(view,templates.cwTrackConfirmZh,.88) && matches(view,templates.cwTrackCancelZh,.89) &&
        matches(view,trackingSuffixZh,.81,1))
      page.quickEquip={readOnly:true,canDismiss:true,overShop:true};
  } else if(page.shopOpen===false){
    if(page.language==='zh' && !page.alternate && !page.pendingChoice &&
        matches(view,templates.cwTrackConfirmZh,.88)){
      const title=matches(view,templates.cwTrackTitleZh,.87);
      // Two simultaneous recipes move Cancel down one row. The original
      // target is then inside a recipe. Require both checks and the lower
      // label, and abstain if both possible cancel positions match.
      const lower=p=>({...p,y:p.y+39});
      const one=matches(view,templates.cwTrackCancelZh,.89);
      const second=matches(view,lower(templates.cwTrackConfirmZh),.90);
      const two=matches(view,lower(templates.cwTrackCancelZh),.87);
      if(two && !one && second && title)page.quickEquip={readOnly:true,canDismiss:true,rows:2};
      else if(one && !two && !second && (title ||
          matches(view,{...templates.cwTrackTitleZh,x:templates.cwTrackTitleZh.x+12},.84,1)))
        page.quickEquip={readOnly:true,canDismiss:true};
      if(page.quickEquip)delete page.guideAvailable;
    }
    const rewards=readCurrencyDrops(image,page);
    if(rewards)page.rewards=rewards;
    const coins=readCurrencyBoardCoins(image,page);
    if(coins!==null)page.boardCoins=coins;
  }
  const warnings = currencyPlacementWarnings(view, page.shopOpen);
  if (warnings.length) page.placement = { readOnly:true, warnings };
  if(page.shopOpen && !warnings.length && !page.pendingChoice){
    if(!page.alternate){
      const positions=inspectOfferRows(view,page.shop);
      if(positions)page.offerRows=positions;
      const upgrades=inspectMergeOffers(view,page.shop);
      if(upgrades)page.mergeOffers=upgrades;
    }
    // The shelf remains visible before entering a tea break or choosing
    // a protagonist. Only the displayed product is recorded here.
    const specials=inspectRedShelf(image,page.shop);
    if(specials)page.redShelf=specials;
  }
  // The first six seats of 乱成一锅粥+ show a luminous shuffle icon
  // instead of a dark empty square. Require the full symbol, never just
  // its coloured border. Positions 7–9 are unaffected by this investment.
  const shuffle=(page.language??page.shop?.language)==='zh' && view.scale>=1 ?
    i=>matches(view,{...templates.cwShuffleEmpty,x:Math.round(templates.cwShuffleEmpty.x+(i-5)*57.2)},.85,2) : undefined;
  const slots = readCurrencySlots(view, page.shopOpen,shuffle);
  if (slots) {
    page.slots = slots;
    if(page.shopOpen && page.shop?.unresolved?.length===1)bindSkippedOffer(slots,view,page.shop);
    const items=benchItems(view,slots);
    if(items.length)page.benchItems=items;
    if((page.shop?.language??page.language)==='zh'){
      const upgrades=readBenchUpgrades(view,slots);
      if(upgrades)page.benchUpgrades=upgrades;
    }
    if (typeof page.shopOpen==='boolean') bindCurrencyGearBoard(slots,view,page.shopOpen);
    const level=readCurrencyLevel(view,slots.deployed,(page.shop?.language??page.language)==='zh');
    if(level?.interim) page.xpProgress=level;
    else if(level) {
      page.level=level;
      if(level.cost===4 && (page.shop?.language??page.language)==='zh')bindXpFraction(slots,view);
    }
    else if(page.shopOpen && page.shop?.language==='zh' && !page.alternate){
      const grant=guildRefreshLevel(view,slots.deployed);
      if(grant)page.refreshLevel=grant;
    }
  }
  return page;
}

// The 720p Chinese entry card only extends a passive read. Both ends
// of the title bar, all four glyphs and the map rail must be visible.
export function isCurrencyStageBanner(image) {
  if(image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4)return false;
  const {data}=image;
  function count(x0,x1,y0,y1,match,step=1){
    let n=0;
    for(let y=y0;y<y1;y+=step)for(let x=x0;x<x1;x+=step){
      const i=4*(y*1280+x);
      if(data[i+3]===255 && match(data[i],data[i+1],data[i+2]))n++;
    }
    return n;
  }
  const blue=(r,g,b)=>r>=65 && r<=119 && g>=73 && g<=130 && b>209 && b-g>110;
  if(count(488,554,230,252,blue,2)<330 || count(726,792,230,252,blue,2)<330 ||
      count(150,1130,273,274,(r,g,b)=>r<120 && g<130 && b>=165 && b-g>75,10)<89)return false;
  for(const x of [566,590,614,638]){
    const ink=count(x,x+23,228,253,(r,g,b)=>r<55 && g<60 && b<110);
    if(ink<42 || ink>245)return false;
  }
  return true;
}

// The compact status strip stays on screen during most introductions and
// ultimates, even when the damage list disappears. It is evidence to keep
// watching only. It never identifies any action or the state of a toggle.
export function hasCurrencyCombatStrip(image) {
  const {width:w,height:h,data}=image??{};
  if(!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w<960 || w>4096 ||
      h*16!==w*9 || data?.length!==w*h*4)return false;
  const scale=w/1280;
  const index=(x,y)=>4*(Math.floor((y+.5)*scale)*w+Math.floor((x+.5)*scale));
  const white=(x,y)=>{
    const i=index(x,y);
    return Math.min(data[i],data[i+1],data[i+2])>158;
  };
  const gold=(x,y)=>{
    const i=index(x,y),r=data[i],g=data[i+1],b=data[i+2];
    return r>153 && g>103 && g<238 && r>g+10 && g>b+30;
  };
  // Two crossing white strokes with dark negative space on a black tab.
  let center;
  for(let x=433;x<=467;x++){
    if(!white(x-6,12) || !white(x+6,12))continue;
    let ink=0,space=0;
    for(let dy=0;dy<=6;dy++){
      ink+=+white(x-7+dy,11+dy) + +white(x+7-dy,11+dy);
      space+=+white(x-10,15+dy) + +white(x+10,15+dy);
    }
    for(let dx=-2;dx<=2;dx++)space+=+white(x+dx,11)+ +white(x+dx,27);
    if(ink>=11 && space<=3 && white(x-6,25) && white(x+6,25)){
      center=x;
      break;
    }
  }
  if(center===undefined)return false;
  let label=0;
  for(let x=center+14;x<center+66;x+=2)for(let y=11;y<26;y+=2)label+=+white(x,y);
  if(label<12 || label>100)return false;
  // Separate gold heart and coin, with a readable white health count
  // between them. Reject a continuous gold band or one isolated icon.
  let heart,hearts=0,money=0,number=0;
  for(let x=653;x<749;x++){
    let n=0;
    for(let y=10;y<=27;y++)n+=+gold(x,y);
    if(n>=5 && heart===undefined)heart=x;
    if(heart===undefined)continue;
    const d=x-heart;
    if(d<16)hearts+=n;
    else if(d<34){
      if(n>6)return false;
      for(let y=11;y<25;y++)number+=+white(x,y);
    }else if(d<=72)money+=n;
  }
  return heart>=656 && heart<=690 && hearts>=63 && hearts<=180 &&
    money>=57 && money<=190 && number>=7 && number<=148;
}

// The native CN reconnect animation rotates four large circles round the
// centre. Never infer success, failure or login state from a dark frame.
// This predicate can only postpone a passive preview, never enable input.
export function hasNetworkSpinner(image) {
  if (image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4) return false;
  const {data}=image;
  const lit=(x,y)=>{
    const p=(y*1280+x)*4;
    return data[p]+2*data[p+1]+data[p+2]>=340;
  };
  let bright=0;
  for(let y=0;y<720;y+=24)for(let x=0;x<1280;x+=32){
    if(Math.abs(x-640)<68 && Math.abs(y-360)<68)continue;
    if(lit(x,y) && ++bright>3)return false;
  }
  // Test the ring, its surround and the angular separation together.
  function ring(x,y) {
    let on=0,outside=0,quadrants=0;
    for(let a=-10;a<=10;a++)for(let b=-10;b<=10;b++) {
      const d=a*a+b*b;
      if(d>=22 && d<=79 && lit(x+a,y+b))on++;
      if(d>=100 && lit(x+a,y+b)){
        outside++;
        quadrants|=1<<((a<0?2:0)+(b<0?1:0));
      }
    }
    // A small orbiting dot sometimes nearly touches its larger neighbour.
    // Permit that one compact corner, never a bright line crossing the ring.
    return on>=37 && (outside<=6 || (outside<=20 && (quadrants&(quadrants-1))===0));
  }
  for(let i=0;i<90;i+=2){
    const x=Math.round(48*Math.cos(i*Math.PI/180)),y=Math.round(48*Math.sin(i*Math.PI/180));
    if(ring(640+x,360+y) && ring(640-y,360+x) &&
        ring(640-x,360-y) && ring(640+y,360-x))return true;
  }
  return false;
}

function battleViewport(image) {
  const { data, width, height } = image ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      data?.length !== width * height * 4) return null;
  const scale = Math.min(width / 880, height / 495);
  if (scale < 0.75) return null;
  return { data, scale, stride: width * 4, left: (width - 880 * scale) / 2, top: (height - 495 * scale) / 2 };
}

// The rewards can arrive while the whole lower bar is greyed out.
// A preparation title, guide and muted XP quote suffice to keep looking.
// They must never produce a board object or a clickable control.
export function isLockedCurrencyPayout(image) {
  const view=battleViewport(image);
  if(!view)return false;
  const has=(k,min=.83)=>matches(view,templates[k],min,2);
  return has('cwBook',.90) && has('cwPhase',.9) && has('cwQuoteZh',.82) &&
    !has('cwBuyXpZh') && !has('cwStoreClosedZh') && !has('cwStoreHideZh') &&
    !has('cwShop') && !has('cwRole');
}

// At a boss, both the battle and protagonist buttons can still be
// absent during the phase banner. These anchors only allow a new read.
export function hasClosedCurrencyHeader(image) {
  const view=battleViewport(image);
  return !!view && ['cwBook','cwPhase','cwStoreClosedZh','cwBuyXpZh'].every(k=>
    matches(view,templates[k],.82));
}

// The board and the close-store control can arrive before the shop cards.
// This incomplete view only permits a short passive wait for another frame.
export function isOpeningCurrencyShop(image) {
  const view=battleViewport(image);
  if(!view)return false;
  const has=k=>matches(view,templates[k],.78,2,[0,-1,1,-2,2]);
  if(!has('cwStoreHideZh') || has('cwShop'))return false;
  const button=has('cwRefresh') || has('cwFreeRefresh');
  // A boss board replaces Deploy with the protagonist control. While
  // that button slides in, require the XP title and preparation phase.
  if(!has('cwDeploy')){
    if(!has('cwBuyXpZh'))return false;
    // Late in the same animation the protagonist control has arrived,
    // the shop hides the phase label and its title is still falling.
    if(button && has('cwRole') && !has('cwPhase'))return true;
    return !button && has('cwPhase');
  }
  // At the end of the slide the button is in place while the title is
  // still moving down. This may wait, never bind a store action.
  if(button)return !has('cwPhase');
  // The last few pixels of downward overshoot are visible on both
  // price variants. This wider offset is never used by the click reader.
  return has('cwPhase') || ['cwRefresh','cwFreeRefresh'].some(k=>matches(view,templates[k],.88,2,[3,4,5]));
}

// On a new synergy the prompt can appear before the cards. These cropped
// instructions only extend a passive observation after a deployment.
export function isOpeningCurrencyChoice(image) {
  const view=battleViewport(image);
  if(!view)return false;
  // When resuming a save the supply page can still be sliding into place.
  // This partial match can request a fresh preview, never a selection.
  if(matches(view,templates.cwSupplyBack,.90,2) && matches(view,templates.cwDetail,.86,2) &&
      matches(view,templates.cwChoiceCount,.80,2,[0,-1,1,-2,2]) &&
      !matches(view,templates.cwSupply,.77,2,[0,-1,1,-2,2]))return true;
  // The Trailblazer title slides into place before the balance appears.
  // Only extend the wait for a fresh frame, never guess a store control.
  if(matches(view,templates.cwDeploy,.8) && matches(view,templates.cwQuoteZh,.8) &&
      !matches(view,templates.cwTrailToken,.84) &&
      matches(view,{...templates.cwTrailTitle,x:templates.cwTrailTitle.x-9},.86,3))return true;
  return matches(view,templates.cwDuetPending,.86,2,[-1,0,1,2,3,4,5,6]) ||
    matches(view,templates.cwHackPending,.86,2,[-1,0,1,2,3,4,5,6]) ||
    matches(view,templates.cwHackZh,.86) && matches(view,templates.cwHackConfirmZh,.89) &&
      matches(view,templates.cwDeploy,.85) && !matches(view,templates.cwHackDetailZh,.81);
}

// Read-only evidence. Missing controls during an animation, dim overlays,
// and a colorless auto icon are all inconclusive. Callers separately verify
// login and blockers before waiting, and recheck after every short interval.
export function inspectBattleFrame(image) {
  const view=battleViewport(image);
  if(!view)return null;
  const {scale}=view;
  // The highlighted side of the gold bow tie alternates during its animation.
  if (goldAutoIndicator(view) &&
      (matches(view, templates.auto, 0.77, 4) || matches(view, templates.autoLeft, 0.77, 4)) &&
      (matches(view, templates.pause, 0.78, 4) || matches(view, templates.speed, 0.78, 4))) {
    return { kind: 'battle', autoBattle: true };
  }
  const hasBattle = matches(view, templates.battle, 0.75, 3, currencyOffsets);
  // A deployment or rank-up can leave the preparation controls visible
  // below a modal. No board action or choice is implied.
  if(matches(view,templates.cwTrailTitle,.85) && matches(view,templates.cwTrailToken,.84) &&
      matches(view,templates.cwDeploy,.8) && matches(view,templates.cwQuoteZh,.8))
    return {kind:'choice',family:'currency',language:'zh',choiceKind:'trailblazer-store',readOnly:true};
  if(matches(view,templates.cwMarketTitle,.85) && matches(view,templates.cwMarketRotate,.83) &&
     matches(view,templates.cwMarketSpecial,.83))
    return {kind:'choice',family:'currency',language:'zh',choiceKind:'black-market',readOnly:true};
  if(matches(view,templates.cwHackZh,.84) && matches(view,templates.cwHackDetailZh,.81) &&
      matches(view,templates.cwHackConfirmZh,.83))
    return {kind:'choice',family:'currency',language:'zh',choiceKind:'hacker',readOnly:true};
  if(matches(view,templates.cwDuetTitle,.85) && matches(view,templates.cwDuetInstruction,.83) &&
      matches(view,templates.cwDuetBonus,.83))
    return {kind:'choice',family:'currency',language:'zh',choiceKind:'duet',readOnly:true};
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
  const cw = currencyPage(view,image);
  if (cw) return cw.kind === 'preparation' ? inspectPreparation(image, view, cw) : cw;
  const plane = currencyPlane(view);
  if (plane) return { kind: 'planeTransition', family: 'currency', plane };
  if (bossPreview(view)) return { kind: 'bossPreview', family: 'currency' };
  if (relicVictory(view)) {
    return { kind: 'battleResult', family: 'relic', victory: true,
      exit: [Math.round(view.left + 328 * scale), Math.round(view.top + 447 * scale)] };
  }
  if(hasCurrencyCombatStrip(image))
    return {kind:'currencyBattle',family:'currency',readOnly:true,compactHud:true};
  return null;
}
