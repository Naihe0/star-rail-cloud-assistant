import test from 'node:test';
import assert from 'node:assert/strict';
import {createCurrencyPreparation,prepareCurrencyTurn,reviewCurrencyTurn,resolveCurrencyOrder,currencyBoardNotes} from './currency-prep.mjs';
import {readCurrencySlots,checkCurrencySwap,bindSkippedOffer,inspectMergeOffers} from './currency-placement.mjs';
import {createCurrencyGather} from './currency-rewards.mjs';
import {bindXpFraction,readXpFraction} from './currency-coins.mjs';

const cards=[['真珠',1],['镜流',3],['灵砂',1],['昔涟',4],['长夜月',1]]
  .map(([name,cost],i)=>({id:'s'+(i+1),name,cost}));
const count=s=>s.split('+').length-1;
const board=({coins=30,sold=[],capacity=3,front='++..',back='+.....',bench='..+......',open=true}={})=>({
  kind:'preparation',family:'currency',shopOpen:open,
  ...(open?{shop:{language:'en',readOnly:true,coins,complete:true,unresolved:[],soldOut:sold,
    offers:cards.filter(o=>!sold.includes(o.id))}}:{}),
  level:{readOnly:true,capacity,cost:4},
  slots:{readOnly:true,front,back,bench,deployed:count(front+back),benchUsed:count(bench)},
});
const base={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',pendingChoice:false,
  reserve:10,before:board(),buy:cards.slice(0,2)};
const review={node:'ordinary',drops:'collected',boxes:'none',equipment:'checked',bench:'checked',shop:board().shop};
const plan={...base,review,levelTo:4,maxXp:3,startBattle:true,formationReady:true,goalConditionsMet:true,
  deploy:[{from:'s1',name:'真珠',row:'back',slot:2}]};
const a={coins:29,sold:['s1'],bench:'+.+......'};
const b={coins:26,sold:['s1','s2'],bench:'+++......'};
const c={...b,coins:22};
const d={...b,coins:18,capacity:4};
const e={...d,open:false};
const f={...e,back:'++....',bench:'.++......'};
const hyBoard=(coins=74,capacity=8,open=true,onField=false)=>{
  const v=board({coins,capacity,open,front:'++++',back:onField?'+++++.':'++++..',
    bench:coins===74 || onField?'++++.+...':'++++++...',sold:coins===74?[]:['s1']});
  if(coins===74)v.shop.offers[0]={id:'s1',name:'风堇',cost:4};
  if(!open)v.boardCoins=coins;
  return v;
};
const recruit={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',pendingChoice:false,
  before:hyBoard(),reserve:14,review,formationReady:true,goalConditionsMet:true,startBattle:true,
  order:{name:'风堇',row:'back',experienceLeft:56}};
const player=(p,prepare=createCurrencyPreparation)=>{
  const check=prepare(p);
  let time=0;
  return (v,delay=200)=>{
    const r=check(v,time+=delay);
    if(r.mode!=='wait')return r;
    return check(v,time+=200);
  };
};

const drop={x:975,y:218,tone:'blue'};
test('a readable full fraction gives a passive level budget only on a bound current board',()=>{
  const v=board({coins:52,capacity:9});
  v.shop.language='zh';
  const data=new Uint8Array(1280*720*4).fill(220);
  function raster(hash,x,width){
    for(const [i,c]of [...hash].entries()){
      const left=x+2*(i%width),top=626+2*Math.floor(i/width);
      for(const u of [0,1])for(const j of [0,1])
        data[4*((top+j)*1280+left+u)+2]=220-9*parseInt(c,16);
    }
  }
  raster('06703848017813d20d317fd9',178,4);
  raster('17823a29015812d22b314edb',186,4);
  raster('10421650002000a193a2037011a0a7b218311551bbe35c781c20c1669ddd2a018dd22367',194,12);
  const canvas={left:0,top:0,scale:1280/880,stride:5120,data};
  bindXpFraction(v.slots,{...canvas,left:1});
  assert.equal(readXpFraction(v.slots,9),undefined);
  bindXpFraction(v.slots,canvas);
  assert.deepEqual(currencyBoardNotes(v,base).levelBudget,{readOnly:true,current:22,target:84,
    experienceLeft:62,xpBuys:16,xpCost:64,coins:52,shortfall:12,xpSurcharge:0});
  assert.equal(currencyBoardNotes(v,{...base,xpSurcharge:1}).levelBudget.shortfall,28);
  assert.equal(currencyBoardNotes({...v,boardCoins:999},base).levelBudget.coins,52);
  for(const cfg of [{...base,version:'4.7'},{...base,runMode:'overclock'},{}])
    assert.equal(currencyBoardNotes(v,cfg)?.levelBudget,undefined);
  assert.equal(currencyBoardNotes({...v,ui:{covered:true}},base),undefined);
  assert.equal(readXpFraction({...v.slots},9),undefined);
  assert.equal(readXpFraction(v.slots,8),undefined);
  assert.equal(readXpFraction(v.slots,10),undefined);
  raster('0'.repeat(24),186,4);
  assert.equal(readXpFraction(v.slots,9),undefined);
  raster('17823a29015812d22b314edb',186,4);
  raster('0'.repeat(72),194,12);
  assert.equal(readXpFraction(v.slots,9),undefined);
});
test('sales intended to fund a level require a retained unit and enough gold before any input',()=>{
  const before=board({capacity:9,front:'++++',back:'+++++.',bench:'+++......',coins:52});
  before.shop.language='zh';
  const funding={...base,buy:[],before,reserve:0,keep:[3],
    sell:[1,2].map(from=>({from,name:'刃',verified:true})),
    review:{...review,fundLevel:{levelTo:10,from:3,experienceLeft:62}}};
  assert.throws(()=>prepareCurrencyTurn(funding),/64 金.*差 4 金/);
  before.shop.coins=56;
  assert.equal(typeof prepareCurrencyTurn(funding),'function');
  assert.throws(()=>prepareCurrencyTurn({...funding,keep:[]}),/保留的上阵位/);
  before.shop.coins=64;
  assert.equal(typeof prepareCurrencyTurn(funding),'function');
  assert.equal(typeof prepareCurrencyTurn({...funding,review}),'function');
});
test('two shop stars prompt an afterBench check without editing the purchase plan',()=>{
  const v=board(),data=new Uint8Array(1280*720*4);
  v.shop.language='zh';
  const canvas={scale:1280/880,stride:5120,data,top:0,left:0};
  const patch=(slot,side)=>{
    const x=326+179*(slot-1)+side*9;
    for(let y=39;y<=55;y++)for(let i=-8;i<=8;i++){
      const white=Math.abs(y-47)+Math.abs(i)<7;
      data.set(white?[254,251,204]:[254,187,82],4*(x+i+1280*y));
    }
  };
  patch(1,-1);
  assert.equal(inspectMergeOffers(canvas,v.shop),undefined);
  patch(4,-1);patch(4,1);
  assert.equal(inspectMergeOffers(canvas,{...v.shop,language:'en'}),undefined);
  assert.equal(inspectMergeOffers(canvas,{...v.shop,offers:[cards[0]]}),undefined);
  v.mergeOffers=inspectMergeOffers(canvas,v.shop);
  assert.deepEqual(currencyBoardNotes(v).checkAfterBench,['s4']);
  assert.equal(currencyBoardNotes({...v,pendingChoice:true}),undefined);
  assert.equal(v.shop.offers[3].afterBench,undefined);
});

test('an Aha crescent prompts a reserve check, without filling in any order',()=>{
  const data=new Uint8Array(1280*720*4),canvas={data,scale:1280/880,stride:5120,top:0,left:0};
  const v=board();
  v.shop={...v.shop,language:'zh',offers:[{id:'s2',name:'星神★阿哈',cost:4}]};
  for(let y=25;y<54;y++)for(let x=489;x<522;x++)
    data.set([242,55,110],4*(1280*y+x));
  assert.equal(inspectMergeOffers(canvas,v.shop),undefined);
  for(let y=39;y<54;y++)for(let x=491;x<497;x++)
    data.set([253,185,231],4*(1280*y+x));
  v.mergeOffers=inspectMergeOffers(canvas,v.shop);
  assert.deepEqual(currencyBoardNotes(v).checkAfterBench,['s2']);
  assert.match(currencyBoardNotes(v).copyReminder,/afterBench/);
  assert.equal(v.shop.offers[0].afterBench,undefined);
  v.shop.offers[0].name='镜流';
  assert.equal(inspectMergeOffers(canvas,v.shop),undefined);
});
test('a single exact debit waits for the incoming portrait without reissuing the buy',()=>{
  const order={...base,buy:[cards[0]]};
  const run=player(order),flying=board({...a,bench:base.before.slots.bench});
  assert.equal(run(board()).kind,'buy');
  assert.equal(run(flying,390).reason,'purchase-landing');
  assert.equal(run(flying,510).reason,'purchase-landing');
  const landed=run(board(a));
  assert.equal(landed.mode,'done');
  assert.equal(landed.count,1);
  assert.equal(landed.spent,1);
  for(const [v,ms] of [[flying,2500],[board({...a,bench:'.++......'}),300],
    [board({...a,bench:'..+......',coins:28}),300],[board({...a,bench:'..+......',capacity:4}),300]]){
    const reject=player(order);
    assert.equal(reject(board()).kind,'buy');
    assert.equal(reject(v,ms).reason,'unexpected-purchase');
  }
});

test('an exact debit with stock still visible reports the evidence without confirming or buying twice',()=>{
  const run=player({...base,buy:[cards[0]]});
  assert.equal(run(board()).kind,'buy');
  const result=run(board({...a,sold:[]}));
  assert.equal(result.reason,'unexpected-purchase');
  assert.deepEqual(result.report,{id:'s1',quoted:1,debit:1,benchMatched:true,visible:cards[0]});
  assert.equal(result.count,0);
  assert.equal(run(board(a)),result);
});

test('the first decision includes observed bench stars, without creating a sale order',()=>{
  const v=board();
  v.shop.language='zh';
  v.benchUpgrades={readOnly:true,bySlot:{3:2}};
  assert.deepEqual(currencyBoardNotes(v,base),{readOnly:true,benchStars:{3:2}});
  assert.equal(currencyBoardNotes({...v,ui:{covered:true}},base),undefined);
  assert.equal(currencyBoardNotes({...v,benchUpgrades:undefined},base),undefined);
});

test('an unread bought slot with a debit can only yield evidence, never the next input',()=>{
  const before=board();
  before.shop.language='zh';
  const make=()=>{
    const next=createCurrencyPreparation({...base,before});
    next(before,10);
    assert.equal(next(before,240).kind,'buy');
    return next;
  };
  const after=(tint=10,coins=29)=>{
    const v=board({...a,coins});
    Object.assign(v.shop,{language:'zh',complete:false,soldOut:[],unresolved:['s1']});
    const data=new Uint8Array(880*495*4);
    for(let y=42;y<150;y++)for(let x=170;x<280;x++)data.set([220,tint,15],4*(x+880*y));
    bindSkippedOffer(v.slots,{data,scale:1,left:0,top:0,stride:880*4},v.shop);
    return v;
  };
  const next=make();
  for(const t of [590,850,1410])assert.equal(next(after(),t).mode,'wait');
  assert.equal(next(after(72),1840).reason,'reading-paid-slot');
  assert.equal(next(after(194),2090).reason,'reading-paid-slot');
  const result=next(after(194),2290);
  assert.equal(result.reason,'unexpected-purchase');
  assert.deepEqual(result.report,{id:'s1',quoted:1,debit:1,benchMatched:true,visible:null,unresolved:['s1']});
  assert.equal(result.count,0);
  assert.equal(next(before,2800),result);
  const invalid=make();
  for(const t of [1900,2100])assert.equal(invalid(after(90,30),t).mode,'wait');
});

