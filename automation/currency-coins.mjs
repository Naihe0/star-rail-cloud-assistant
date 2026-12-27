import { shopLabels } from './battle-templates.mjs';

export function verifiedCurrencyOffer(o,language) {
  return typeof o?.name==='string' && Object.hasOwn(shopLabels,o.name) &&
    (o.variablePrice===undefined ? shopLabels[o.name][0]===o.cost :
      o.variablePrice===true && language==='zh' && o.name==='星神★阿哈' && o.cost===5);
}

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

// Arithmetic for the caller's plan. Ignore protected slots and speculative
// income. Bench value, merge chances and the choice of sales stay with the caller.
export function currencyFunding({coins,experienceLeft=0,xpSurcharge=0,reserve=0,
  purchases=0,paidRolls=0,sales=[],keep=[]}={}) {
  const valid=(n,max)=>Number.isSafeInteger(n) && n>=0 && n<=max;
  const slot=n=>valid(n,9) && n>0;
  if(!valid(coins,999) || !valid(reserve,999) || !valid(purchases,999) ||
      !valid(experienceLeft,96) || !valid(xpSurcharge,1) || !valid(paidRolls,99) ||
      !Array.isArray(keep) || keep.length>9 || !Array.from(keep).every(slot) ||
      !Array.isArray(sales) || sales.length>9 || !Array.from(sales).every(s=>slot(s?.from) &&
        valid(s.refund,11) && s.refund>0 && (s.core===undefined || typeof s.core==='boolean')) ||
      new Set(sales.map(s=>s.from)).size!==sales.length)
    throw TypeError('核实金币、经验缺口、附加扣费、付费刷新次数、保留位和每格实际返价。');
  const xpBuys=Math.ceil(experienceLeft/4),xpCost=xpBuys*(4+xpSurcharge);
  const required=xpCost+purchases+2*paidRolls+reserve;
  const available=sales.filter(s=>!keep.includes(s.from));
  const refund=list=>list.reduce((n,s)=>n+s.refund,0);
  const maxCoins=coins+refund(available);
  const report={readOnly:true,coins,xpBuys,xpCost,required,maxCoins,
    shortBefore:Math.max(0,required-coins),shortfall:Math.max(0,required-maxCoins)};
  return report.shortfall ? {...report,feasible:false} :
    {...report,feasible:true,remaining:maxCoins-required+reserve};
}

