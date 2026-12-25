import { shopLabels } from './battle-templates.mjs';

// Use the terms actually verified in this run. The principal for the current
// interest tier can differ from both the cap and the desired combat reserve.
export function currencyBudget({coins,coinsPerInterest,maxInterest,finalNode=false}={}) {
  if(!Number.isSafeInteger(coins) || coins<0 || coins>999 ||
      typeof finalNode!=='boolean' || !Number.isSafeInteger(coinsPerInterest) ||
      coinsPerInterest<1 || coinsPerInterest>999 || !Number.isSafeInteger(maxInterest) ||
      maxInterest<0 || maxInterest>999) throw new TypeError('核对余额、每档本金和本局利息上限。');
  const cap=finalNode?0:maxInterest;
  const interest=remaining=>Math.min(Math.floor(remaining/coinsPerInterest),cap);
  const current=interest(coins), principal=current*coinsPerInterest;
  const free=coins-principal;
  const choices=[2,4,6,8,10,12].filter(cost=>cost<=coins).map(cost=>({
    cost,remaining:coins-cost,lostInterest:current-interest(coins-cost),
  }));
  return {readOnly:true,coins,interest:current,principal,interestCap:cap*coinsPerInterest,
    spendWithoutLoss:free,untilNext:current===cap?null:coinsPerInterest-free,choices};
}

// Currency Wars shop only. The coin shifts left by half a digit as the
// balance grows. Verify its position independently of the number strokes.
const glyphs = [
  [496, 1016, 1852, 1820, 3596, 3596, 3596, 3598, 3598, 3598, 3596, 3596, 3596, 3596, 1804, 1820, 1016, 496],
  [192, 224, 248, 248, 232, 192, 192, 192, 192, 192, 192, 192, 192, 192, 192, 192, 192, 192],
  [240, 504, 1950, 1806, 1540, 1536, 1792, 1920, 384, 448, 224, 96, 120, 56, 28, 158, 2046, 2046],
  [240, 1016, 1852, 1804, 3584, 3584, 1792, 1792, 960, 960, 1792, 3584, 3584, 3584, 3852, 1820, 1020, 1008],
  [384, 448, 192, 192, 224, 96, 112, 48, 1848, 1816, 1820, 1820, 3998, 4094, 4094, 1792, 1792, 1536],
  [2044, 2044, 2044, 12, 12, 12, 508, 1020, 2044, 1820, 1536, 3584, 3584, 1536, 1564, 1820, 1016, 496],
  [384, 448, 224, 224, 112, 112, 56, 56, 1020, 2044, 1822, 3598, 3598, 3598, 1550, 1822, 1016, 504],
  [2044, 2046, 2044, 1806, 780, 896, 896, 384, 448, 448, 192, 224, 96, 112, 112, 48, 56, 24],
  [240, 1016, 1980, 1804, 3598, 3598, 1804, 1852, 1016, 1020, 3852, 3598, 3598, 3598, 3854, 1820, 1020, 1008],
  [496, 1016, 1980, 1806, 3598, 3598, 3598, 3854, 2044, 2040, 896, 896, 448, 448, 224, 96, 112, 48],
].map(rows => rows.flatMap(row => Array.from({ length: 13 }, (_, x) => (row >> x) & 1)));

const cloudStrokes = glyphs.map(pattern => pattern.map((v, i) => {
  const at = (dx, dy) => (pattern[i + dx + 13 * dy] ?? 0);
  const lo = i % 13 === 0 ? 0 : at(-1,0);
  const hi = i % 13 === 12 ? 0 : at(1,0);
  return (v * 5 + lo + hi + at(0,1) + at(0,-1)) / 9;
}));