test('a closed search checks the last shop and fresh quote before its first roll',()=>{
  const before={...board({open:false}),language:'zh',boardCoins:30,
    rewards:{clear:true,drops:[],readOnly:true}};
  const open=board();
  const shop={...open.shop,language:'zh',freeRefresh:false,refreshCost:2,locked:false};
  const p={...base,buy:[],before,review:{shop},search:{targets:['花火'],limit:2,reserve:20,paidCost:2}};
  const first=(overrides={},plan=p)=>{
    const run=prepareCurrencyTurn(plan),after={...open,shop:{...shop,...overrides}};
    assert.equal(run(before,100).mode,'wait');
    assert.equal(run(before,450).kind,'show');
    assert.equal(run(after,850).mode,'wait');
    return run(after,1140);
  };
  const paid=first();
  assert.deepEqual([paid.kind,paid.count,paid.cost],['refresh',1,2]);
  const found=first({},{...p,search:{...p.search,targets:['镜流']}});
  assert.deepEqual([found.mode,found.reason,found.spent],['review','target-found',0]);
  for(const changed of [{coins:29},{locked:true},{freeRefresh:true,refreshCost:0},
      {offers:cards.slice(1),soldOut:['s1']}]){
    const out=first(changed);
    assert.equal(out.mode,'review');
    assert.equal(out.spent,0);
  }
  const free={freeRefresh:true,refreshCost:0};
  assert.equal(first(free,{...p,review:{shop:{...shop,...free}}}).cost,0);
  for(const bad of [{review:{}},{review:{shop:{...shop,locked:true}}},{review:{shop:{...shop,coins:31}}},
    {before:{...before,rewards:{clear:false,drops:[],readOnly:true}}},{hide:true},
    {search:{targets:['花火'],limit:2,reserve:20}},{runMode:'overclock'}])
    assert.throws(()=>prepareCurrencyTurn({...p,...bad}),/闭店搜牌|完整计划/);
});

test('a reviewed tea break allows a bounded shelf search but never an alternate entrance',()=>{
  const v={...board(),alternate:'tea-break'};
  Object.assign(v.shop,{language:'zh',freeRefresh:true,refreshCost:0});
  const query={...base,before:v,buy:[],review:{drops:'none'},
    search:{targets:['飞霄'],limit:3,reserve:10}};
  const run=player(query,prepareCurrencyTurn);
  assert.equal(run(v).kind,'refresh');
  const next=structuredClone(v);
  next.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
  assert.equal(run(next).reason,'target-found');
  const changed=player(query);
  assert.equal(changed(v).kind,'refresh');
  assert.equal(changed({...next,alternate:undefined}).reason,'changed-control');
  for(const override of [{review:{}},{hide:true,search:undefined},{collect:true},
     {levelTo:4,xpBuys:1},{startBattle:true,formationReady:true,goalConditionsMet:true}])
    assert.throws(()=>prepareCurrencyTurn({...query,...override}));
});
const tray=(orbs=[],coins=30)=>({...board({open:false}),boardCoins:coins,
  rewards:{readOnly:true,clear:!orbs.length,drops:orbs}});

test('preflight identifies the affected row, conflicting seat and other starred sale targets',()=>{
  const before=board({capacity:4,bench:'+++......'});
  before.shop.language='zh';
  const sell=[{from:2,name:'波提欧',verified:true},{from:1,name:'奈何',verified:true}];
  const p={...base,before,buy:[],review};
  assert.throws(()=>prepareCurrencyTurn({...p,deploy:[{from:3,name:'三月七',row:'front',slot:3}]}),
    /三月七.*前排.*图鉴.*后排/);
  assert.throws(()=>prepareCurrencyTurn({...p,sell,deploy:[{from:2,name:'爻光',row:'back',slot:2}]}),
    /第 2 格同时用于出售和上阵/);
  before.benchUpgrades={readOnly:true,bySlot:{1:2,2:2,3:2}};
  assert.throws(()=>prepareCurrencyTurn({...p,sell}),e=>
    e instanceof TypeError && /第 2 格有 2 星标记.*第 1 格 2 星/.test(e.message) && !e.message.includes('第 3 格'));
});

test('one obscured field slot only waits for a fresh board with the original positions',()=>{
  const dim=board({front:'++.?'});
  dim.slots.deployed=null;
  const run=createCurrencyPreparation(base);
  assert.equal(run(dim,1).reason,'reading-field');
  assert.equal(run(board(),220).mode,'wait');
  assert.equal(run(board(),450).kind,'buy');
  const late=createCurrencyPreparation(base);
  assert.equal(late(dim,1).mode,'wait');
  assert.equal(late(dim,1201).reason,'unclear-board');
  for(const change of [v=>v.shop.coins--,v=>v.slots.front='++??',v=>v.slots.back='++....',
    v=>v.shop.offers.pop(),v=>v.slots.bench='.........',v=>v.level.cost=3]){
    const v=structuredClone(dim);
    change(v);
    assert.equal(createCurrencyPreparation(base)(v,1).reason,'unclear-board');
  }
  const moved=createCurrencyPreparation(base);
  moved(dim,1);
  const other=board({front:'+..+'});
  assert.equal(moved(other,300).mode,'wait');
  assert.equal(moved(other,500).reason,'different-board');
});

test('a reviewed unknown item stays untouched while a different offer is bought and verified',()=>{
  const shelf=({paid=false,change=0}={})=>{
    const v=board(paid?a:{});
    Object.assign(v.shop,{language:'zh',complete:false,unresolved:['s5'],
      offers:v.shop.offers.filter(o=>o.id!=='s5')});
    const data=new Uint8Array(880*495*4);
    for(let y=42;y<150;y++)for(let x=665;x<770;x++)
      data.set([180,change,20],4*(x+880*y));
    bindSkippedOffer(v.slots,{data,scale:1,left:0,top:0,stride:880*4},v.shop);
    return v;
  };
  const p={...base,before:shelf(),buy:[cards[0]],review:{drops:'collected',unknownOffersChecked:true}};
  for(const patch of [{before:structuredClone(p.before)},{review:{}},{review:{drops:'none'}},
    {buy:[cards[4]]},{refresh:{cost:2}},{levelTo:4,maxXp:2}])
    assert.throws(()=>prepareCurrencyTurn({...p,...patch}));
  const good=player(p,prepareCurrencyTurn);
  assert.equal(good(shelf()).id,'s1');
  assert.equal(good(shelf({paid:true})).mode,'done');
  const fixed={...p,xpBuys:1,levelTo:4};
  const xp=player(fixed,prepareCurrencyTurn);
  assert.equal(xp(shelf()).id,'s1');
  assert.equal(xp(shelf({paid:true})).kind,'xp');
  const grown=shelf({paid:true});
  grown.level.capacity=4;
  grown.shop.coins-=4;
  assert.equal(xp(grown).mode,'done');
  const rescan=player(fixed,prepareCurrencyTurn);
  assert.equal(rescan(shelf()).kind,'buy');
  assert.equal(rescan(shelf({paid:true})).kind,'xp');
  assert.equal(rescan(shelf({paid:true,change:110}),2900).reason,'changed-skip');
  const sale={from:3,name:'真珠',verified:true};
  assert.doesNotThrow(()=>prepareCurrencyTurn({...fixed,sell:[sale]}));
  assert.throws(()=>prepareCurrencyTurn({...fixed,sell:[{...sale,returnEquipment:1}]}),/退回装备.*单独提交/);
  const changed=player(p,prepareCurrencyTurn);
  assert.equal(changed(shelf({change:105})).reason,'changed-skip');
  const later=player(p,prepareCurrencyTurn);
  assert.equal(later(shelf()).id,'s1');
  assert.equal(later(shelf({paid:true,change:107})).mode,'wait');
  assert.equal(later(shelf({paid:true,change:107}),2800).reason,'changed-skip');
  const debit=player(p,prepareCurrencyTurn),wrong=shelf({paid:true});
  wrong.shop.coins-=2;
  debit(shelf());
  assert.equal(debit(wrong).reason,'unexpected-purchase');
});
test('two different shelves with a fifth special can acknowledge just one free refresh or close after victory',()=>{
  const partial=(newOffers=false,green=0)=>{
    const v=board(),shop=v.shop;
    Object.assign(shop,{language:'zh',complete:false,freeRefresh:!newOffers,refreshCost:newOffers?2:0,
      unresolved:['s5'],offers:cards.slice(0,4)});
    if(newOffers)shop.offers=shop.offers.map((o,i)=>({...shop.offers[3-i],id:o.id}));
    const data=new Uint8Array(880*495*4);
    for(let y=42;y<150;y++)for(let x=665;x<770;x++)data.set([190,green,40],4*(x+880*y));
    bindSkippedOffer(v.slots,{data,scale:1,left:0,top:0,stride:880*4},shop);
    return v;
  };
  const before=partial(),win=board({open:false});
  const gather=()=>createCurrencyGather({...base,before,buy:undefined,collect:true,finalNode:false},win);
  const sale={...base,before,buy:[],review:{drops:'none',unknownOffersChecked:true},refresh:{cost:0}};
  assert.throws(()=>prepareCurrencyTurn({...sale,sell:[{from:3,name:'真珠',verified:true}]}),/s5.*单独出售/);
  assert.throws(()=>prepareCurrencyTurn({...base,before:{...board(),level:undefined}}),/未读到等级/);
  const start=()=>{
    const run=prepareCurrencyTurn(sale);
    assert.equal(run(before,1).mode,'wait');
    assert.equal(run(partial(),200).kind,'refresh');
    return run;
  };
  const run=start();
  assert.equal(run(partial(true),500).mode,'wait');
  assert.equal(run(partial(true,110),740).mode,'wait');
  const final=run(partial(true,110),1000);
  assert.equal(final.reason,'new-shop');
  assert.equal(final.rolls,1);
  assert.equal(final.spent,0);
  const debit=partial(true);
  debit.shop.coins=29;
  for(const other of [partial(),structuredClone(partial(true)),debit]){
    assert.equal(start()(other,3000).reason,'unclear-store');
  }
  const take=gather();
  assert.equal(take(before,1).mode,'wait');
  assert.equal(take(partial(false,110),200).mode,'wait');
  assert.equal(take(partial(false,110),400).mode,'wait');
  assert.equal(take(partial(false,110),600).kind,'hide');
  const unknown=gather();
  unknown(before,1);
  assert.equal(unknown(structuredClone(before),3500).reason,'different-board');
});
test('a reviewed gap shortens a standalone search to one free reroll and returns the next shelf',()=>{
  function shelf(change=0,complete=false) {
    const v=board();
    Object.assign(v.shop,{language:'zh',freeRefresh:true,refreshCost:0,complete});
    if(complete)return v;
    v.shop.unresolved=['s5'];
    v.shop.offers.pop();
    const data=new Uint8Array(880*495*4);
    for(let y=42;y<150;y++)for(let x=665;x<770;x++)
      data.set([180,change,20],4*(x+880*y));
    bindSkippedOffer(v.slots,{data,scale:1,left:0,top:0,stride:880*4},v.shop);
    return v;
  }
  const p={...base,before:shelf(),buy:[],review:{drops:'none',unknownOffersChecked:true},
    search:{targets:['飞霄'],limit:6,paidCost:2}};
  const paid=shelf();
  Object.assign(paid.shop,{freeRefresh:false,refreshCost:2});
  for(const patch of [{before:paid},{before:structuredClone(p.before)},{review:{drops:'none'}},
    {runMode:'overclock'},{before:{...p.before,alternate:'tea-break'}},{reserve:31},
    {startBattle:true,formationReady:true,goalConditionsMet:true},{hide:true},
    {search:{targets:['真珠'],limit:1}},{search:{targets:['未知'],limit:1}}])
    assert.throws(()=>prepareCurrencyTurn({...p,...patch}));
  for(const altered of [paid,shelf(110),structuredClone(p.before)]){
    const check=prepareCurrencyTurn(p);
    assert.equal(check(shelf(),100).mode,'wait');
    assert.equal(check(altered,300).reason,'changed-skip');
  }
  for(const complete of [false,true]){
    const check=prepareCurrencyTurn(p);
    assert.equal(check(shelf(),100).mode,'wait');
    const hit=check(shelf(),300);
    assert.deepEqual([hit.kind,hit.cost],['refresh',0]);
    // Late decoding of the fifth card alone must not confirm the reroll.
    const resolved=shelf(0,true);
    assert.equal(check(resolved,500).mode,'wait');
    assert.equal(check(resolved,700).mode,'wait');
    const next=shelf(0,complete);
    next.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
    next.shop.offers[1]={id:'s2',name:'真珠',cost:1};
    assert.equal(check(next,900).mode,'wait');
    const receipt=check(next,1100);
    assert.deepEqual([receipt.mode,receipt.reason,receipt.rolls,receipt.spent],['review','new-shop',1,0]);
    assert.equal(check(shelf(),1300),receipt);
  }
});

