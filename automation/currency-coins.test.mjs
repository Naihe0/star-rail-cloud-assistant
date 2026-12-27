import test from 'node:test';
import assert from 'node:assert/strict';
import { readCurrencyShopCoins,checkCurrencyPurchase,createCurrencyShopSearch,currencyFunding } from './currency-coins.mjs';

test('funding totals only the specified sales without ranking the bench',()=>{
  const sales=[{from:2,refund:3,core:true},{from:4,refund:3,core:true},{from:6,refund:2}];
  const opts={coins:19,sales,paidRolls:6,reserve:8};
  const a=currencyFunding(opts);
  assert.equal(a.required,20);
  assert.equal(a.remaining,15);
  assert.equal(a.fundingSlots,undefined);
  assert.equal(a.spareSlots,undefined);
  assert.deepEqual(currencyFunding({...opts,sales:[...sales].reverse()}),a);
  assert.equal(currencyFunding({...opts,sales:sales.slice(2)}).remaining,9);
  assert.equal(currencyFunding({...opts,keep:[2,4]}).remaining,9);
  assert.equal(currencyFunding({...opts,sales:[]}).shortfall,1);
  assert.deepEqual(sales.map(s=>s.from),[2,4,6]);
});

test('round the experience deficit up and keep the intended tenth unit out of the budget',()=>{
  const a=currencyFunding({coins:32,experienceLeft:64});
  assert.equal(a.xpBuys,16);
  assert.equal(a.shortfall,32);
  const opts={coins:52,experienceLeft:62,keep:[3],
    sales:[{from:1,refund:4},{from:2,refund:4},{from:3,refund:11}]};
  const b=currencyFunding(opts);
  assert.equal(b.xpCost,64);
  assert.equal(b.maxCoins,60);
  assert.equal(b.shortfall,4);
  assert.equal(b.feasible,false);
  assert.equal(b.fundingSlots,undefined);
  assert.equal(currencyFunding({...opts,coins:56}).feasible,true);
  assert.equal(currencyFunding({...opts,coins:56,purchases:1}).feasible,false);
  assert.equal(currencyFunding({...opts,xpSurcharge:1}).shortfall,20);
  assert.equal(currencyFunding({...opts,keep:[]}).feasible,true);
  for(const patch of [{coins:-1},{reserve:1.1},{experienceLeft:97},{sales:[opts.sales[0],opts.sales[0]]},
    {keep:[0]},{sales:[{}]},{xpSurcharge:3},{paidRolls:-1},{sales:Array(2)}])
    assert.throws(()=>currencyFunding({...opts,...patch}),TypeError);
});

const searchOptions={targets:['飞霄','镜流'],reserve:10,limit:3,paidCost:2};
const store=(coins, name='真珠', cost=1, change={})=>({
  kind:'preparation',family:'currency',shopOpen:true,shop:{
    readOnly:true,language:'en',coins,complete:true,soldOut:[],unresolved:[],refreshCost:change.freeRefresh?0:2,
    offers:[{id:'s1',name,cost},...['s2','s3','s4','s5'].map(id=>({id,name:'灵砂',cost:1}))],
    ...change,
  }});

test('a search needs stable stock and a matching debit for every refresh, and stops at the first target',()=>{
  const next=createCurrencyShopSearch(searchOptions);
  assert.equal(next(store(20),0).mode,'wait');
  assert.equal(next(store(20),200).mode,'candidate');
  assert.equal(next(store(20),400).mode,'wait');
  assert.equal(next(store(20),600).mode,'wait');
  assert.equal(next(store(18),800).mode,'wait');
  assert.equal(next(store(18,'花火',2),1000).mode,'wait');
  assert.equal(next(store(18,'花火',2),1200).mode,'candidate');
  assert.equal(next(store(16,'飞霄',3),1450).mode,'wait');
  const end=next(store(16,'飞霄',3),1550);
  assert.equal(end.mode,'found');
  assert.equal(end.spent,4);
  assert.equal(end.count,2);
  assert.equal(end.hits[0].id,'s1');
  assert.equal(next(store(16),1700).mode,'found');
});