function readGlyph(pixel, x0, reduced) {
  const labels = reduced ? cloudStrokes : glyphs;
  const scores = Array(10).fill(0);
  const deltas = reduced ? [-1, 0, 1] : [0];
  for (const dy of deltas) for (let dx = -1; dx <= 1; dx++) {
    const ink = [];
    for (let y = 604; y < 622; y++) {
      for (let x = x0 + dx; x < x0 + dx + 13; x++) {
        const [r, g, b] = pixel(x, y + dy);
        const light = Math.min(r, g, b);
        ink.push(Math.max(r, g, b) - light > 50 ? 0 : Math.max(0, Math.min(1, (light - 57) / 134)));
      }
    }
    const energy = Math.sqrt(ink.reduce((sum, value) => sum + value * value, 0));
    if (energy < 5 || energy > 12) continue;
    for (let n = 0; n < 10; n++) {
      let dot = 0, area = 0;
      for (let i = 0; i < ink.length; i++) {
        const p = labels[n][i];
        dot += ink[i] * p;
        area += p * p;
      }
      scores[n] = Math.max(scores[n], dot / (Math.sqrt(area) * energy));
    }
  }
  const best = Math.max(...scores), value = scores.indexOf(best);
  scores[value] = 0;
  const runner = Math.max(...scores);
  if (best < .84) return null;
  if (best - runner >= .045) return value;
  // The tiny 8 and 0 often differ at only the center bar after downsampling.
  // Require two dark interiors and a solid light bridge between them.
  if (reduced && value === 8 && scores[0] === runner && best - runner >= .025) {
    const middle = y => [5, 6, 7].map(x => Math.min(...pixel(x0 + x, y)));
    const bridge = [611, 612, 613].some(y => Math.min(...middle(y)) > 125);
    if (bridge && [608, 617].every(y => Math.max(...middle(y)) < 76)) return 8;
  }
  return null;
}

// Only a read-only estimate. Never infer a zero on an overlay, closed
// shop, wrong game, animation, missing digit or very small screenshot.
export function readCurrencyShopCoins(image, view) {
  if (view?.kind !== 'preparation' || view.family !== 'currency' || view.shopOpen !== true ||
      view.shop?.readOnly !== true) return null;
  return balanceDigits(image,false);
}

export function readCurrencyBoardCoins(image,view) {
  if (view?.kind!=='preparation' || view.family!=='currency' || view.shopOpen!==false) return null;
  return balanceDigits(image,true);
}

function balanceDigits(image,closed) {
  const { width, height, data } = image ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || data?.length !== width * height * 4 ||
      width < 864 || height < 486) return null;
  const scale = Math.min(width / 1280, height / 720);
  const left = (width - scale * 1280) / 2, top = (height - scale * 720) / 2;
  const pixel = (x, y) => {
    const i = 4 * (Math.floor(top + (y + .5) * scale) * width + Math.floor(left + (x + .5) * scale));
    return [data[i], data[i + 1], data[i + 2]];
  };
  const cols = [];
  let gold = 0;
  for (let x = 1042; x < 1096; x++) {
    let n = 0;
    for (let y = 594; y < 630; y++) {
      const [r, g, b] = pixel(x, y);
      if (r > 185 && g > 130 && r - b > 72) n++;
    }
    gold += n;
    if (n >= 6) cols.push(x);
  }
  if (gold < 210 || gold > 470 || cols.length < 14 || cols.at(-1) - cols[0] > 32) return null;
  const center = (cols[0] + cols.at(-1)) / 2;
  const count = [1, 2, 3].find(n => Math.abs(center - [0, 1074, 1067, 1060.5][n]) < 2.5);
  if (!count) return null;
  const shift = scale < .92 ? Math.round(center - [0, 1074, 1067, 1060.5][count]) : 0;
  const ink=closed?(x,y)=>pixel(x,y).map(v=>255-v):pixel;
  if (closed && [[1048,595],[1118,594],[1119,630]].some(([x,y])=>Math.min(...pixel(x,y))<156)) return null;
  let amount = 0;
  for (let i = 0; i < count; i++) {
    const d = readGlyph(ink, [0, 1094, 1087, 1081][count] + 13 * i + shift, scale < .92);
    if (d === null || (i === 0 && d === 0 && count > 1)) return null;
    amount = amount * 10 + d;
  }
  return amount;
}

// Compare two already verified, stable store observations for one purchase.
// A matching debit and empty slot do not prove a bench transfer or star-up.
export function checkCurrencyPurchase(before, after, id) {
  const review={status:'review',readOnly:true};
  const valid=v=>v?.family==='currency' && v.kind==='preparation' && v.shopOpen===true &&
    v.shop?.readOnly===true && Number.isInteger(v.shop.coins) && v.shop.coins>=0 && v.shop.coins<=999 &&
    Array.isArray(v.shop.offers) && Array.isArray(v.shop.unresolved) && Array.isArray(v.shop.soldOut);
  if (!valid(before)||!valid(after)||!/^s[1-5]$/.test(id)||before.shop.language!==after.shop.language) return review;
  const a=before.shop,b=after.shop;
  const state=(s,key)=>{
    const matches=s.offers.filter(o=>o?.id===key);
    const empty=s.soldOut.filter(t=>t===key).length;
    const unread=s.unresolved.filter(t=>t===key).length;
    if (matches.length+empty+unread!==1) return;
    if (empty) return 'empty';
    if (unread) return 'unknown';
    const {name,cost}=matches[0];
    if (typeof name==='string'&&name && Number.isSafeInteger(cost)&&cost>=1&&cost<=5) {
      return JSON.stringify([name,cost]);
    }
  };
  for (const key of ['s1','s2','s3','s4','s5']) {
    if (!state(a,key)||!state(b,key)|| (key!==id && state(a,key)!==state(b,key))) return review;
  }
  const item=a.offers.find(o=>o.id===id);
  if (!item || a.coins<item.cost) return review;
  const debit=a.coins-b.coins;
  const evidence={id,name:item.name,cost:item.cost,debit,readOnly:true};
  if (debit===item.cost && state(b,id)==='empty') return {...evidence,status:'debited'};
  if (debit===0 && state(a,id)===state(b,id)) return {...evidence,status:'unchanged'};
  return review;
}