test('a seven-refresh grant with a fallback quote remains strictly free on verified Chinese boards',()=>{
  const first=board();
  Object.assign(first.shop,{language:'zh',freeRefresh:true,refreshCost:0});
  const p={...base,before:first,buy:[],review:{drops:'collected'},
    search:{targets:['飞霄'],limit:7,paidCost:2}};
  const paid=structuredClone(first);
  Object.assign(paid.shop,{freeRefresh:false,refreshCost:2});
  assert.throws(()=>prepareCurrencyTurn({...p,before:paid}));
  assert.throws(()=>prepareCurrencyTurn({...p,search:{...p.search,limit:8}}));
  const run=player(p,prepareCurrencyTurn);
  assert.equal(run(first).cost,0);
  paid.shop.offers[0]={id:'s1',name:'镜流',cost:3};
  const end=run(paid);
  assert.deepEqual([end.mode,end.rolls,end.spent],['done',1,0]);
  const stale=player(p,prepareCurrencyTurn);
  assert.notEqual(stale({...first,shop:{...first.shop,freeRefresh:false,refreshCost:2}}).mode,'candidate');
});

test('a single unreadable opening offer cannot trigger a handoff or purchase until it settles',()=>{
  const dim=board();
  dim.shop={...dim.shop,complete:false,offers:cards.slice(1),unresolved:['s1']};
  const prepare=()=>createCurrencyPreparation(base);
  const run=prepare();
  assert.equal(run(dim,1).reason,'reading-offer');
  assert.equal(run(board(),280).mode,'wait');
  assert.equal(run(board(),470).kind,'buy');
  const late=prepare();
  assert.equal(late(dim,1).mode,'wait');
  assert.equal(late(dim,1201).reason,'unclear-board');
  const changed={...dim,shop:{...dim.shop,coins:29}};
  assert.equal(prepare()(changed,1).reason,'unclear-board');
  const swapped=prepare();
  swapped(dim,1);
  const other=board({sold:['s1']});
  swapped(other,250);
  assert.equal(swapped(other,500).reason,'different-board');
});

test('a purchase request closes a covering shop, takes the drops, reopens and retires the old order',()=>{
  const next=player(base,prepareCurrencyTurn);
  const seen=[board(),tray([drop]),tray([],32),board({coins:32})].map(v=>next(v));
  assert.deepEqual(seen.map(s=>s.kind??s.reason),['hide','drop','show','plan-turn']);
  assert.deepEqual([seen[3].count,seen[3].collected,seen[3].spent],[3,1,0]);
  assert.equal(next(board()).mode,'review');
});

test('an empty tray resumes the same order only after validating the reopened store',()=>{
  for(const changed of [false,true]){
    const next=player(base,prepareCurrencyTurn);
    assert.equal(next(board()).kind,'hide');
    assert.equal(next(tray()).kind,'show');
    const shop=board({coins:changed?31:30});
    let r=next(shop);
    if(r.mode==='wait')r=next(shop);
    assert.equal(r.count,2);
    assert.equal(r.kind??r.reason,changed?'different-board':'buy');
    if(changed)continue;
    assert.equal(next(board(a)).kind,'buy');
    const done=next(board(b));
    assert.deepEqual([done.mode,done.count,done.spent],['done',4,4]);
  }
  for(const drops of ['none','collected']){
    assert.equal(player({...base,review:{drops}},prepareCurrencyTurn)(board()).kind,'buy');
  }
});

test('XP and rerolls also inspect the tray first, and a full bench does not trigger a sale',()=>{
  const full='+++++++++';
  const before=board({bench:full});
  const shop={...before,shop:{...before.shop,refreshCost:2}};
  const masked={...tray([drop]),slots:before.slots};
  for(const order of [{levelTo:4,maxXp:1},{refresh:{cost:2}}]){
    const next=player({...base,before:shop,buy:[],...order},prepareCurrencyTurn);
    assert.equal(next(shop).kind,'hide');
    const handoff=next(masked);
    assert.deepEqual([handoff.reason,handoff.count,handoff.spent],['free-bench',1,0]);
  }
});

test('live shopping sends distinct purchases before landing, then checks the whole receipt',()=>{
  const check=prepareCurrencyTurn({...base,review:{drops:'collected'}});
  const start=board();
  assert.equal(check(start,100).mode,'wait');
  assert.equal(check(start,240).id,'s1');
  const flying=board({coins:29});
  flying.shop.offers.shift();
  flying.shop.unresolved=['s1'];
  flying.shop.complete=false;
  const next=check(flying,420);
  assert.deepEqual([next.id,next.groupSize,next.count,next.spent],['s2',2,0,0]);
  assert.equal(check(flying,650).mode,'wait');
  assert.equal(check(board(a),820).mode,'wait');
  assert.equal(check(board(b),1100).mode,'wait');
  const done=check(board(b),1270);
  assert.deepEqual([done.mode,done.count,done.spent],['done',2,4]);
});

test('unclear targets, unrelated changes or partial receipts cannot authorize the rest of the plan',()=>{
  const begin=()=>{
    const check=prepareCurrencyTurn(plan);
    check(board(),100);
    assert.equal(check(board(),220).id,'s1');
    return check;
  };
  const missing=board();
  missing.shop.offers.splice(1,1);
  missing.shop.unresolved=['s2'];
  missing.shop.complete=false;
  const changed=board();
  changed.shop.offers[1]={...cards[2],id:'s2'};
  for(const view of [changed,board({sold:['s3']}),board({coins:23}),{...board(),pendingChoice:true},
    {...board(),quickEquip:true},board({open:false})]){
    assert.equal(begin()(view,400).mode,'review');
  }
  const check=begin();
  assert.equal(check(missing,400).mode,'wait');
  assert.equal(check(board(),610).mode,'wait');
  assert.equal(check(board(a),810).id,'s2');
  assert.equal(check(board(a),1800).mode,'wait');
  assert.equal(check(board(a),7700).reason,'missing-receipt');
  assert.equal(check(board(b),7900).mode,'review');
  const merge=prepareCurrencyTurn({...base,review,buy:[cards[0],{...cards[1],afterBench:'+........'}]});
  merge(board(),100);
  assert.equal(merge(board(),250).groupSize,undefined);
  assert.equal(merge(board(),400).mode,'wait');
});

test('a slow shop acknowledges each slot before another press, with no per-card Agent handoff',()=>{
  const check=prepareCurrencyTurn({...base,review,buy:cards.slice(0,3)});
  check(board(),0);
  assert.equal(check(board(),180).id,'s1');
  for(const t of [550,910,1130])assert.equal(check(board(),t).mode,'wait');
  assert.equal(check(board({coins:29}),1300).mode,'wait');
  assert.equal(check(board(a),1480).id,'s2');
  assert.equal(check(board(a),1860).mode,'wait');
  assert.equal(check(board(b),2210).id,'s3');
  const done=board({coins:25,sold:['s1','s2','s3'],bench:'++++.....'});
  assert.equal(check(done,2790).mode,'wait');
  assert.deepEqual(check(done,3040),{readOnly:true,mode:'done',reason:'plan-complete',
    count:3,spent:5,returned:0,xp:0,rolls:0,retries:0});
});

test('a stable partial debit identifies a missed buy and never issues the next move or repeats',()=>{
  const check=prepareCurrencyTurn({...base,review,buy:cards.slice(0,3)});
  check(board(),0);
  assert.equal(check(board(),180).id,'s1');
  assert.equal(check(board(a),700).id,'s2');
  for(const t of [1100,1580,2040,2330])assert.equal(check(board(a),t).mode,'wait');
  const r=check(board(a),2560);
  assert.deepEqual([r.mode,r.reason,r.count,r.spent],['review','partial-purchase',1,1]);
  assert.deepEqual(r.report,{settled:['s1'],unconfirmed:['s2'],unsent:['s3']});
  assert.equal(check(board(b),2750),r);
});

test('a reviewed +1 XP charge changes the debit, not the quotation or the 4 XP gained',()=>{
  const frame=(coins,capacity=8)=>board({coins,capacity,front:'++++',back:'++++..'});
  const plan={...base,review,buy:[],before:frame(114),xpBuys:10,levelTo:9,reserve:64,xpSurcharge:1};
  const read=player(plan,prepareCurrencyTurn);
  assert.equal(read(frame(114)).cost,5);
  assert.equal(read(frame(114)).mode,'wait');
  assert.equal(read(frame(110)).mode,'wait');
  for(let i=1;i<10;i++)assert.equal(read(frame(114-i*5)).kind,'xp');
  const r=read(frame(64,9));
  assert.deepEqual([r.mode,r.xp,r.spent],['done',10,50]);
  for(const change of [{reserve:65},{xpSurcharge:2},{xpSurcharge:-1},{xpSurcharge:true},
    {runMode:'overclock'},{version:'4.7'},{before:{...frame(114),level:{readOnly:true,capacity:8,cost:5}}}])
    assert.throws(()=>prepareCurrencyTurn({...plan,...change}));
  const normal=player({...plan,xpSurcharge:0},prepareCurrencyTurn);
  normal(frame(114));
  assert.equal(normal(frame(109)).reason,'unexpected-xp');
  assert.throws(()=>resolveCurrencyOrder({...recruit,xpSurcharge:1}));
  assert.equal(resolveCurrencyOrder({...recruit,xpSurcharge:1,reserve:0}).maxXp,14);
});

test('a confirmed shop upgrade credit is counted exactly once, after the entire XP debit and level change',()=>{
  const frame=(coins,capacity=4)=>board({coins,capacity,front:'+++.',back:'+.....'});
  const order={...base,buy:[],review,before:frame(28),levelTo:5,xpBuys:1,xpLevelBonus:'奇美成长记'};
  const read=prepareCurrencyTurn(order);
  read(frame(28),1);
  assert.equal(read(frame(28),175).kind,'xp');
  for(const [i,v] of [frame(28),frame(24),frame(24,5),frame(30),frame(30,5)].entries())
    assert.equal(read(v,390+i*220).mode,'wait');
  const result=read(frame(30,5),1590);
  assert.deepEqual([result.mode,result.count,result.xp,result.spent,result.returned],['done',1,1,4,6]);
  assert.equal(read(frame(30,5),1860),result);
  const batch=player({...order,xpBuys:3},prepareCurrencyTurn);
  for(const c of [28,24,20])assert.equal(batch(frame(c)).kind,'xp');
  const ok=batch(frame(22,5));
  assert.deepEqual([ok.mode,ok.xp,ok.spent,ok.returned],['done',3,12,6]);
  for(const change of [{xpLevelBonus:6},{xpLevelBonus:true},{xpLevelBonus:'其他'},
       {xpBuys:undefined,maxXp:1},{levelTo:4},{reserve:25},{version:'4.7'},{runMode:'overclock'}])
    assert.throws(()=>prepareCurrencyTurn({...order,...change}));
  for(const [change,after] of [[{xpLevelBonus:undefined},frame(30,5)],[{},frame(29,5)],
       [{xpBuys:2},frame(30,5)],[{},frame(30,6)],[{},board({coins:30,capacity:5})]]){
    const step=player({...order,...change},prepareCurrencyTurn);
    assert.equal(step(frame(28)).kind,'xp');
    assert.equal(step(after).reason,'unexpected-xp');
  }
  const missing=player(order,prepareCurrencyTurn);
  missing(frame(28));
  assert.equal(missing(frame(24,5)).mode,'wait');
  assert.equal(missing(frame(24,5),6700).reason,'missing-receipt');
});

test('fixed XP purchases work with a closed Chinese shop and reconcile once per group',()=>{
  const xp=(coins,level=3)=>({...tray([],coins),language:'zh',level:{readOnly:true,capacity:level,cost:4}});
  const input={...base,buy:[],before:xp(30),xpBuys:4,reserve:14};
  const next=prepareCurrencyTurn(input);
  const events=[30,30,30,26,26,22,18,14,14].map((x,i)=>next(xp(x),200*(i+1)));
  assert.deepEqual(events.map((s,i)=>s.kind==='xp'?i:null).filter(i=>i!==null),[1,3,5,6]);
  assert.deepEqual(events.filter(s=>s.kind==='xp').map(s=>s.spent),[0,0,0,0]);
  const end=events.at(-1);
  assert.deepEqual([end.mode,end.xp,end.spent,end.count],['done',4,16,4]);
  const level=player({...input,xpBuys:2,levelTo:4},prepareCurrencyTurn);
  assert.equal(level(xp(30)).groupSize,2);
  assert.equal(level(xp(26)).kind,'xp');
  assert.equal(level(xp(22,4)).mode,'done');
  for(const bad of [{xpBuys:0},{xpBuys:25},{reserve:15},{maxXp:3},{levelTo:5}]){
    assert.throws(()=>prepareCurrencyTurn({...input,...bad}));
  }
  const masked={...xp(26),level:{readOnly:true,capacity:3}};
  const fade=player(input,prepareCurrencyTurn);
  assert.equal(fade(input.before).kind,'xp');
  assert.equal(fade(masked).mode,'wait');
  assert.equal(fade(xp(26)).kind,'xp');
  const unreadable=player(input,prepareCurrencyTurn);
  unreadable(input.before);
  assert.equal(unreadable(masked,6700).reason,'missing-receipt');
  for(const changed of [xp(22),xp(26,4),xp(25),{...xp(26),level:{readOnly:true,capacity:3,cost:5}},
    {...xp(26),rewards:{readOnly:true,drops:[drop],clear:false}}]){
    const send=player(input,prepareCurrencyTurn);
    assert.equal(send(input.before).kind,'xp');
    assert.equal(send(changed).mode,'review');
  }
});

