import test from 'node:test';
import assert from 'node:assert/strict';
import {createCurrencyPreparation,prepareCurrencyTurn,reviewCurrencyTurn,resolveCurrencyOrder} from './currency-prep.mjs';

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
const tray=(orbs=[],coins=30)=>({...board({open:false}),boardCoins:coins,
  rewards:{readOnly:true,clear:!orbs.length,drops:orbs}});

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
  assert.equal(check(board(),610).id,'s2');
  assert.equal(check(board(a),1800).mode,'wait');
  assert.equal(check(board(a),7700).reason,'missing-receipt');
  assert.equal(check(board(b),7900).mode,'review');
  const merge=prepareCurrencyTurn({...base,review,buy:[cards[0],{...cards[1],afterBench:'+........'}]});
  merge(board(),100);
  assert.equal(merge(board(),250).groupSize,undefined);
  assert.equal(merge(board(),400).mode,'wait');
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

test('fixed XP purchases work with a closed Chinese shop and reconcile once per group',()=>{
  const xp=(coins,level=3)=>({...tray([],coins),language:'zh',level:{readOnly:true,capacity:level,cost:4}});
  const input={...base,buy:[],before:xp(30),xpBuys:4,reserve:14};
  const next=prepareCurrencyTurn(input);
  const events=[30,30,30,26,26,22,18,14,14].map((x,i)=>next(xp(x),200*(i+1)));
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
  for(const changed of [xp(22),xp(26,4),xp(25),{...xp(26),level:{readOnly:true,capacity:3}},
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
    const step=send(hyBoard(70-4*Math.max(0,i-1)));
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

test('known mergers can free a slot, an unknown bench identity cannot be dragged',()=>{
  const buy=[{...cards[0],afterBench:'.........'},cards[1]];
  const next=player({...base,buy});
  assert.equal(next(board()).id,'s1');
  assert.equal(next(board({...a,bench:'.........'})).id,'s2');
  assert.equal(next(board({...b,bench:'+........'})).mode,'done');
  for (const from of [3,'s1']) assert.throws(()=>createCurrencyPreparation({...plan,buy,
    deploy:[{from,name:'真珠',row:'back',slot:2}]}));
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

test('a full formation cannot waive drops, boxes, shopping, equipment, bench or a boss budget',()=>{
  const boss={...plan,before:board({coins:62}),buy:[],deploy:[],levelTo:3,maxXp:0,
    review:{...review,node:'boss',interestCap:50}};
  assert.deepEqual(reviewCurrencyTurn(boss).needs,['surplus']);
  assert.equal(reviewCurrencyTurn(boss).surplus,12);
  assert.equal(reviewCurrencyTurn(boss,{spent:8,returned:4}).surplus,8);
  assert.equal(reviewCurrencyTurn({...boss,finalNode:true}).interestCap,0);
  assert.deepEqual(reviewCurrencyTurn({...boss,review:{...boss.review,hold:'no-upgrade'}}).needs,[]);
  const missing=player({...boss,before:board({open:false}),review:{node:'boss'}});
  const r=missing(board({open:false}));
  assert.equal(r.mode,'review');
  assert.deepEqual(r.report.needs,['drops','boxes','bench','equipment','shop','interest']);
  const next=player(boss);
  assert.equal(next(boss.before).report.surplus,12);
  const final=player({...boss,finalNode:true,review:{...review,node:'final',hold:'saving-for-level'}});
  assert.ok(final(boss.before).report.needs.includes('final-budget'));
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

test('a bounded search stops at the first target and returns a single verified debit',()=>{
  const first=board({coins:62});
  first.shop.refreshCost=2;
  const next=player({...base,before:first,reserve:50,buy:[],search:{targets:['飞霄'],limit:2,paidCost:2}});
  assert.equal(next(first).mode,'wait');
  assert.equal(next(first).kind,'refresh');
  const fresh=structuredClone(first);
  fresh.shop.offers[0]={id:'s1',name:'飞霄',cost:3};
  fresh.shop.coins=60;
  assert.equal(next(fresh).mode,'wait');
  const r=next(fresh);
  assert.equal(r.reason,'target-found');
  assert.equal(r.rolls,1);
  assert.equal(r.spent,2);
  assert.equal(r.hits[0].id,'s1');
  assert.equal(next(first).reason,'target-found');
});