test('a delayed refresh counts from the first acknowledgement with a fixed ceiling',()=>{
  function start(){
    const next=createCurrencyShopSearch(searchOptions);
    next(store(20),1);
    assert.equal(next(store(20),200).mode,'candidate');
    return next;
  }
  const good=start(),hit=store(18,'飞霄',3);
  assert.equal(good(hit,2430,1400).mode,'wait');
  assert.equal(good(hit,3680,1400).mode,'found');
  const late=start();
  late(hit,3200,920);
  assert.equal(late(hit,4300,4150).reason,'missing-receipt');
  assert.equal(start()(hit,6740,6150).reason,'missing-receipt');
  assert.equal(start()(hit,4250,4690).reason,'missing-receipt');
});

test('only an exact changed paid shelf survives a verified spinner inside the original hard cap',()=>{
  const start=()=>{
    const check=createCurrencyShopSearch(searchOptions);
    check(store(20),10);
    assert.equal(check(store(20),200).mode,'candidate');
    return check;
  };
  const hit=store(18,'飞霄',3),check=start();
  assert.equal(check(hit,5010,450,true).mode,'wait');
  const end=check(hit,5230,450,true);
  assert.equal(end.mode,'found');
  assert.equal(end.spent,2);
  assert.equal(end.count,1);
  assert.equal(start()(hit,5010,450,false).reason,'missing-receipt');
  assert.equal(start()(hit,5010,undefined,true).reason,'missing-receipt');
  assert.equal(start()(hit,6710,2500,true).reason,'missing-receipt');
  for(const v of [store(18),store(16,'飞霄',3),store(18,'飞霄',3,{freeRefresh:true}),
      store(18,'飞霄',3,{refreshCost:3})]){
    assert.equal(start()(v,5010,450,true).reason,'missing-receipt');
  }
});

test('no transition from free to paid, concealed slots, old frames, unexpected charges or lost replies',()=>{
  for (const change of [{limit:8},{paidCost:1},{targets:[]},{targets:['unknown']},{reserve:-1}]) {
    assert.throws(()=>createCurrencyShopSearch({...searchOptions,...change}));
  }
  const free=store(20,'真珠',1,{freeRefresh:true});
  assert.throws(()=>createCurrencyShopSearch({...searchOptions,limit:7}),/付费刷新上限为 6 次/);
  assert.throws(()=>createCurrencyShopSearch({...searchOptions,limit:8,paidCost:undefined}),/纯免费刷新最多 7 次/);
  const grant=createCurrencyShopSearch({...searchOptions,limit:7,paidCost:undefined});
  grant(free,100);
  assert.equal(grant(free,200).cost,0);
  grant(store(20,'花火',2),300);
  assert.equal(grant(store(20,'花火',2),400).reason,'price-change');
  const next=createCurrencyShopSearch(searchOptions);
  next(free,100);
  assert.equal(next(free,200).cost,0);
  next(store(20,'花火',2),300);
  assert.equal(next(store(20,'花火',2),400).reason,'price-change');
  for (const [row,reason,at,opts] of [
    [store(11),'reserve',200],[store(20),'old-frame',100],
    [store(20),'price-change',200,{paidCost:undefined}],
    [store(20,'真珠',1,{unresolved:['s3']}),'unclear-store',300],
    [store(20,'真珠',2),'unclear-store',300],[{},'not-ordinary-store',300],
    [store(20,'真珠',1,{refreshCost:undefined}),'unverified-price',300],
  ]) {
    const check=createCurrencyShopSearch({...searchOptions,...opts});
    check(row,100);
    assert.equal(check(row,at).reason,reason);
  }
  for (const row of [store(20),store(18),store(17,'花火',2),store(20,'花火',2)]){
    const check=createCurrencyShopSearch(searchOptions);
    check(store(20),0);
    assert.equal(check(store(20),100).mode,'candidate');
    check(row,450);
    assert.equal(check(row,650).mode,'wait');
    assert.equal(check(row,4000).mode,'review');
    assert.equal(check(store(18,'花火',2),4200).mode,'review');
  }
});