test('a bench departure may precede the landing, without allowing a retry on a returned unit',()=>{
  const step=()=>player({...plan,before:board(e),buy:[],maxXp:0,
    deploy:[{from:1,name:'真珠',row:'back',slot:2}]});
  const interim=board({...e,bench:f.bench});
  const go=step();
  assert.equal(go(board(e)).kind,'deploy');
  assert.equal(go(interim).reason,'landing');
  assert.equal(go(board(f)).mode,'ready');
  const lost=step();
  lost(board(e));
  assert.equal(lost(interim).reason,'landing');
  assert.equal(lost(board(e),1801).reason,'unexpected-deployment');
  const expired=step();
  expired(board(e));
  assert.equal(expired(interim).reason,'landing');
  assert.equal(expired(interim,3300).reason,'unexpected-deployment');
});

test('a masked final deployment needs two fresh matches and can never retry, spend, or open a battle',()=>{
  function frame({moved=false,same=true,similar=false,coins=11}={}){
    const pixels=new Uint8Array(880*495*4);
    const paint=(x,y,shade)=>{
      for(let i=-24;i<=24;i++)for(let j=-25;j<=25;j++)
        pixels.set([shade,i<0?20:200,100,255],4*((y+j)*880+x+i));
    };
    paint(343,184,similar?25:185);
    if(moved)paint(408,184,same?25:185);
    else paint(201,415,25);
    const v=board({front:moved?'++..':'+...',back:'++....',bench:moved?'.........':'+........',capacity:4,open:false});
    const tiles=readCurrencySlots({data:pixels,scale:1,stride:880*4,top:0,left:0},false);
    return {...v,slots:Object.assign(tiles,v.slots),boardCoins:coins,rewards:{readOnly:true,drops:[],clear:true}};
  }
  const before=frame(),after=frame({moved:true});
  const run=(changes={})=>{
    const step=prepareCurrencyTurn({...base,buy:[],before,review,reserve:0,
      deploy:[{name:'波提欧',row:'front',from:1,slot:2}],...changes});
    assert.equal(step(before,100).mode,'wait');
    assert.equal(step(before,300).kind,'deploy');
    return step;
  };
  const step=run();
  assert.equal(step(after,1350,950,false,false).mode,'wait');
  assert.equal(step(after,1650,950,false,true).mode,'wait');
  assert.equal(step(after,1900,950,false,true).mode,'done');
  for(const wrong of [before,structuredClone(after),frame({moved:true,same:false}),
      frame({moved:true,similar:true}),frame({moved:true,coins:10})]){
    const tick=run();
    assert.equal(tick(after,5200,950,false,true).mode,'wait');
    const end=tick(wrong,5400,950,false,false);
    assert.deepEqual([end.mode,end.count,end.retries],['review',0,0]);
    assert.equal(tick(before,5610,950).reason,'deployment-unconfirmed');
  }
  assert.equal(run()(after,7800,950,false,true).reason,'missing-receipt');
  assert.equal(run()(after,6100,undefined,false,true).reason,'deployment-unconfirmed');
  assert.equal(run({formationReady:true,goalConditionsMet:true,startBattle:true})(after,3900,950,false,true).mode,'review');
});

test('a wide portrait check can separate similar centres only with a two-way match',()=>{
  const frame=(bench,field,open=false)=>{
    const data=new Uint8Array(880*495*4);
    for(const [x,y,id] of [[201,415,bench],[343,184,field]]) {
      if(!id)continue;
      for(let j=-23;j<=23;j++)for(let i=-23;i<=23;i++){
        const centre=80+(i<0?0:100),edge=Math.abs(i)>17;
        const v=edge?(id===1?32:233):centre+(id===2?26:0);
        data.set([v,v,v,255],4*((y+j)*880+x+i));
      }
    }
    return readCurrencySlots({data,scale:1,stride:880*4,top:0,left:0},open);
  };
  const swap=(a,b)=>checkCurrencySwap(a,b,{source:1,row:'front',slot:1});
  const before=frame(1,2);
  assert.equal(swap(before,frame(1,2)),'unchanged');
  assert.equal(swap(before,frame(2,1)),'swapped');
  for(const other of [frame(1,1),frame(2,2),frame(2,0),frame(0,1),frame(2,1,true)])
    assert.equal(swap(before,other),'review');
  assert.equal(swap(frame(1,3),frame(3,1)),'review');
});

test('pale centres require the full spatial and colour pattern to cross in both directions',()=>{
  function frame(bench,field){
    const data=new Uint8Array(880*495*4);
    for(const [x,y,k] of [[201,415,bench],[279,302,field]]){
      if(!k)continue;
      for(let j=-23;j<=23;j++)for(let i=-23;i<=23;i++){
        let v=(i<0?87:164)+(j<0?11:-11);
        if(Math.abs(i)>=18)v=k===1?58:202;
        if(k===3)v=235-v;
        const tint=k===1?[30,-5,-7]:[-4,24,-4];
        data.set([...tint.map(n=>n+v),255],4*((y+j)*880+x+i));
      }
    }
    return readCurrencySlots({data,scale:1,stride:880*4,top:0,left:0},false);
  }
  const first=frame(1,2);
  const check=(a,b)=>checkCurrencySwap(first,frame(a,b),{source:1,row:'back',slot:1});
  assert.equal(check(1,2),'unchanged');
  assert.equal(check(2,1),'swapped');
  for(const [a,b] of [[2,2],[1,1],[2,0],[0,1],[3,1],[1,3]])
    assert.equal(check(a,b),'review');
});

test('a swap waits for the displaced portrait to return to the source square',()=>{
  const red=[154,48,35],blue=[34,62,159];
  const frame=(unit,field,coins=22,second)=>{
    const data=new Uint8Array(880*495*4);
    for(const [x,y,base] of [[201,415,unit],[343,184,field],[408,184,second]]) {
      if(!base)continue;
      for(let i=-21;i<=21;i++)for(let j=-21;j<=21;j++){
        data.set(i<0?base:base.map(v=>v+95),4*((y+j)*880+x+i));
      }
    }
    const v=board({open:false,front:second?'++..':'+...',back:'......',bench:unit?'+........':'.........'});
    const tiles=readCurrencySlots({data,scale:1,stride:880*4,top:0,left:0},false);
    v.slots=Object.assign(tiles,v.slots);
    return {...v,boardCoins:coins};
  };
  const before=frame(red,blue);
  const begin=()=>{
    const send=player({...base,buy:[],before,
      deploy:[{from:1,name:'花火',replace:'托帕&账账',row:'front',slot:1}]});
    assert.equal(send(before).kind,'swap');
    return send;
  };
  const ok=begin();
  assert.equal(ok(frame(null,red),1550).reason,'landing');
  const done=ok(frame(blue,red));
  assert.deepEqual([done.mode,done.count,done.retries],['done',1,0]);
  assert.equal(begin()(frame(null,red,21)).reason,'unexpected-swap');
  assert.equal(begin()(frame(null,red),3600).reason,'unexpected-swap');
  const cancelled=begin();
  cancelled(frame(null,red));
  assert.equal(cancelled(before).reason,'unexpected-swap');
  assert.equal(begin()(frame(red,red)).reason,'check-portraits');
  const zh=(...args)=>({...frame(...args),language:'zh',rewards:{readOnly:true,clear:true,drops:[]}});
  const replaceFirst={from:1,name:'花火',replace:'托帕&账账',row:'front',slot:1};
  const place={from:1,name:'托帕&账账',row:'front',slot:2};
  const chain={...base,before:zh(red,blue),buy:[],deploy:[replaceFirst,place]};
  const launch=()=>{
    const send=player(chain,prepareCurrencyTurn);
    assert.equal(send(chain.before).kind,'swap');
    return send;
  };
  const next=launch();
  assert.equal(next(zh(blue,red)).kind,'deploy');
  assert.equal(next(zh(null,red,22,blue)).mode,'done');
  const miss=launch();
  assert.equal(miss(zh(blue,red)).kind,'deploy');
  assert.equal(miss(zh(null,red,22,red),2900).reason,'check-portraits');
  assert.notEqual(launch()(zh(red,red)).kind,'deploy');
  const green=[29,151,34];
  const start=zh(red,blue,22,green),mid=zh(blue,red,22,green);
  const twice={...chain,before:start,deploy:[replaceFirst,{...place,replace:'景元'}]};
  const secondSwap=()=>{
    const send=player(twice,prepareCurrencyTurn);
    assert.equal(send(start).kind,'swap');
    const resumed=send(mid);
    assert.equal(resumed.kind,'swap',JSON.stringify(resumed));
    return send;
  };
  assert.equal(secondSwap()(zh(green,red,22,blue)).mode,'done');
  assert.notEqual(secondSwap()(zh(red,red,22,blue),3100).mode,'done');
  assert.notEqual(secondSwap()(zh(green,red,21,blue),3100).mode,'done');
  assert.throws(()=>prepareCurrencyTurn({...twice,deploy:[replaceFirst,{...twice.deploy[1],name:'花火'}]}));
  assert.throws(()=>prepareCurrencyTurn({...twice,deploy:[...twice.deploy,{...place,name:'景元',slot:3}]}));
  for(const edit of [{name:'花火'},{name:'灵砂'},{replace:'景元'},{slot:1}]){
    assert.throws(()=>prepareCurrencyTurn({...chain,deploy:[replaceFirst,{...place,...edit}]}));
  }
  const swap=()=>{
    const run=prepareCurrencyTurn({...base,buy:[],before,
      deploy:[{from:1,name:'花火',replace:'托帕&账账',row:'front',slot:1}]});
    run(before,1);
    assert.equal(run(before,151).kind,'swap');
    return run;
  };
  const covered=swap();
  assert.equal(covered(frame(red,red),2670,2490).reason,'confirm');
  assert.equal(covered(frame(red,red),2910,2490).reason,'swap-overlay');
  assert.equal(covered(frame(blue,red),3240,2490).reason,'confirm');
  assert.equal(covered(frame(blue,red),3470,2490).mode,'done');
  const guarded=swap();
  assert.equal(guarded(frame(null,red),4310,4170).reason,'confirm');
  assert.equal(guarded(frame(null,red),4610,4170).reason,'landing');
  assert.equal(guarded(frame(blue,red),5090,4170).mode,'wait');
  assert.equal(guarded(frame(blue,red),5410,4170).mode,'done');
  const pinned=swap();
  pinned(frame(null,red),4500,4150);
  pinned(frame(null,red),4600,4150);
  pinned(frame(null,red),7780,7770);
  assert.equal(pinned(frame(null,red),7990,7950).reason,'unexpected-swap');
  assert.equal(swap()(frame(null,red),9460,9020).reason,'missing-receipt');
  const late=swap();
  late(frame(red,red),4620,2490);
  assert.equal(late(frame(red,red),4820,2490).reason,'check-portraits');
});

test('two cards, two XP receipts, one close and a verified off-field placement need only one plan',()=>{
  const next=player(plan);
  const inputs=[{},a,b,c,d,e,f].map(x=>next(board(x)));
  assert.deepEqual(inputs.map(q=>q.kind??q.mode),['buy','buy','xp','xp','hide','deploy','ready']);
  assert.deepEqual(inputs.slice(0,2).map(i=>i.id),['s1','s2']);
  assert.equal(inputs[5].source,1);
  assert.equal(inputs[5].row,'back');
  assert.equal(inputs[6].spent,12);
  assert.equal(inputs[6].count,6);
  assert.equal(inputs[6].xp,2);
  assert.equal(next(board()).mode,'ready');
});

