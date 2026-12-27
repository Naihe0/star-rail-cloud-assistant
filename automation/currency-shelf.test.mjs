import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRedShelf, witnessedRedShelf } from './currency-shelf.mjs';
import { currencyBoardNotes, prepareCurrencyTurn } from './currency-prep.mjs';
import { runCurrencyPreparation } from './currency-run.mjs';
import { bindSkippedOffer } from './currency-placement.mjs';
import { createCurrencyDiscovery } from './currency-index.mjs';

// Synthetic board. Only masks for the lettering and two independent prices.
const wrench='AAAAAAAAAAAAAAAAAAAAAAAAAHwSNB6cBxCwOEgOCMBAwIdwMQAGr4xv8wMEB0gTCQCA4RiQXgQAAAAAAAAAAAAAAAAA';
const one='AAAAAAAwAGAAgAAAAQACAAQACAAAAAAA',zero='AAAAAAA4AAgAEAEgAkAEgAAADgAAAAAA';
const frame=(price,colour=true,title=wrench)=>{
  const data=new Uint8Array(1280*720*4);
  function paint(x,y,on){
    const p=4*(1280*(y+34)+961+x);
    data.set(on?[250,250,250,255]:colour?[185,41,62,255]:[45,84,164,255],p);
  }
  for(let y=154;y<181;y++)for(let x=0;x<165;x++)paint(x,y,false);
  function line(start,width,text){
    if(!text)return;
    const bits=Buffer.from(text,'base64');
    let i=0;
    for(let y=158;y<180;y+=2)for(let x=start;x<start+width;x+=2){
      if(bits[i>>3]&(1<<(i%8))){
        paint(x,y,true);paint(x+1,y,true);paint(x,y+1,true);paint(x+1,y+1,true);
      }
      i++;
    }
  }
  line(6,100,title);line(128,34,price);
  return {width:1280,height:720,data};
};
const page=()=>({family:'currency',kind:'preparation',shopOpen:true,slots:{readOnly:true},
  shop:{language:'zh',complete:false,readOnly:true,unresolved:['s5'],offers:[],freeRefresh:true,refreshCost:0}});