// A short search of one verified ordinary store. The caller binds each input
// to a fresh frame. No control, coordinates, purchase or implicit paid reroll.
export function createCurrencyShopSearch({targets, reserve, limit, paidCost}={}) {
  if (!Array.isArray(targets) || !targets.length ||
      !targets.every(x=>typeof x==='string' && Object.hasOwn(shopLabels,x)) ||
      !Number.isSafeInteger(reserve) || reserve<0 || reserve>999 ||
      !Number.isSafeInteger(limit) || limit<1 || limit>6 ||
      (paidCost!==undefined && paidCost!==2)) throw new TypeError('请核对目标、保留金额、次数、刷新费用。');
  const wanted=new Set(targets);
  let prior, pending, stopped, firstFree, language, last=-1, count=0, spent=0;
  return function check(view,capturedAt) {
    if (stopped) return stopped;
    const result=(mode,reason,extra={})=>({readOnly:true,mode,reason,count,spent,...extra});
    const stop=(mode,reason,extra)=>stopped=result(mode,reason,extra);
    if (!Number.isSafeInteger(capturedAt) || capturedAt<=last) return stop('review','old-frame');
    last=capturedAt;
    const shop=view?.shop;
    if (view?.kind!=='preparation' || view.family!=='currency' || view.shopOpen!==true ||
        shop?.readOnly!==true || !['en','zh'].includes(shop.language) ||
        language && shop.language!==language) return stop('review','not-ordinary-store');
    language??=shop.language;
    const {coins,offers,soldOut,unresolved,freeRefresh=false}=shop;
    if (!Number.isSafeInteger(coins) || coins<0 || coins>999 || typeof freeRefresh!=='boolean' ||
        !Array.isArray(offers) || !Array.isArray(soldOut) || !Array.isArray(unresolved) ||
        !shop.complete || unresolved.length || offers.length+soldOut.length!==5 ||
        !offers.every(o=>typeof o?.name==='string' && Object.hasOwn(shopLabels,o.name) &&
          shopLabels[o.name][0]===o.cost) ||
        [...offers.map(o=>o.id),...soldOut].sort().join('|')!=='s1|s2|s3|s4|s5') {
      prior=undefined;
      if (pending && capturedAt-pending.at<2400) return result('wait','transition');
      return stop('review','unclear-store');
    }
    const key=JSON.stringify(offers.map(o=>[o.id,o.name,o.cost]));
    const stable=prior?.key===key && prior.coins===coins && prior.free===freeRefresh &&
      prior.quote===shop.refreshCost && capturedAt-prior.at<=1600;
    prior={key,coins,free:freeRefresh,at:capturedAt,quote:shop.refreshCost};
    if (pending && capturedAt-pending.at>3200) return stop('review','missing-receipt');
    if (!stable) return result('wait','confirm');
    if (pending) {
      if (pending.key===key || pending.coins-coins!==pending.cost) return result('wait','changing');
      if (soldOut.length) return stop('review','partial-refresh');
      count++;
      spent+=pending.cost;
      pending=undefined;
    }
    const hits=offers.filter(o=>wanted.has(o.name)).map(({id,name,cost})=>({id,name,cost}));
    if (hits.length) return stop('found','target',{hits,coins});
    if (count>=limit) return stop('done','limit',{coins});
    firstFree??=freeRefresh;
    if (firstFree!==freeRefresh || (!freeRefresh && paidCost===undefined)) return stop('done','price-change',{coins});
    const cost=freeRefresh?0:paidCost;
    if (shop.refreshCost!==cost) return stop('review','unverified-price');
    if (coins-cost<reserve) return stop('done','reserve',{coins});
    pending={key,coins,cost,at:capturedAt};
    prior=undefined;
    return result('candidate','verified-miss',{coins,cost});
  };
}