test('a single recruit intent buys Hyacine, verifies 14 increments, hides the store and fields her at 9/9',()=>{
  const order=resolveCurrencyOrder(recruit);
  assert.equal(order.maxXp,14);
  assert.equal(order.levelTo,9);
  assert.deepEqual(order.buy,[{id:'s1',name:'风堇',cost:4}]);
  assert.deepEqual(order.deploy,[{from:'s1',name:'风堇',row:'back',slot:5}]);
  const check=createCurrencyPreparation(recruit);
  let t=0;
  const frame=v=>check(v,t+=260);
  const two=v=>{assert.equal(frame(v).mode,'wait');return frame(v)};
  assert.equal(two(hyBoard()).kind,'buy');
  assert.equal(two(hyBoard(70)).kind,'xp');
  for(let i=1;i<=13;i++) {
    const r=frame(hyBoard(70-4*i));
    assert.equal(r.kind,'xp');
    assert.equal(r.xp,i);
  }
  assert.equal(two(hyBoard(14,9)).kind,'hide');
  const move=two(hyBoard(14,9,false));
  assert.deepEqual([move.kind,move.source,move.row,move.slot],['deploy',5,'back',5]);
  const end=two(hyBoard(14,9,false,true));
  assert.deepEqual([end.mode,end.count,end.spent,end.xp,end.retries],['ready',17,60,14,0]);
  assert.equal(t/260,23);
});

test('the live recruit order groups the specified gap, but an upper bound waits for each debit',()=>{
  const send=player(recruit,prepareCurrencyTurn);
  assert.equal(send(hyBoard()).kind,'buy');
  for(let i=0;i<14;i++){
    if(i>0)assert.equal(send(hyBoard(70-4*(i-1))).mode,'wait');
    const step=send(hyBoard(70-4*i));
    assert.deepEqual([step.kind,step.groupSize,step.count,step.spent],['xp',14,1,4]);
  }
  assert.equal(send(hyBoard(18)).mode,'wait');
  const hide=send(hyBoard(14,9));
  assert.deepEqual([hide.kind,hide.count,hide.xp,hide.spent],['hide',15,14,60]);
  assert.equal(send(hyBoard(14,9,false)).kind,'deploy');
  assert.equal(send(hyBoard(14,9,false,true)).mode,'ready');
  const capped=player({...recruit,order:{name:'风堇',row:'back'}},prepareCurrencyTurn);
  assert.equal(capped(hyBoard()).kind,'buy');
  assert.equal(capped(hyBoard(70)).kind,'xp');
  assert.equal(capped(hyBoard(70)).mode,'wait');
  assert.equal(capped(hyBoard(66,9)).kind,'hide');
});

test('an eight-buy plan follows the actual debits even when the shop returns stale frames',()=>{
  const start=board({coins:37,capacity:6});
  const next=()=>prepareCurrencyTurn({...base,review,buy:[],before:start,reserve:5,xpBuys:8,levelTo:7});
  const run=next();
  run(start,1);
  assert.equal(run(start,150).kind,'xp');
  for(let i=1;i<8;i++){
    const t=150+i*780;
    assert.equal(run(board({coins:37-(i-1)*4,capacity:6}),t-410).mode,'wait');
    assert.equal(run(board({coins:37-i*4,capacity:6}),t).kind,'xp');
  }
  const final=board({coins:5,capacity:7});
  assert.equal(run(final,6500).mode,'wait');
  const r=run(final,6700);
  assert.deepEqual([r.mode,r.xp,r.spent],['done',8,32]);
  const missed=next();
  missed(start,1);missed(start,150);
  const one=board({coins:33,capacity:6});
  assert.equal(missed(one,800).kind,'xp');
  for(const t of [1100,1690,2380])assert.equal(missed(one,t).mode,'wait');
  const stop=missed(one,2680);
  assert.deepEqual([stop.mode,stop.reason,stop.count,stop.spent],['review','partial-xp',1,4]);
  assert.deepEqual(stop.report,{settled:1,unconfirmed:1,unsent:6,targetLevel:7});
  assert.equal(missed(final,3700),stop);
  const changed=next();
  changed(start,1);changed(start,150);
  const extra=changed(board({coins:33,capacity:6,bench:'..++.....'}),800);
  assert.equal(extra.reason,'unexpected-xp');
  assert.deepEqual(extra.report,{sent:1,unsent:7,targetLevel:7,
    beforeCoins:37,observedCoins:33,benchChanged:true});
  assert.equal(changed(one,1100),extra);
});

test('a final exact XP debit can gray out the shop without losing the next deployment',()=>{
  const start=board({coins:8});start.shop.language='zh';
  const mid=board({coins:4});mid.shop.language='zh';
  const end=board({capacity:4,coins:0});
  Object.assign(end.shop,{language:'zh',complete:false,refreshDisabled:true,offers:[],unresolved:cards.map(x=>x.id)});
  const begin=()=>{
    const play=player({...base,before:start,reserve:0,buy:[],review,xpBuys:2,levelTo:4,hide:true},prepareCurrencyTurn);
    assert.equal(play(start).kind,'xp');
    assert.equal(play(mid).kind,'xp');
    return play;
  };
  const play=begin(),hide=play(end);
  assert.deepEqual([hide.kind,hide.xp,hide.spent],['hide',2,8]);
  assert.equal(play({...board({open:false,capacity:4}),language:'zh',boardCoins:0}).mode,'done');
  for(const change of [{refreshDisabled:false},{refreshCost:2},{coins:1},
    {soldOut:['s1'],unresolved:end.shop.unresolved.slice(1)},
    {offers:[{id:'s1',name:'灵砂',cost:1}],unresolved:end.shop.unresolved.slice(1)}]){
    assert.equal(begin()({...end,shop:{...end.shop,...change}}).reason,'unexpected-xp');
  }
});

test('temporary XP evidence never starts, exceeds or completes a group',()=>{
  const begin=(n=3)=>({...base,review,buy:[],xpBuys:n,before:board()});
  const interim=coins=>({...board({coins}),level:undefined,
    xpProgress:{readOnly:true,capacity:3,cost:4,interim:true}});
  assert.throws(()=>prepareCurrencyTurn({...begin(),before:interim(30)}));
  const next=player(begin(),prepareCurrencyTurn);
  assert.equal(next(board()).kind,'xp');
  assert.equal(next(interim(30)).mode,'wait');
  assert.equal(next(interim(26)).kind,'xp');
  assert.equal(next(interim(22)).kind,'xp');
  assert.equal(next(interim(18)).mode,'wait');
  assert.equal(next(board({coins:18})).mode,'done');
  const other=player(begin(),prepareCurrencyTurn);
  other(board());
  assert.equal(other(interim(21)).reason,'unexpected-xp');
});

test('a failed XP purchase, inconsistent team, late debit or new item cannot prompt uncontrolled spending',()=>{
  for(const change of [{reserve:15},{order:{...recruit.order,experienceLeft:104}},
    {order:{...recruit.order,name:'符玄'}},{order:{...recruit.order,levelTo:10}},
    {order:{...recruit.order,slot:1}},{order:{...recruit.order,row:'other'}},{buy:[]}]){
    assert.throws(()=>createCurrencyPreparation({...recruit,...change}),TypeError);
  }
  for(const v of [hyBoard(62),hyBoard(66,10),{...hyBoard(66),alternate:'skip'}]) {
    const p=player(recruit);
    assert.equal(p(hyBoard()).kind,'buy');
    assert.equal(p(hyBoard(70)).kind,'xp');
    assert.equal(p(hyBoard(70)).mode,'wait');
    assert.equal(p(hyBoard(66,3)).mode,'wait');
    assert.equal(p(v).mode,'review');
  }
  const p=player(recruit);
  p(hyBoard());p(hyBoard(70));
  assert.equal(p(hyBoard(70),6600).reason,'missing-receipt');
  assert.equal(p(hyBoard(66)).mode,'review');
  const next=player({...plan,before:board(e),buy:[],maxXp:0,deploy:[{from:1,name:'真珠',row:'back',slot:2}]});
  next(board(e));
  assert.deepEqual(next({...board(f),benchItems:[{kind:'basic-weapon-box',slot:3}]}).report.needs,['boxes']);
});

test('the entire plan is checked before a purchase can be proposed',()=>{
  const change={...plan.deploy[0]};
  for (const o of [{reserve:27},{buy:[cards[0],cards[0]]},{buy:[{...cards[0],name:'镜流'}]},
    {deploy:[{...change,row:'front',slot:3}]},{deploy:[{...change,slot:1}]},
    {deploy:[{...change,from:1}]},{deploy:[]},{deploy:[{...change,from:'s2'}]},
    {buy:[{...cards[0],afterBench:'+++......'}]},{levelTo:3},{maxXp:0},{maxXp:25},
    {before:board({bench:'?'})},{formationReady:false},{goalConditionsMet:false},{pendingChoice:true},
    {before:{...board(),placement:{warnings:[{}]}}},{version:'0'},{season:'unverified'}]) {
    assert.throws(()=>createCurrencyPreparation({...plan,...o}),TypeError);
  }
});

test('unexpected star-ups, a different charge, a changed offer, old frames, an overlay and a missed click all stop the chain',()=>{
  for (const [v,delay] of [[board({...a,bench:'.........'})],[board({...a,coins:28})],
    [board({...a,capacity:4})],[board({...a,sold:['s1','s5']})],[board(a),0],[board(),7000],
    [board(a),7100],[{kind:'choice'}],[{...board(a),placement:{warnings:[{}]}}]]) {
    const next=player(plan);
    assert.equal(next(board()).id,'s1');
    assert.equal(next(v,delay).mode,'review');
    assert.equal(next(board(a)).mode,'review');
  }
  const different=player(plan);
  assert.equal(different(board({coins:31})).reason,'different-board');
  const delayed=player(plan);
  delayed(board());
  assert.equal(delayed(board()).mode,'wait');
  assert.equal(delayed(board({...a,bench:'?........'})).mode,'wait');
  assert.equal(delayed(board(a)).id,'s2');
});

test('a vacant Chinese bench position can bind exactly one surviving purchase in the same plan',()=>{
  const before=board({front:'+...'});
  before.shop.language='zh';
  const move={from:1,name:'真珠',row:'back',slot:2};
  const input={...base,before,review,deploy:[move]};
  const sequence=from=>{
    const next=player({...input,deploy:[{...move,from}]},prepareCurrencyTurn);
    return [{},a,b,{...b,open:false}].map(p=>{
      const v=board({...p,front:'+...'});
      if(v.shop)v.shop.language='zh';
      else {v.language='zh';v.boardCoins=p.coins;}
      return next(v);
    });
  };
  const numeric=sequence(1);
  assert.deepEqual(numeric,sequence('s1'));
  assert.equal(numeric.at(-1).kind,'deploy');
  assert.equal(numeric.at(-1).source,1);
  const removed={...cards[1],afterBench:'..+......'};
  for(const patch of [{deploy:[{...move,from:2}]},{deploy:[{...move,from:4}]},
    {deploy:[move,{...move,from:'s1',slot:3}]},{buy:[cards[0],removed]},
    {buy:[cards[0],removed,cards[2]],deploy:[{...move,name:'灵砂'}]},
    {deploy:[{...move,slot:1,replace:'爻光'}]}])
    assert.throws(()=>prepareCurrencyTurn({...input,...patch}));
});

test('known mergers can free a slot, an unknown bench identity cannot be dragged',()=>{
  const buy=[{...cards[0],afterBench:'.........'},cards[1]];
  const next=player({...base,buy});
  assert.equal(next(board()).id,'s1');
  assert.equal(next(board({...a,bench:'.........'})).id,'s2');
  assert.equal(next(board({...b,bench:'+........'})).mode,'done');
  for (const from of [3,'s1']) assert.throws(()=>createCurrencyPreparation({...plan,buy,
    deploy:[{from,name:'真珠',row:'back',slot:2}]}));
});