// Read only the tiny XP fraction, once on a returned Chinese board. The
// suffix includes the slash and the entire denominator. The digit raster
// shifts with string width. A partial match is never an input receipt.
const progressFrames=new WeakMap();
export function bindXpFraction(slots,view) {
  if(!view.left && !view.top && view.stride===5120 && view.scale*880===1280 &&
      view.data?.length===1280*720*4)progressFrames.set(slots,new WeakRef(view.data));
}
const xpTargets={3:4,4:6,5:20,6:40,7:52,8:72,9:84};
const unpack=table=>Object.entries(table).map(([key,hash])=>{
  const [region,value]=key.split('/').map(Number);
  return {region,value,shape:Uint8Array.from(hash,d=>parseInt(d,16))};
});
const digitShapes=unpack({
  '0/1':'02211c800270149205811361',
  '0/2':'06703848017813d20d317fd9',
  '0/3':'187057a601a414e411474ee3',
  '0/6':'013016712d426ee6b55a4dd4',
  '16/0':'26722d5c1c0c2b0c3d4e2aa8',
  '16/2':'05931b5e012e01b41a712ddb',
  '16/3':'0482195b015b01bb022e1bc8',
  '16/4':'003002c018622d5c6ddf123a',
  '16/5':'04421b641b831a4d132d0bb9',
  '4/0':'098067858338833886672dc0',
  '4/1':'024005c011f011f000c00180',
  '4/2':'05605758215713b10b307ea9',
  '4/3':'07607686019506d521474cb2',
  '4/4':'002005601a4169a5bcda3364',
  '4/5':'023225416972467612444aa3',
  '4/6':'011115700a205be6b3191cd2',
  '4/7':'3703597510e100e028422a01',
  '4/8':'0781776668a55cc4a33a3cd2',
  '4/9':'0670955997681bf104901700',
  '8/0':'05813949562a673b372a2ce6',
  '8/2':'17823a29015812d22b314edb',
  '8/3':'16722848017712d6122a2dd5',
  '8/4':'003113901b204c77bded2277',
  '8/5':'034128533a71286702393df5',
  '8/6':'014002700b205fd5b43b3ee4',
  '8/7':'4645589600a203d109620a11',
  '8/8':'077168775a885dc6952d4ee5',
  '8/9':'0760958695663bf215b21a21'
});
const fractionShapes=unpack({
  '3/2':'023211300083046000b20a4104816aa40b41dae80a105293',
  '4/2':'0033003010a2088000d10c1114704ee51930b4270c305de3',
  '5/3':'00201740098300a2a4a1766303a011c2944518410972a44508005b0085442a20ddc24db4',
  '5/4':'01712860077010e0b5d26776017011b1943808100970a4381d015e1085473821bec32dd3',
  '6/3':'00500500098301b00c00566312813b00a4452830a6c1a4450c10c9f48544280041d12db4',
  '6/4':'10510310077010d10d11678602702b1094370920c4f1a4371e11fbf68667280131d03dd2',
  '7/3':'00403310076201c1c84159760260d8401245183183c104820c0010a22c6319018bb16ba5',
  '7/4':'10614430178210b1a7514a58038097501047094175c202b21c1011932c4219116dd17ecb',
  '8/3':'01504340276203a085b13976048123b102451830084014820b001d003c63170029006ba5',
  '8/4':'11935551089400c075c25957227023c010461821066003a21b101c102c42280029108eba',
  '9/3':'01602951003100e0d4b004510280a5b00a310710e8d04a840e11e0a3fcc92901bbb22384',
  '9/4':'10421650002000a193a2037011a0a7b218311551bbe35c781c20c1669ddd2a018dd22367'
});
function xpPatch(data,offset,width) {
  const patch=[];
  const blue=(x,y)=>data[4*(1280*y+x)+2];
  for(let y=626;y<638;y+=2){
    const bg=(blue(170,y)+blue(222,y)+blue(170,y+1)+blue(222,y+1))/4;
    if(bg<183)return;
    for(let x=178+offset;x<178+offset+width;x+=2){
      const ink=(blue(x,y)+blue(x+1,y)+blue(x,y+1)+blue(x+1,y+1))/4;
      patch.push(Math.min(15,Math.max(0,Math.round((bg-ink)/9))));
    }
  }
  return patch;
}
function xpError(patch,shape){
  if(patch?.length!==shape.length)return Infinity;
  let total=0;
  for(let i=0;i<patch.length;i++)total+=(patch[i]-shape[i])**2;
  return total/patch.length;
}
export function readXpFraction(slots,capacity){
  const data=progressFrames.get(slots)?.deref();
  if(!data || !Number.isInteger(capacity) || !Object.hasOwn(xpTargets,capacity))return;
  const target=xpTargets[capacity];
  const [best,other]=fractionShapes.filter(t=>t.region===capacity).map(t=>({
    size:t.value,error:xpError(xpPatch(data,t.value===3?12:16,t.value===2?16:24),t.shape)
  })).sort((a,b)=>a.error-b.error);
  if(!best || best.error>=6 || other && other.error-best.error<=12)return;
  const positions=best.size===4?[0,8]:best.size===3?[4]:[16];
  let current=0;
  for(const pos of positions){
    const part=xpPatch(data,pos===16?8:pos,8);
    const [a,b]=digitShapes.filter(t=>t.region===pos).map(t=>({
      digit:t.value,error:xpError(part,t.shape)
    })).sort((a,b)=>a.error-b.error);
    if(!a || !b || a.error>8 || b.error-a.error<=3)return;
    current=current*10+a.digit;
  }
  if(current>=target || best.size===4 && current<10)return;
  return {readOnly:true,current,target};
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

function readGlyph(pixel, x0, reduced, offsets=[-1,0,1]) {
  const labels = reduced ? cloudStrokes : glyphs;
  const scores = Array(10).fill(0);
  const deltas = reduced ? [-1, 0, 1] : [0];
  for (const dy of deltas) for (const dx of offsets) {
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
  // A narrow zero in a full-size balance can score close to eight.
  // Its uninterrupted dark channel must be enclosed by all four sides.
  // Do not apply this extra test to reduced images or saved-node labels.
  if(!reduced && x0>=1081 && value===0 && scores[8]===runner && best-runner>=.035) {
    const lit=(x,y)=>Math.min(...pixel(x0+x,y))>145;
    const centre=[4,5,6], rows=[608,609,610,611,612,613,614,615,616,617];
    if(centre.every(x=>lit(x,605) && lit(x,620)) &&
        rows.every(y=>lit(1,y) && lit(8,y) && centre.every(x=>Math.max(...pixel(x0+x,y))<72)))return 0;
  }
  // The tiny 8 and 0 often differ at only the center bar after downsampling.
  // Require two dark interiors and a solid light bridge between them.
  if (reduced && value === 8 && scores[0] === runner && best - runner >= .025) {
    const middle = y => [5, 6, 7].map(x => Math.min(...pixel(x0 + x, y)));
    const bridge = [611, 612, 613].some(y => Math.min(...middle(y)) > 125);
    if (bridge && [608, 617].every(y => Math.max(...middle(y)) < 76)) return 8;
  }
  return null;
}

// The saved standard run prints its node at a smaller size than a balance.
// This reads only the d-d field. It is not evidence of an active save,
// a selected mode or a usable button. The caller must check those separately.
export function readCurrencySavedNode(image) {
  if (image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4) return null;
  const gray=(x,y)=>{
    const p=4*(y*1280+x), d=image.data;
    return (d[p]+2*d[p+1]+d[p+2])/4;
  };
  // Require a bright dash with a clear gap above and below. A counter or
  // a single two-digit number in the same position must never be a node.
  for (const x of [1105,1106,1107]) {
    if (Math.max(gray(x,579),gray(x,580))<135 || gray(x,575)>96 || gray(x,583)>96) return null;
  }
  const digit=left=>readGlyph((x,y)=>{
    const u=left+(x+.5)*.71-.5, v=572+(y-604+.5)*13/18-.5;
    const i=Math.floor(u), j=Math.floor(v), fx=u-i, fy=v-j;
    const upper=gray(i,j)*(1-fx)+gray(i+1,j)*fx;
    const lower=gray(i,j+1)*(1-fx)+gray(i+1,j+1)*fx;
    const value=upper*(1-fy)+lower*fy;
    return [value,value,value];
  },0,false,[-1.5,-1,-.5,0,.5,1,1.5]);
  const plane=digit(1094), node=digit(1110);
  return plane>=1 && plane<=3 && node>=1 && node<=9 ? `${plane}-${node}` : null;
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
  if(Number.isSafeInteger(limit) && limit>(paidCost===undefined?7:6))
    throw new TypeError('单批付费刷新上限为 6 次，纯免费刷新最多 7 次。保留原预算，按新货架重新判断。');
  if (!Array.isArray(targets) || !targets.length ||
      !targets.every(x=>typeof x==='string' && Object.hasOwn(shopLabels,x)) ||
      !Number.isSafeInteger(reserve) || reserve<0 || reserve>999 ||
      !Number.isSafeInteger(limit) || limit<1 ||
      (paidCost!==undefined && paidCost!==2)) throw new TypeError('请核对目标、保留金额、次数、刷新费用。');
  const wanted=new Set(targets);
  let prior, pending, stopped, firstFree, language, last=-1, count=0, spent=0;
  return function check(view,capturedAt,lastInput,delayedShelf=false) {
    if (stopped) return stopped;
    const result=(mode,reason,extra={})=>({readOnly:true,mode,reason,count,spent,...extra});
    const stop=(mode,reason,extra)=>stopped=result(mode,reason,extra);
    if (!Number.isSafeInteger(capturedAt) || capturedAt<=last) return stop('review','old-frame');
    last=capturedAt;
    // When run by the live adapter the click is later than the decision
    // frame. Pin the first local acknowledgement once, while retaining
    // an absolute deadline. A later screenshot cannot reset the clock.
    if(pending)pending.released??=Number.isSafeInteger(lastInput) &&
      lastInput>=pending.at && lastInput<capturedAt ? lastInput : pending.at;
    const shop=view?.shop;
    if (view?.kind!=='preparation' || view.family!=='currency' || view.shopOpen!==true ||
        shop?.readOnly!==true || !['en','zh'].includes(shop.language) ||
        language && shop.language!==language) return stop('review','not-ordinary-store');
    language??=shop.language;
    const {coins,offers,soldOut,unresolved,freeRefresh=false}=shop;
    if (!Number.isSafeInteger(coins) || coins<0 || coins>999 || typeof freeRefresh!=='boolean' ||
        !Array.isArray(offers) || !Array.isArray(soldOut) || !Array.isArray(unresolved) ||
        !shop.complete || unresolved.length || offers.length+soldOut.length!==5 ||
        !offers.every(o=>verifiedCurrencyOffer(o,language)) ||
        [...offers.map(o=>o.id),...soldOut].sort().join('|')!=='s1|s2|s3|s4|s5') {
      prior=undefined;
      if (pending && capturedAt-pending.released<2400 && capturedAt-pending.at<=6500)
        return result('wait','transition');
      return stop('review','unclear-store');
    }
    const key=JSON.stringify(offers.map(o=>[o.id,o.name,o.cost]));
    const stable=prior?.key===key && prior.coins===coins && prior.free===freeRefresh &&
      prior.quote===shop.refreshCost && capturedAt-prior.at<=1600;
    prior={key,coins,free:freeRefresh,at:capturedAt,quote:shop.refreshCost};
    // A verified spinner may postpone a paid refresh. Still require a
    // changed, complete shelf, the exact charge, two fresh price reads
    // and the original hard ceiling. No extension for free or stale rolls.
    const delayed=pending && delayedShelf===true && pending.cost===2 && !freeRefresh &&
      shop.refreshCost===2 && !soldOut.length && pending.key!==key &&
      pending.coins-coins===2 && pending.released>pending.at;
    if (pending && (capturedAt-pending.released>(delayed?6000:3200) || capturedAt-pending.at>6500))
      return stop('review','missing-receipt');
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
