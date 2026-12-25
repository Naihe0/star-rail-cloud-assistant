import test from 'node:test';
import assert from 'node:assert/strict';
import { readCurrencyShopCoins,checkCurrencyPurchase,createCurrencyShopSearch } from './currency-coins.mjs';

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

test('no transition from free to paid, concealed slots, old frames, unexpected charges or lost replies',()=>{
  for (const change of [{limit:8},{paidCost:1},{targets:[]},{targets:['unknown']},{reserve:-1}]) {
    assert.throws(()=>createCurrencyShopSearch({...searchOptions,...change}));
  }
  const free=store(20,'真珠',1,{freeRefresh:true});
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