test('a paid declared star-up waits out glowing extra tiles but still needs the original landing prediction',()=>{
  const before=board({bench:'++++.....'});
  const merged={...a,bench:'+++......'},gold={...a,bench:'+++++....'};
  const make=()=>{
    const run=prepareCurrencyTurn({...base,before,review,buy:[{...cards[0],afterBench:merged.bench}]});
    run(before,1);
    assert.equal(run(before,210).kind,'buy');
    return run;
  };
  const run=make();
  assert.equal(run(board(gold),650).reason,'merging');
  assert.equal(run(board(gold),980).reason,'merging');
  assert.equal(run(board({...gold,bench:'++++?....'}),1170).mode,'wait');
  assert.equal(run(board(merged),1400).reason,'confirm');
  assert.deepEqual([run(board(merged),1600).mode,run(board(merged),1900).spent],['done',1]);
  for(const change of [{coins:28},{bench:'++.++....'},{sold:['s1','s4']},{capacity:4}]){
    const reject=make(),v=board({...gold,...change});
    reject(v,950);
    assert.equal(reject(v,1170).reason,'unexpected-purchase');
  }
  const late=make();
  late(board(gold),4500);
  assert.equal(late(board(gold),4750).reason,'unexpected-purchase');
});

test('reserve moves preserve the exact two bench portraits and cannot displace a unit or retry a drag',()=>{
  const frame=(a=1,b=3)=>{
    const data=new Uint8Array(880*495*4);
    for(const [n,rgb] of [[a,[10,150,45]],[b,[145,42,21]]]){
      for(let y=389;y<=440;y++)for(let x=-23;x<=23;x++)
        data.set(x<0?rgb:rgb.map(c=>c+90),4*(880*y+201+Math.round(57.2*(n-1))+x));
    }
    const bench=Array.from({length:9},(_,i)=>[a,b].includes(i+1)?'+':'.').join('');
    const v=board({bench,open:false});
    v.slots=Object.assign(readCurrencySlots({data,scale:1,stride:880*4,top:0,left:0},false),v.slots);
    return Object.assign(v,{language:'zh',boardCoins:30,rewards:{readOnly:true,clear:true,drops:[]}});
  };
  const first={from:1,to:7,name:'真珠',verified:true},second={from:3,to:9,name:'花火',verified:true};
  const input={...base,buy:[],before:frame(),review,benchMoves:[first,second]};
  const expose={...input,before:frame(9,3),benchMoves:[{...first,from:9,to:4}]};
  const reveal=prepareCurrencyTurn(expose);
  reveal(frame(9,3),1);
  const move9=reveal(frame(9,3),150);
  assert.deepEqual([move9.kind,move9.source,move9.to],['reserve-move',9,4]);
  reveal(frame(4,3),1700,700);
  assert.equal(reveal(frame(4,3),1960,700).mode,'done');
  for(const patch of [{keep:[9]},{benchMoves:[...expose.benchMoves,second]},
    {benchMoves:[{...first,from:9,to:3}]},{startBattle:true}])
    assert.throws(()=>prepareCurrencyTurn({...expose,...patch}));
  const begin=()=>{
    const run=prepareCurrencyTurn(input);
    assert.equal(run(frame(),1).mode,'wait');
    const move=run(frame(),150);
    assert.deepEqual([move.kind,move.source,move.to],['reserve-move',1,7]);
    return run;
  };
  const run=begin();
  assert.equal(run(frame(7),1220,1100).mode,'wait');
  const r=run(frame(7),1410,1100);
  assert.deepEqual([r.kind,r.source,r.to,r.count],['reserve-move',3,9,1]);
  assert.equal(run(frame(7,9),2350,2200).mode,'wait');
  assert.equal(run(frame(7,9),2600,2200).mode,'done');
  const wrong=begin();
  wrong(frame(3,7),1700,700);
  wrong(frame(3,7),2360,700);
  assert.equal(wrong(frame(3,7),2500,700).mode,'review');
  const stuck=begin();
  stuck(frame(),2500,1000);
  assert.equal(stuck(frame(),3100,1000).mode,'wait');
  assert.equal(stuck(frame(),7600,1000).reason,'missing-receipt');
  for(const patch of [{from:2},{to:2},{to:10},{verified:false},{from:7},{to:9},{name:'unknown'}])
    assert.throws(()=>prepareCurrencyTurn({...input,benchMoves:[{...first,...patch},second]}));
  for(const change of [{before:frame(1,7)},{before:structuredClone(frame())},{collect:true},
    {loadout:[]},{runMode:'overclock'},{refresh:{cost:0}}])
    assert.throws(()=>prepareCurrencyTurn({...input,...change}));
});
test('a delayed identical bonus can complete only the final close after a verified purchase',()=>{
  const unit=[148,62,34],other=[23,92,155];
  function frame(seats,sold=[],open=true){
    const data=new Uint8Array(880*495*4);
    for(const [i,rgb] of seats.entries())if(rgb)for(let y=385;y<=440;y++)for(let x=-24;x<=24;x++)
      data.set(x<0?rgb:rgb.map(c=>c+64),4*(880*y+201+Math.round(57.2*i)+x));
    const bench=seats.map(x=>x?'+':'.').join('').padEnd(9,'.');
    const coins=30-sold.reduce((sum,id)=>sum+cards.find(c=>c.id===id).cost,0);
    const v=board({coins,sold,open,bench});
    v.language='zh';
    if(open)v.shop.language='zh';
    else Object.assign(v,{boardCoins:coins,rewards:{readOnly:true,clear:true,drops:[]}});
    v.slots=Object.assign(readCurrencySlots({data,scale:1,stride:880*4,top:0,left:0},open),v.slots);
    return v;
  }
  const before=frame([]),first=frame([other],['s1']),paid=frame([other,unit],['s1','s2']);
  const closed=(seats=[other,unit,unit])=>frame(seats,['s1','s2'],false);
  const start=(single=false,launch=true)=>{
    const run=player({...base,before:single?first:before,buy:single?[cards[1]]:base.buy,review,
      startBattle:launch,hide:true,formationReady:true,goalConditionsMet:true},prepareCurrencyTurn);
    if(!single)assert.equal(run(before).id,'s1');
    assert.equal(run(first).id,'s2');
    assert.equal(run(paid).kind,'hide');
    return run;
  };
  for(const single of [false,true]){
    const hit=start(single)(closed());
    assert.equal(hit.mode,'ready');
    assert.deepEqual(hit.bonusCopy,{source:2,to:3});
    assert.equal(hit.spent,single?3:4);
    assert.equal(start(single,false)(closed()).reason,'unexpected-close');
  }
  for(const v of [closed([other,unit,other]),closed([unit,unit,unit]),closed([other,unit,null,unit]),
    closed([other,unit,unit,unit]),structuredClone(closed()),{...closed(),boardCoins:27},
    {...closed(),benchItems:[{slot:3}]},{...closed(),benchUpgrades:{bySlot:{2:2}}},
    {...closed(),rewards:{readOnly:true,clear:false,drops:[drop]}}])
    assert.notEqual(start()(v).mode,'ready');
  assert.equal(start()(closed([other,unit])).mode,'ready');
});
test('an exact duplicate pair can promote onto the earlier new seat before an empty-slot deployment',()=>{
  const unit=[145,65,35],other=[29,92,155];
  const frame=(seats,sold=[],open=true,stars,coins=30-sold.length)=>{
    const data=new Uint8Array(880*495*4);
    const bench=seats.map(u=>u?'+':'.').join('').padEnd(9,'.');
    seats.forEach((u,i)=>{
      if(u)for(let y=389;y<=440;y++)for(let x=-22;x<=22;x++)
        data.set(x<0?u:u.map(c=>c+88),4*(880*y+201+Math.round(57.2*i)+x));
    });
    const v=board({coins,sold,open,bench,front:'+...'});
    if(open){
      v.shop.language='zh';
      v.shop.offers=v.shop.offers.map(o=>o.id==='s2'?{...o,name:'真珠',cost:1}:o);
    } else {v.language='zh';v.boardCoins=coins;}
    v.slots=Object.assign(readCurrencySlots({data,scale:1,stride:880*4,top:0,left:0},open),v.slots);
    if(stars)v.benchUpgrades={readOnly:true,bySlot:{1:stars}};
    return v;
  };
  const before=frame([null,unit,other]);
  const input={...base,before,review,buy:[cards[0],{id:'s2',name:'真珠',cost:1,afterBench:'.++......'}],
    deploy:[{from:2,name:'真珠',row:'back',slot:2}]};
  const first=frame([unit,unit,other],['s1']),sold=['s1','s2'];
  function start(pair=first,entry=input){
    const send=player(entry,prepareCurrencyTurn);
    assert.equal(send(before).id,'s1');
    assert.equal(send(pair).id,'s2');
    return send;
  }
  const hit=frame([unit,null,other],sold,true,2);
  const correct=start();
  assert.equal(correct(hit).kind,'hide');
  const move=correct(frame([unit,null,other],sold,false));
  assert.deepEqual([move.kind,move.source,move.row,move.slot],['deploy',1,'back',2]);
  assert.equal(input.deploy[0].from,2);
  const swapped=start();
  swapped(hit);
  assert.equal(swapped(frame([other,null,other],sold,false)).reason,'check-portraits');
  for(const bad of [structuredClone(hit),frame([unit,null,other],sold),frame([other,null,other],sold,true,2),
    frame([unit,null,other],sold,true,2,27),frame([unit,null,unit],sold,true,2)])
    assert.equal(start()(bad).reason,'unexpected-purchase');
  assert.equal(start(frame([other,unit,other],['s1']))(hit).reason,'unexpected-purchase');
  assert.equal(start(first,structuredClone(input))(hit).reason,'unexpected-purchase');
  // An extra copy retained next to the upgraded unit invalidates the
  // remaining bench plan. Only settle the purchase on fresh evidence.
  const initial=frame([unit,unit,other]), granted=frame([unit,unit,other],['s1'],true,2);
  const merge=after=>{
    const next=player({...base,before:initial,review,buy:[{...cards[0],afterBench:'+.+......'},cards[2]]});
    assert.equal(next(initial).id,'s1');
    return next(after);
  };
  const extra=merge(granted);
  assert.equal(extra.reason,'new-bench');
  assert.deepEqual([extra.report.settled,extra.report.upgraded,extra.report.extra],['s1',1,2]);
  for(const bad of [structuredClone(granted),frame([unit,other,other],['s1'],true,2),
    frame([unit,unit,unit],['s1'],true,2),frame([unit,unit,other],['s1'],true,2,27),
    frame([unit,unit,other],['s1'])])assert.notEqual(merge(bad).reason,'new-bench');

  // Two pre-existing copies disappear. Only the first empty tile now
  // holds their two-star portrait. The remaining plan is a search.
  const prior=frame([null,other,unit,unit]);
  const shelf=()=>frame([unit,other],['s1'],true,2);
  const follow=(after,plan={},original=prior)=>{
    original.shop.refreshCost=2;
    after.shop.refreshCost=2;
    const next=player({...base,before:original,review,
      buy:[{...cards[0],afterBench:'.++......'}],
      search:{targets:['飞霄'],limit:3,paidCost:2,reserve:10},...plan});
    assert.equal(next(original).id,'s1');
    return next(after);
  };
  const roll=follow(shelf());
  assert.deepEqual([roll.kind,roll.spent],['refresh',1]);
  for(const bad of [structuredClone(shelf()),frame([other,other],['s1'],true,2),
      frame([unit,unit],['s1'],true,2),frame([unit,other],['s1'],true,3),
      frame([unit,other],['s1'],true,2,28),frame([unit,other],['s1'])])
    assert.equal(follow(bad).reason,'unexpected-purchase');
  assert.equal(follow(shelf(),{search:undefined}).reason,'unexpected-purchase');
  assert.equal(follow(shelf(),{},frame([null,other,unit,other])).reason,'unexpected-purchase');
});

test('XP never exceeds the coin floor, declared cap or a verified price',()=>{
  for(const [opt,last,reason] of [[{maxXp:1},board(c),'check-xp'],[{reserve:21},board(c),'reserve'],
    [{},{...board(c),level:{readOnly:true,capacity:3}},'check-xp'],
    [{},board({...c,capacity:5}),'unexpected-xp'],[{},board({...c,coins:23}),'unexpected-xp']]){
    const next=player({...plan,...opt});
    for(const v of [{},a,b])next(board(v));
    assert.equal(next(last).reason,reason);
  }
});

test('closing must preserve the team and a drag must vacate exactly its reviewed source',()=>{
  for(const wrong of [board({...e,front:'+...',back:'++....'}),board({...e,bench:'..+......'})]){
    const next=player(plan);
    for(const v of [{},a,b,c,d])next(board(v));
    assert.equal(next(wrong).reason,'unexpected-close');
  }
  const next=player({...plan,before:board(e),buy:[],maxXp:0,deploy:[{from:1,name:'真珠',row:'back',slot:2}]});
  assert.equal(next(board(e)).kind,'deploy');
  assert.equal(next(board({...f,bench:'++.......'})).reason,'unexpected-deployment');
  const check=player({...plan,before:board(f),buy:[],maxXp:0,deploy:[]});
  assert.equal(check(board(f)).mode,'ready');
});