test('a price or a position alone cannot confirm a debit before refresh',()=>{
  const base={kind:'preparation',family:'currency',shopOpen:true,shop:{readOnly:true,language:'en',coins:31,
    offers:[{id:'s2',name:'遐蝶',cost:3},{id:'s5',name:'遐蝶',cost:3}],
    unresolved:['s4'],soldOut:['s1','s3']}};
  const changed=fields=>({...base,shop:{...base.shop,...fields}});
  const spent=changed({coins:28,offers:base.shop.offers.slice(1),soldOut:['s1','s2','s3']});
  assert.equal(checkCurrencyPurchase(base,spent,'s2').status,'debited');
  assert.equal(checkCurrencyPurchase(base,base,'s2').status,'unchanged');
  for (const [after,id] of [[spent,'s5'],[spent,'s4'],[null,'s2'],[changed({coins:28}),'s2'],
    [changed({...spent.shop,coins:29}),'s2'],[changed({...spent.shop,unresolved:['s4','s2']}),'s2'],
    [changed({...spent.shop,offers:[{id:'s5',name:'镜流',cost:3}]}),'s2']]) {
    assert.deepEqual(checkCurrencyPurchase(base,after,id),{status:'review',readOnly:true});
  }
});

const shop = { kind: 'preparation', family: 'currency', shopOpen: true, shop: { readOnly: true } };
// Minimal synthetic image. A thin sloped cap distinguishes a one from a
// random vertical line. No player information or game screenshots required.
function balance(count, { omit = -1, iconOffset = 0, ink = 194 } = {}) {
  const width = 1280, height = 720;
  const data = new Uint8ClampedArray(width * height * 4);
  const put = (x, y, rgb) => data.set(rgb, (y * width + x) * 4);
  const x = [0, 1074, 1067, 1061][count] + iconOffset;
  for (let j = -8; j <= 8; j++) for (let i = -9; i <= 9; i++) put(x + i, 612 + j, [222, 164, 55]);
  for (let n = 0; n < count; n++) {
    if (omit === n) continue;
    const column = [0, 1094, 1087, 1081][count] + n * 13;
    for (let j = 0; j < 18; j++) {
      for (let i = ([6, 5, 3, 3, 4][j] ?? 6); i <= 7; i++) put(column + i, 604 + j, [ink, ink, ink]);
    }
  }
  return { width, height, data };
}

test('a narrow zero needs an unbroken interior between both rims of the balance',()=>{
  const frame=balance(3,{omit:1});
  const rows=[[0,0,96,176,176,176,176,96],[0,90,185,198,205,200,200,186,94],
    [80,190,195,178,85,80,147,205,190,115],[135,205,166,144,40,45,86,144,185,130],
    [186,200,110,28,24,26,26,88,200,196]];
  const put=(x,y,v)=>frame.data.set([v,v,v,255],4*(1280*(604+y)+1094+x));
  for(let y=0;y<18;y++)for(let x=0;x<13;x++)put(x,y,rows[Math.min(4,y,17-y)][x]??28);
  assert.equal(readCurrencyShopCoins(frame,shop),101);
  for(let x=3;x<=7;x++)put(x,8,89);
  assert.equal(readCurrencyShopCoins(frame,shop),null);
});

test('shop balance needs a coin, the correct digit count and a clear shop', () => {
  for (const [digits, value] of [[1, 1], [2, 11], [3, 111]]) {
    assert.equal(readCurrencyShopCoins(balance(digits), shop), value);
    assert.equal(readCurrencyShopCoins(balance(digits, { omit: 0 }), shop), null);
    assert.equal(readCurrencyShopCoins(balance(digits, { ink: 68 }), shop), null);
  }
  assert.equal(readCurrencyShopCoins(balance(2, { iconOffset: -16 }), shop), null);
  for (const change of [{ shopOpen: false }, { kind: 'currencyNotice' }, { shop: {} }, { family: 'relic' }]) {
    assert.equal(readCurrencyShopCoins(balance(2), { ...shop, ...change }), null);
  }
  assert.equal(readCurrencyShopCoins(null, shop), null);
  assert.equal(readCurrencyShopCoins(balance(2), null), null);
});