const read=p=>{
  const v=page();
  v.redShelf=inspectRedShelf(frame(p),v.shop);
  return v;
};
test('the same fifth red offer allows only one budgeted paid search with a verified replacement',async()=>{
  const make=(coins=25,replaced=false)=>{
    const v=page(),img=frame(one);
    for(let j=75;j<145;j++)for(let i=998;i<1080;i++)img.data.set([185,41,62,255],4*(1280*j+i));
    const cards=[['真珠',1],['镜流',3],['灵砂',1],['昔涟',4]];
    if(replaced)cards.reverse();
    Object.assign(v.shop,{coins,soldOut:[],freeRefresh:false,refreshCost:2,locked:false,
      offers:cards.map(([name,cost],i)=>({id:'s'+(i+1),name,cost}))});
    Object.assign(v.slots,{front:'++..',back:'+.....',bench:'..+......',deployed:3,benchUsed:1});
    v.level={readOnly:true,capacity:3,cost:4};
    v.redShelf=inspectRedShelf(img,v.shop);
    bindSkippedOffer(v.slots,{data:img.data,scale:1280/880,left:0,top:0,stride:5120},v.shop);
    return v;
  };
  const search={targets:['花火'],limit:3,reserve:23,paidCost:2};
  const plan={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',pendingChoice:false,
    before:make(),reserve:0,search,review:{drops:'collected',unknownOffersChecked:true}};
  const start=()=>{
    const run=prepareCurrencyTurn(plan);
    assert.equal(run(make(),50).mode,'wait');
    const ticket=run(make(),250);
    assert.equal(ticket.kind,'refresh');
    assert.equal(ticket.cost,2);
    return run;
  };
  const check=start();
  assert.equal(check(make(23,true),600).mode,'wait');
  const end=check(make(23,true),850);
  assert.equal(end.reason,'new-shop');
  assert.equal(end.rolls,1);
  assert.equal(end.spent,2);
  assert.equal(check(make(23,true),970).reason,'new-shop');
  // The public executor takes its own plan snapshot. It should reach
  // observation for the original board only, never for a JSON lookalike.
  async function reads(before){
    let frames=0,clicks=0;
    await runCurrencyPreparation({click:()=>clicks++,getAXState:()=>{}},{
      sessionId:'cw',cycleId:'current',planId:'red',plan:{...plan,before,finalNode:false,
        goal:{kind:'rank',runMode:'standard'}},
      observe:async()=>{frames++;return {observation:{auth:'expired'}}}
    });
    assert.equal(clicks,0);
    return frames;
  }
  assert.equal(await reads(plan.before),1);
  assert.equal(await reads({...plan.before,shop:structuredClone(plan.before.shop)}),0);
  assert.equal(await reads({...plan.before,redShelf:structuredClone(plan.before.redShelf)}),0);
  assert.equal(await reads({...plan.before,redShelf:make().redShelf}),0);
  for(const patch of [{before:structuredClone(plan.before)},{before:make(24)},
    {search:{...search,paidCost:undefined}},{review:{drops:'none'}},{startBattle:true},
    {search:{...search,targets:['真珠']}}])assert.throws(()=>prepareCurrencyTurn({...plan,...patch}));
  for(const patch of [{locked:true},{refreshCost:1},{coins:24}]) {
    const run=prepareCurrencyTurn(plan),changed=make();
    run(make(),50);
    Object.assign(changed.shop,patch);
    assert.notEqual(run(changed,260).mode,'candidate');
  }
  const short=start();
  short(make(22,true),600);
  assert.notEqual(short(make(22,true),900).reason,'new-shop');
});
test('similarly named magic cards and a recruit effect keep separate labels and quotes',()=>{
  const simple='AAAAAAAAAAAAAAAAAAAAAAAAAH4+vp8PB/CpJBQ+HoClwnD5MICfD+Pn4wF+fghNTwmAISBMfwQAAAAAAAAAAAAAAAAA';
  const surprise='AAAAAAAAAAAAAAAAAAAAAAAAAHwevp8PB/j5JBQ+HiDkw3D5MACdD+Pn4wFsPghNTwnQ+CBMfwQAAAAAAAAAAAAAAAAA';
  const recruit='AAAAAAAAAAAAAAAAACMEHQAAACwQnqwAALBAUNECAMAOw88KAIAPCg0vAAA+RFSIAABQCNp6AgAAAAAAAAAAAAAAAAAA';
  for(const [title,price,name,quote] of [[surprise,'AAAAAAA4ANAAgAGAAQAGAAwADgAAAAAA','惊喜午夜魔术',3],
      ['AAAAAAAAAAAAAAAAAAAaHwAAAEh8fJQAACDw8dMDAMDP508JAAASPz89AAAA/HwQAAAQQPFBAAAAAAAAAAAAAAAAAAAA',
       'AAAAAAA4ANgAEAEgA0AEgA0ADgAAAAAA','开幕叠甲',0],
      ['AAAAAAAAAAAAAAAAAAQcCAAAAHwE/GQAAPjjw5AAAIBCYe8HAAAfFRktAAD8tCQsAABA+PuLAAAAAAAAAAAAAAAAAAAA',
       'AAAAAAB8ANgAgACAAQABAAIABgAAAAAA','幸运连环',7],
      ['AAAAAAAAAAAAAAAAAAAIBAEAAM5efJwAANjq89EDAOCvgMcJAIC+vqA9AAC+niiUAAAIw5PTAwAAAAAAAAAAAAAAAAAA',
       'AAAAAAB8ABgAMADgAwAGAAwADgAAAAAA','阿哈亮相',5],
      ['AAAAAAAAAAAAAAAAAAEcIwAAADQQLBAAAPDjsEAAAGBDzA4DAAANjw8KAAC0SD5MAAAwk1kIAgAAAAAAAAAAAAAAAAAA',
       'AAAAAAAwACAAYABAAcAGgA8AGAAAAAAA','优秀新人',4],
      ['AAAAAAAAAAAAAAAAAAMCAQEAAMzMTEwAAHBxEREBAMDOysQEAAC/v5ERAABcXEREAADg65ORAQAAAAAAAAAAAAAAAAAA',
       'AAAAAAA4ANgAsAFgA8AGgA0ADgAAAAAA','敲敲打打',0],
      [simple,one,'简单午夜魔术',1],[recruit,'AAAAAAB8ANgAgACAAQABAAIABgAAAAAA','新人报到',7]]){
    const v=page();
    assert.deepEqual(inspectRedShelf(frame(price,true,title),v.shop).cards,[{id:'s5',name,quote}]);
    assert.equal(v.shop.complete,false);
  }
});
test('red shop hints distinguish a zero quote from a dim price without completing the shelf',()=>{
  for(const [price,n] of [[zero,0],[one,1],[null,undefined]]){
    const v=read(price),c=v.redShelf.cards[0];
    assert.equal(c.name,'阿哈·拆装扳手');
    assert.equal(c.quote,n);
    assert.equal('quote' in c,n!==undefined);
    assert.deepEqual(v.shop,page().shop);
    assert.deepEqual(currencyBoardNotes(v),{readOnly:true,specials:[c],checkSlots:['s5'],freeRefresh:true});
    assert.equal(currencyBoardNotes({...v,pendingChoice:true}),undefined);
    assert.equal(witnessedRedShelf(structuredClone(v.shop)),undefined);
    assert.throws(()=>{c.quote=9});
  }
});
test('a four-coin red star and a free smelter remain read-only special goods',()=>{
  const star='AAAAAAAAAAAAAAAAAAAAHwAAAHwERAAAAPjjEwEAAIBAQQEAAAAfFR8AAAAwtHwAAABA+PMBAAAAAAAAAAAAAAAAAAAA';
  const smelter='AAAAAAAAAAAAAAAAAAAIABAAAO5mQKHBA9hqw+/vAWAAAAAEPYCunnx8FAC+DiBQMQAIw6PvrwAAAAAAAAAAAAAAAAAA';
  for(const [name,title,price,n] of [['幸运星',star,'AAAAAAAgACAAQABAAYACgA8AGAAAAAAA',4],
      ['阿哈·冶金炉',smelter,'AAAAAAA4ANgAEAEgA0AGgA0ADgAAAAAA',0]]){
    const v=page();
    assert.deepEqual(inspectRedShelf(frame(price,true,title),v.shop).cards,[{id:'s5',name,quote:n}]);
    assert.deepEqual(v.shop,page().shop);
    assert.equal(inspectRedShelf(frame(price,false,title),v.shop),undefined);
  }
});