test('an unrelated unknown bench tile cannot block a verified XP and deploy plan or serve as its source',()=>{
  const partial=board({bench:'....?.+..'});
  partial.slots.benchUsed=null;
  const order={...plan,before:partial,buy:[],deploy:[{from:7,name:'真珠',row:'back',slot:2}]};
  const next=player(order);
  assert.equal(next(partial).kind,'xp');
  const current={capacity:4,coins:26,bench:'....+.+..'};
  assert.equal(next(board(current)).kind,'hide');
  assert.equal(next(board({...current,open:false})).source,7);
  assert.equal(next(board({...current,open:false,back:'++....',bench:'....+....'})).mode,'ready');
  assert.throws(()=>createCurrencyPreparation({...order,deploy:[{...order.deploy[0],from:5}]}));
  assert.throws(()=>createCurrencyPreparation({...order,buy:[cards[1]]}));
});

test('an encounter after choosing difficulty can shop and fight without resubmission',()=>{
  const chosen={...plan,review:{...review,node:'encounter'}};
  assert.deepEqual(reviewCurrencyTurn(chosen),reviewCurrencyTurn(plan));
  assert.equal(player(chosen)(chosen.before).kind,player(plan)(plan.before).kind);
  for(const change of [{pendingChoice:true},{finalNode:true},{version:'4.7'},{runMode:'overclock'},
    {before:{...chosen.before,kind:'decision'}},{before:{...chosen.before,pendingChoice:true}}]){
    assert.ok(reviewCurrencyTurn({...chosen,...change}).needs.includes('node'));
  }
  assert.deepEqual(reviewCurrencyTurn({...chosen,review:{...chosen.review,boxes:undefined}}).needs,['boxes']);
});

test('check the physical board before a boss, leaving the budget to the caller',()=>{
  const boss={...plan,before:board({coins:62}),buy:[],deploy:[],levelTo:3,maxXp:0,
    review:{...review,node:'boss',interestCap:50}};
  assert.deepEqual(reviewCurrencyTurn(boss).needs,[]);
  assert.equal(reviewCurrencyTurn(boss).surplus,12);
  assert.equal(reviewCurrencyTurn(boss,{spent:8,returned:4}).surplus,8);
  assert.equal(reviewCurrencyTurn({...boss,finalNode:true}).interestCap,0);
  assert.deepEqual(reviewCurrencyTurn({...boss,review:{...boss.review,hold:'no-upgrade'}}).needs,[]);
  const missing=player({...boss,before:board({open:false}),review:{node:'boss'}});
  const r=missing(board({open:false}));
  assert.equal(r.mode,'review');
  assert.deepEqual(r.report.needs,['drops','boxes','bench','equipment','shop']);
  const next=player(boss);
  assert.equal(next(boss.before).kind,'hide');
  const final=player({...boss,finalNode:true,review:{...review,node:'final',hold:'saving-for-level'}});
  assert.equal(final(boss.before).kind,'hide');
});

test('a gold sibling reprices after a merge, settles the debit and retires the old plan',()=>{
  const first=board(),name='星神★阿哈',afterBench=first.slots.bench;
  first.shop.language='zh';
  const cards=['s2','s5'].map(id=>({id,name,cost:4,afterBench}));
  for(const card of cards)first.shop.offers[Number(card.id[1])-1]=card;
  const plan={...base,before:first,buy:cards};
  const next=player(plan);
  assert.equal(next(first).id,'s2');
  const gold={id:'s5',name,cost:5,variablePrice:true};
  const fresh=board({coins:26,sold:['s2']});
  fresh.shop.language='zh';
  fresh.shop.offers[3]=gold;
  const changed=next(fresh);
  assert.deepEqual([changed.reason,changed.report?.reason,changed.count,changed.spent],
    ['new-shop','offer-repriced',1,4]);
  assert.deepEqual(changed.report.offers,[gold]);
  assert.equal(next(fresh),changed);
  assert.throws(()=>player({...plan,before:fresh,buy:[cards[1]]}));
  const repriced={...plan,before:fresh,buy:[{...cards[1],cost:5}]};
  const updated=player(repriced);
  assert.equal(updated(fresh).cost,5);
  const paid=board({coins:21,sold:['s2','s5']});
  paid.shop.language='zh';
  assert.equal(updated(paid).mode,'done');
  for(const change of [{coins:25},{offers:[{id:'s1',name:'灵砂',cost:1},...fresh.shop.offers.slice(1)]}]){
    const wrong=player(plan);
    wrong(first);
    assert.equal(wrong({...fresh,shop:{...fresh.shop,...change}}).reason,'unexpected-purchase');
  }
  for(const change of [{variablePrice:undefined},{name:'昔涟'},{cost:3}]){
    const bad=structuredClone(fresh);
    Object.assign(bad.shop.offers[3],change);
    assert.throws(()=>player({...repriced,before:bad}));
  }
});

test('one paid card turning a different price red ends the plan without fabricating a quote',()=>{
  const first=board({coins:6});
  first.shop.language='zh';
  first.shop.refreshCost=2;
  const paid=board({coins:3,sold:['s2'],bench:'.........'});
  Object.assign(paid.shop,{language:'zh',offers:paid.shop.offers.filter(o=>o.id!=='s4'),
    unresolved:['s4'],complete:false,refreshCost:2});
  const run=(patch={})=>{
    const p={...base,before:first,buy:[{...cards[1],afterBench:'.........'}],reserve:0,...patch};
    const check=prepareCurrencyTurn({...p,review:{drops:'none'}});
    check(first,1);
    assert.equal(check(first,250).kind,'buy');
    return check;
  };
  const check=run();
  assert.equal(check(paid,530).reason,'confirm-paid');
  const result=check(paid,710);
  assert.deepEqual([result.mode,result.count,result.spent],['done',1,3]);
  const more=run({refresh:{cost:2}});
  more(paid,570);
  const decision=more(paid,720);
  assert.deepEqual([decision.reason,decision.report?.settled],['new-shop','s2']);
  for(const edit of [
    v=>{v.shop.coins=2;},v=>{v.shop.soldOut=[];},v=>{v.slots.bench='..+......';},
    v=>{v.shop.offers[0]={id:'s4',name:'昔涟',cost:4};v.shop.unresolved=['s1'];},
    v=>{v.shop.offers[1]={id:'s3',name:'真珠',cost:1};},
  ]){
    const v=structuredClone(paid),next=run();
    edit(v);
    next(v,555);
    const out=next(v,790);
    assert.notEqual(out.mode,'done');
    assert.equal(out.count,0);
  }
});

test('a moving single offer after a refresh uses the next settled frame without a second refresh',()=>{
  const first=board();
  Object.assign(first.shop,{language:'zh',refreshCost:2});
  const paint=tint=>{
    const v=board({coins:28});
    Object.assign(v.shop,{language:'zh',refreshCost:2,complete:false,unresolved:['s2'],offers:[
      {id:'s1',name:'飞霄',cost:3},{id:'s3',name:'白露',cost:2},...cards.slice(3)]});
    const data=new Uint8Array(880*495*4);
    for(let y=42;y<150;y++)for(let x=290;x<405;x++)data.set([220,tint,15],4*(x+880*y));
    bindSkippedOffer(v.slots,{data,scale:1,left:0,top:0,stride:880*4},v.shop);
    return v;
  };
  const start=()=>{
    const next=createCurrencyPreparation({...base,before:first,buy:[],refresh:{cost:2}});
    next(first,1);
    assert.equal(next(first,201).kind,'refresh');
    assert.equal(next(paint(10),800).mode,'wait');
    assert.equal(next(paint(145),1030).mode,'wait');
    return next;
  };
  const stable=start(),result=stable(paint(145),1260);
  assert.deepEqual([result.reason,result.report.reason,result.rolls,result.spent],['new-shop','partial-shelf',1,2]);
  const timed=start();
  assert.equal(timed(paint(41),2000).reason,'new-shop');
  const complete=paint(190);
  Object.assign(complete.shop,{complete:true,unresolved:[],offers:[...complete.shop.offers,cards[1]]});
  const resolved=start();
  assert.equal(resolved(complete,1250).mode,'wait');
  const final=resolved(complete,1460);
  assert.deepEqual([final.reason,final.rolls,final.spent],['new-shop',1,2]);
});

test('a special card on a changed shelf settles one refresh and stops a multi-roll search',()=>{
  const first=board();
  Object.assign(first.shop,{language:'zh',refreshCost:2});
  const fresh=structuredClone(first);
  Object.assign(fresh.shop,{coins:28,unresolved:['s2','s4'],complete:false,offers:[
    {id:'s1',name:'飞霄',cost:3},{id:'s3',name:'白露',cost:2},{id:'s5',name:'风堇',cost:4}]});
  for(const action of [{refresh:{cost:2}},{search:{targets:['花火'],reserve:10,limit:3,paidCost:2}}]) {
    const p={...base,before:first,buy:[],...action};
    const start=()=>{
      const next=player(p);
      let step=next(first);
      if(step.mode==='wait')step=next(first);
      assert.equal(step.kind,'refresh');
      return next;
    };
    const next=start();
    let r=next(fresh);
    assert.deepEqual([r.reason,r.report.reason,r.count,r.rolls,r.spent],['new-shop','partial-shelf',1,1,2]);
    assert.equal(next(first),r);
    for(const change of [{coins:30},{coins:27},{offers:cards.filter(o=>[1,3,5].includes(+o.id[1]))}]) {
      const bad={...fresh,shop:{...fresh.shop,...change}};
      const check=start();
      assert.equal(check(bad).mode,'wait');
      assert.equal(check(bad,2600).reason,'unclear-store');
    }
  }
});

test('a deployment in a bounded search is complete before a hit or new offer can interrupt the plan',()=>{
  const cn=(opts={},cost=0)=>{
    const v=board(opts);
    if(v.shop)Object.assign(v.shop,{language:'zh',locked:false,refreshCost:cost,freeRefresh:cost===0});
    else Object.assign(v,{language:'zh',boardCoins:opts.coins,rewards:{readOnly:true,clear:true,drops:[]}});
    return v;
  };
  const leveled={...a,capacity:4,coins:25};
  const field={...leveled,back:'++....',bench:'+........'};
  const act=(cost=0,targets=['飞霄'])=>{
    const before=cn({},cost);
    const next=player({...base,before,buy:[cards[0]],levelTo:4,xpBuys:1,
      review:{drops:'collected'},deploy:[{from:3,name:'真珠',row:'back',slot:2}],
      search:{targets,limit:3,paidCost:2,reserve:20}});
    assert.equal(next(before).kind,'buy');
    assert.equal(next(cn(a,cost)).kind,'xp');
    assert.equal(next(cn(leveled,cost)).kind,'hide');
    assert.equal(next(cn({...leveled,open:false})).kind,'deploy');
    assert.equal(next(cn({...field,open:false})).kind,'show');
    return next;
  };
  for(const cost of [0,2]){
    const next=act(cost);
    assert.equal(next(cn(field,cost)).kind,'refresh');
    const fresh=cn({...field,coins:25-cost,sold:[]},2);
    fresh.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
    const r=next(fresh);
    assert.deepEqual([r.reason,r.rolls,r.spent],['target-found',1,5+cost]);
    assert.equal(next(fresh),r);
    const after=cn(field,cost);
    after.shop.locked=true;
    assert.equal(act(cost)(after).reason,'unexpected-store');
    assert.equal(act(cost)(cn(field,2-cost)).reason,'unexpected-store');
    assert.equal(act(cost)(cn({...field,coins:24},cost)).reason,'unexpected-store');
    const changed=cn(field,cost);
    changed.shop.offers[1]={id:'s3',name:'飞霄',cost:3};
    assert.equal(act(cost)(changed).reason,'unexpected-store');
    const hit=act(cost,['镜流'])(cn(field,cost));
    assert.deepEqual([hit.reason,hit.rolls,hit.spent],['target-found',0,5]);
  }
});

test('a quoted refresh follows XP and deployment, checks the reopened shelf and stops on new information',()=>{
  const cn=(opts={},cost=0)=>{
    const v=board(opts);
    if(v.shop)Object.assign(v.shop,{language:'zh',refreshCost:cost,freeRefresh:cost===0});
    else Object.assign(v,{language:'zh',boardCoins:opts.coins,rewards:{readOnly:true,clear:true,drops:[]}});
    return v;
  };
  const leveled={capacity:4,coins:26};
  const field={...leveled,back:'++....',bench:'.........'};
  const input=cost=>({...base,before:cn({},cost),buy:[],xpBuys:1,levelTo:4,
    review:{drops:'collected'},deploy:[{from:3,name:'真珠',row:'back',slot:2}],refresh:{cost}});
  const role=v=>({...v,alternate:'protagonist'});
  const freeRole=()=>player({...input(0),before:role(cn())});
  const ready=()=>{
    const q=freeRole();
    assert.equal(q(role(cn())).kind,'xp');
    assert.equal(q(role(cn(leveled))).kind,'hide');
    assert.equal(q(role(cn({...leveled,open:false}))).kind,'deploy');
    assert.equal(q(role(cn({...field,open:false}))).kind,'show');
    return q;
  };
  assert.equal(ready()(role(cn(field))).kind,'refresh');
  assert.equal(ready()(cn(field)).reason,'changed-control');
  assert.notEqual(ready()(role(cn(field,2))).kind,'refresh');
  assert.throws(()=>createCurrencyPreparation({...input(2),before:role(cn({},2))}));
  const run=(cost=0)=>{
    const p=input(cost),next=player(p);
    assert.equal(next(p.before).kind,'xp');
    assert.equal(next(cn(leveled,cost)).kind,'hide');
    assert.equal(next(cn({...leveled,open:false})).kind,'deploy');
    return next;
  };
  for(const cost of [0,2]){
    const next=run(cost);
    assert.equal(next(cn({...field,open:false})).kind,'show');
    assert.equal(next(cn(field,cost)).kind,'refresh');
    const fresh=cn({...field,coins:26-cost},2);
    fresh.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
    const result=next(fresh);
    assert.equal(result.reason,'new-shop');
    assert.deepEqual([result.count,result.rolls,result.spent],[5,1,4+cost]);
    assert.equal(next(fresh).reason,'new-shop');
  }
  const different=run();
  const loot=cn({...field,open:false});
  loot.rewards={readOnly:true,clear:false,drops:[drop]};
  assert.equal(different(loot).reason,'collect-first');
  for(const delta of [0,1]){
    const show=run();
    assert.equal(show(cn({...field,open:false})).kind,'show');
    const partial=cn({...field,coins:field.coins+delta});
    partial.shop.offers.pop();
    Object.assign(partial.shop,{complete:false,unresolved:['s5']});
    const out=show(partial);
    if(delta)assert.equal(out.reason,'unexpected-store');
    else {
      assert.deepEqual([out.reason,out.report.reason,out.count,out.rolls,out.spent],['new-shop','reopened-shelf',4,0,4]);
      assert.equal(show(cn(field)).reason,'new-shop');
    }
  }
  for(const change of [v=>v.shop.coins++,v=>v.shop.offers.pop(),v=>v.shop.freeRefresh=false]){
    const next=run();
    next(cn({...field,open:false}));
    const reopened=cn(field);
    change(reopened);
    assert.notEqual(next(reopened).kind,'refresh');
  }
  for(const patch of [{review:{}},{startBattle:true},{maxXp:2,xpBuys:undefined},{reserve:29}])
    assert.throws(()=>createCurrencyPreparation({...input(2),...patch}));
});
test('a single refresh honors the exact current quote and only yields a new, verified shelf',()=>{
  for(const cost of [0,2]) {
    const first=board({coins:30});
    Object.assign(first.shop,{refreshCost:cost,freeRefresh:cost===0});
    const p={...base,before:first,reserve:30-cost,buy:[],refresh:{cost}};
    const next=player(p);
    assert.throws(()=>createCurrencyPreparation({...p,refresh:{cost:2-cost}}));
    assert.throws(()=>createCurrencyPreparation({...p,reserve:31-cost}));
    assert.throws(()=>createCurrencyPreparation({...p,startBattle:true,formationReady:true,goalConditionsMet:true}));
    assert.equal(next(first).kind,'refresh');
    assert.equal(next(first).mode,'wait');
    const fresh=structuredClone(first);
    fresh.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
    Object.assign(fresh.shop,{coins:30-cost,freeRefresh:false,refreshCost:2});
    const handoff=next(fresh);
    assert.equal(handoff.reason,'new-shop');
    assert.equal(handoff.spent,cost);
    assert.equal(handoff.rolls,1);
    assert.equal(next(first),handoff);
    const wrong=player(p);
    assert.equal(wrong(first).kind,'refresh');
    fresh.shop.coins-=1;
    assert.equal(wrong(fresh).reason,'unexpected-refresh');
  }
});

test('a confirmed hit returns exact offers without assuming how many the caller needs',()=>{
  const first=board({coins:10});
  Object.assign(first.shop,{language:'zh',refreshCost:2});
  const check=prepareCurrencyTurn({...base,review,before:first,reserve:0,buy:[],
    search:{targets:['风堇','缇宝'],reserve:8,limit:4,paidCost:2}});
  assert.equal(check(first,100).mode,'wait');
  assert.equal(check(first,300).kind,'refresh');
  const hit=structuredClone(first);
  hit.shop.coins=8;
  hit.shop.offers[2]={id:'s3',name:'风堇',cost:4};
  assert.equal(check(hit,650,400).mode,'wait');
  const end=check(hit,850,400);
  assert.deepEqual([end.mode,end.reason,end.spent,end.rolls],['review','target-found',2,1]);
  assert.equal(end.report,undefined);
  assert.deepEqual(end.hits,[{id:'s3',name:'风堇',cost:4}]);
  assert.equal(check(first,1200),end);
});

test('search preserves all visible hits across variable prices, free rolls and reserve amounts',()=>{
  function hit(coins,{reserve=0,quote=2,free=false,duplicate=false,special=false}={}) {
    const v=board({coins});
    const name=special?'星神★阿哈':'风堇';
    Object.assign(v.shop,{language:'zh',refreshCost:quote,freeRefresh:free});
    v.shop.offers[2]=special?{id:'s3',name,cost:5,variablePrice:true}:{id:'s3',name,cost:4};
    if(duplicate)v.shop.offers[0]={id:'s1',name,cost:4};
    const next=player({...base,before:v,reserve,buy:[],search:{targets:[name],limit:1}});
    const end=next(v);
    assert.equal(end.reason,'target-found');
    assert.equal(end.rolls,0);
    assert.deepEqual(end.hits,v.shop.offers.filter(c=>c.name===name).map(({id,name,cost})=>({id,name,cost})));
    assert.equal(end.report,undefined);
  }
  hit(8,{quote:0,free:true});
  hit(7,{quote:0,free:true});
  hit(8,{quote:null});
  hit(8,{quote:2,free:true});
  hit(8,{duplicate:true});
  hit(8,{special:true});
  hit(3);
  hit(10);
  hit(10,{reserve:2});
});

test('bounded search shares the verified pair and still demands a second identical quote',()=>{
  const first=board({coins:62});
  first.shop.refreshCost=2;
  const start=()=>createCurrencyPreparation({...base,before:first,reserve:50,buy:[],
    search:{targets:['飞霄'],limit:2,paidCost:2}});
  const next=start();
  assert.equal(next(first,100).mode,'wait');
  assert.equal(next(first,840).kind,'refresh');
  const fresh=structuredClone(first);
  fresh.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
  fresh.shop.coins=60;
  assert.equal(next(fresh,3130,2040).mode,'wait');
  const end=next(fresh,4460,2040);
  assert.deepEqual([end.reason,end.rolls,end.spent],['target-found',1,2]);
  const changed=start();
  assert.equal(changed(first,100).mode,'wait');
  const revised=structuredClone(first);
  revised.shop.refreshCost=0;
  revised.shop.freeRefresh=true;
  assert.equal(changed(revised,400).mode,'wait');
  assert.equal(changed(first,540).mode,'wait');
  assert.equal(changed(first,740).kind,'refresh');
  const mutated=start(),temp=structuredClone(first);
  assert.equal(mutated(temp,120).mode,'wait');
  temp.shop.refreshCost=0;
  temp.shop.freeRefresh=true;
  assert.equal(mutated(temp,380).mode,'wait');
});

test('the guild grant supports a paid roll only after the debit and never starts or expands a search',()=>{
  const first=board({coins:62});
  Object.assign(first.shop,{language:'zh',refreshCost:2,freeRefresh:false});
  const p={...base,before:first,buy:[],review:{drops:'none'},
    search:{targets:['飞霄'],limit:2,reserve:50,paidCost:2}};
  const bonus=structuredClone(first);
  bonus.refreshLevel={...first.level,bonus:'guild'};
  delete bonus.level;
  bonus.shop.coins=60;
  bonus.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
  assert.throws(()=>prepareCurrencyTurn({...p,before:bonus}));
  for(const mode of ['hit','wrong','price','partial','free','level']){
    const run=prepareCurrencyTurn(p);
    run(first,10);
    assert.equal(run(first,300).kind,'refresh');
    const v=structuredClone(bonus);
    if(mode==='price')v.shop.coins++;
    if(mode==='wrong')v.refreshLevel.bonus='other';
    if(mode==='free')v.shop.freeRefresh=true;
    if(mode==='level')v.refreshLevel.capacity++;
    if(mode==='partial'){
      v.shop.offers.pop();
      v.shop.unresolved=['s5'];
      v.shop.complete=false;
      assert.equal(run(v,670,440).reason,'reading-offer');
      continue;
    }
    const a=run(v,950,440);
    const b=run(v,1150,440);
    assert.equal(a.mode,'wait');
    if(mode==='hit')assert.deepEqual([b.reason,b.spent,b.rolls],['target-found',2,1]);
    else assert.deepEqual([b.mode,b.spent,b.rolls],['wait',0,0]);
  }
});

test('a paid roll obscured by bonus XP still needs the same shelf and full level twice',()=>{
  const first=board({coins:62});
  Object.assign(first.shop,{language:'zh',refreshCost:2,freeRefresh:false});
  const fresh=structuredClone(first);
  [fresh.shop.offers[0],fresh.shop.offers[1]]=[{id:'s1',name:'飞霄',cost:3},{id:'s2',name:'真珠',cost:1}];
  fresh.shop.coins=60;
  for(const mode of ['stable','one','other','free','debit','timeout','level']){
    const run=prepareCurrencyTurn({...base,before:first,buy:[],review:{drops:'none'},
      search:{targets:['飞霄'],limit:3,reserve:50,paidCost:2}});
    run(first,10);
    assert.equal(run(first,300).kind,'refresh');
    run(first,600,450);
    run(first,800,450);
    const flash=structuredClone(fresh);
    delete flash.level;
    if(mode==='other')flash.shop.offers[0]={id:'s1',name:'镜流',cost:3};
    if(mode==='free')Object.assign(flash.shop,{freeRefresh:true,refreshCost:0});
    if(mode==='debit')flash.shop.coins=61;
    assert.equal(run(flash,1400,450).mode,'wait');
    if(mode!=='one')assert.equal(run(flash,1700,450).mode,'wait');
    const full=structuredClone(fresh);
    if(mode==='level')full.level.capacity++;
    const t=mode==='timeout'?6900:4100;
    const a=run(full,t,450);
    const b=run(full,t+200,450);
    const end=run(full,t+400,450);
    if(mode==='stable'){
      assert.deepEqual([a.mode,b.mode],['wait','wait']);
      assert.deepEqual([end.reason,end.rolls,end.spent],['target-found',1,2]);
    }else assert.deepEqual([end.reason,end.rolls], [mode==='level'?'board-changed':'missing-receipt',0]);
  }
});

test('a bounded search stops at the first target and returns a single verified debit',()=>{
  const first=board({coins:62});
  first.shop.refreshCost=2;
  const next=player({...base,before:first,reserve:50,buy:[],search:{targets:['飞霄'],limit:2,paidCost:2}});
  assert.equal(next(first).kind,'refresh');
  const fresh=structuredClone(first);
  fresh.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
  fresh.shop.coins=60;
  const r=next(fresh);
  assert.equal(r.reason,'target-found');
  assert.equal(r.rolls,1);
  assert.equal(r.spent,2);
  assert.equal(r.hits[0].id,'s1');
  assert.equal(next(first).reason,'target-found');
});