test('ignore shuffle masks, non-red offers, covered scenes and unsupported images',()=>{
  const v=page(),a=frame(one);
  for(const patch of [{unresolved:[]},{unresolved:['s0']},{language:'en'},{complete:true},{readOnly:false}])
    assert.equal(inspectRedShelf(a,{...v.shop,...patch}),undefined);
  for(const img of [frame(one,false),frame(one,true,''),{...a,width:1200},{...a,data:a.data.slice(0,300)}])
    assert.equal(inspectRedShelf(img,v.shop),undefined);
  const strange=inspectRedShelf(frame(one,true,Buffer.alloc(69,255).toString('base64')),v.shop);
  assert.deepEqual(strange.cards,[{id:'s5'}]);
  assert.equal(currencyBoardNotes({...v,ui:{covered:true}}),undefined);
});
test('the journal retains unbought goods and distinct quotes separately from character costs',async()=>{
  const scope={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
  const index=()=>{throw Error('never write a special offer as an ordinary item')};
  const run=createCurrencyDiscovery(scope,index);
  const ready={auth:'ready',blocker:'none',screenVerified:true};
  for(const [i,p]of [zero,zero,one,null].entries())run.observe(read(p),{...ready,capturedAt:i*100+10});
  const report=await run.flush();
  assert.deepEqual(report.specials,[{kind:'shop-effect',name:'阿哈·拆装扳手',quotes:[0,1]}]);
  const guarded=createCurrencyDiscovery(scope,index);
  guarded.observe(read(one),{...ready,screenVerified:false,capturedAt:600});
  guarded.observe(structuredClone(read(one)),{...ready,capturedAt:700});
  guarded.observe({...read(one),ui:{covered:true}},{...ready,capturedAt:800});
  assert.equal(await guarded.flush(),undefined);
  const overclock=createCurrencyDiscovery({...scope,runMode:'overclock'},index);
  overclock.observe(read(one),{...ready,capturedAt:900});
  assert.equal(await overclock.flush(),undefined);
});
