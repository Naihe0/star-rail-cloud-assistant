import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {shopLabels} from '../automation/battle-templates.mjs';
import {createCurrencyPortraitBuilder,createCurrencyPortraitReader,currencyNameConflicts}
  from '../automation/currency-portraits.mjs';
import {checkPortraitPlan,openPortraitHints,portraitFile} from '../native/currency-portraits.mjs';

const scope={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
const file='4.8-voyage.json';
function reference(){
  const entries={};
  for(const [i,name] of Object.keys(shopLabels).entries()){
    const rgb=name==='黑天鹅'?[221,120,68]:[30+i,197,217-i];
    entries[name]=Buffer.from(Array.from({length:73},()=>rgb).flat()).toString('base64');
  }
  return {format:'portrait-hints-1',...scope,entries};
}
function fixture(){
  const data=new Uint8Array(1280*720*4);
  for(let x=244;x<345;x++)for(let y=563;y<650;y++)data.set([221,120,68,255],4*(1280*y+x));
  const image={data,width:1280,height:720};
  const board={family:'currency',kind:'preparation',language:'zh',shopOpen:false,
    slots:{readOnly:true,bench:'++.......',front:'....',back:'......'}};
  return {image,board};
}

test('portrait recognition requires current mode, a complete roster and valid, distinct descriptors',()=>{
  const model=reference();
  for(const cfg of [{...scope,version:'4.7'},{...scope,runMode:'overclock'},{}]){
    assert.equal(createCurrencyPortraitReader(cfg,model),undefined);
    assert.throws(()=>createCurrencyPortraitBuilder(cfg),/season/);
  }
  for(const edit of [
    m=>delete m.entries['波提欧'],
    m=>m.entries['自定义']='x',
    m=>m.entries['黑天鹅']=m.entries['波提欧'],
    m=>m.entries['波提欧']=Buffer.alloc(219).toString('base64'),
    m=>m.format='old',m=>m.version='4.7'
  ]){
    const corrupted=structuredClone(model);
    edit(corrupted);
    assert.equal(createCurrencyPortraitReader(scope,corrupted),undefined);
  }
  const b=createCurrencyPortraitBuilder(scope);
  const {image}=fixture();
  assert.throws(()=>b.add(image,[]),/shop-labels/);
  assert.throws(()=>b.add(image,[{name:'黑天鹅',id:'s1'}]),/shop/);
  assert.equal(b.finish().model,undefined);
  assert.ok(b.finish().missing.includes('黑天鹅'));
});

test('a portrait is a read-only hint with the original slot and a row restriction, never a plan',()=>{
  const {image,board}=fixture(),m=reference();
  const read=createCurrencyPortraitReader(scope,m);
  const out=read(image,board);
  assert.equal(out.readOnly,true);
  assert.deepEqual(out.bench[0],{name:'黑天鹅',only:'back'});
  assert.equal(out.bench.length,9);
  assert.ok(out.bench.slice(1).every(v=>v===null));
  assert.ok(out.front.concat(out.back).every(v=>!v));
  assert.equal(read(image,{...board,alternate:'protagonist'}).bench[0].name,'黑天鹅');
  for(const patch of [{pendingChoice:true},{entering:true},{quickEquip:true},{language:'en'},
    {family:'other'},{alternate:'event'},{slots:{...board.slots,front:'++'}}])
    assert.equal(read(image,{...board,...patch}),undefined);
  assert.equal(read({...image,width:1200},board),undefined);
  assert.equal(read({...image,data:new Uint8Array(16)},board),undefined);
  const ambiguous=reference(),a=Buffer.from(ambiguous.entries['黑天鹅'],'base64');
  a[0]++;
  ambiguous.entries['灵砂']=a.toString('base64');
  assert.equal(createCurrencyPortraitReader(scope,ambiguous)(image,board).bench[0],null);
});

test('account, damage and guide choices do not affect a portrait reading',()=>{
  const {image,board}=fixture(),read=createCurrencyPortraitReader(scope,reference());
  const guide={core:['黑天鹅'],front:[],back:['黑天鹅']};
  const account={verified:true,characters:[{name:'黑天鹅',eidolon:2}]};
  const ctx={...scope,guide,account,leaders:['黑天鹅'],verified:true};
  assert.deepEqual(read(image,board,ctx),read(image,board));
  assert.equal(read(image,board,ctx).review,undefined);
});

test('a matching sale of a field copy stays with the caller, a wrong name stops input',()=>{
  const {image,board}=fixture(),read=createCurrencyPortraitReader(scope,reference());
  board.slots.back='+.....';
  for(let y=396;y<483;y++)for(let x=351;x<463;x++)
    image.data.set([221,120,68,255],4*(1280*y+x));
  const hints=read(image,{...board,boardCoins:19});
  assert.equal(hints.back[0].name,hints.bench[0].name);
  const plan={...scope,reserve:0,sell:[{from:1,name:'黑天鹅',verified:true},{from:2,name:'白露',verified:true}],
    search:{reserve:8,limit:6,paidCost:2}};
  assert.equal(checkPortraitPlan(hints,plan),undefined);
  assert.equal(checkPortraitPlan(hints,{...plan,review:{saleGoal:'trade'}}),undefined);
  assert.equal(checkPortraitPlan(hints,{...plan,sell:plan.sell.slice(1)}),undefined);
  assert.equal(checkPortraitPlan({...hints},plan),undefined);
  assert.equal(checkPortraitPlan(hints,{...plan,sell:[{from:1,name:'灵砂',verified:true}],
    review:{saleGoal:'space'}}).reason,'portrait-name-conflict');
});

test('check the full initial intent but not an empty square, a future purchase or an incoming replacement',()=>{
  const slot=name=>({name});
  const hints={readOnly:true,bench:[slot('灵砂'),slot('长夜月'),slot('姬子·启行'),slot('开拓者')],
    front:[slot('景元'),slot('灵砂')],back:[null,slot('黑天鹅')]};
  const plan={...scope,deploy:[
    {from:1,name:'花火',row:'front',slot:2},
    {from:2,name:'遐蝶',row:'front',slot:3},
    {from:'s2',name:'椒丘',row:'back',slot:1}],
    sell:[{from:3,name:'未识别角色'},{from:4,name:'自定义昵称'}],
    loadout:[{name:'花火',row:'front',slot:2},{name:'景元',row:'front',slot:1},
      {name:'托帕&账账',row:'back',slot:2}]};
  const original=structuredClone(plan);
  const conflicts=currencyNameConflicts(hints,plan);
  assert.deepEqual(conflicts.map(c=>c.visible),['姬子·启行','灵砂','长夜月','黑天鹅']);
  const issue=checkPortraitPlan(hints,plan);
  assert.equal(issue.reason,'portrait-name-conflict');
  assert.match(issue.message,/备战席3.*灵砂.*长夜月.*后排2/);
  assert.doesNotMatch(issue.message,/未识别角色|自定义昵称/);
  assert.equal(checkPortraitPlan(hints,{...plan,sell:[null]}),undefined);
  assert.equal(checkPortraitPlan(hints,{...plan,version:'4.7'}),undefined);
  assert.equal(checkPortraitPlan(undefined,plan),undefined);
  assert.deepEqual(plan,original);
});

test('the outgoing character comes from the field, not the original reserve portrait',()=>{
  const hints={readOnly:true,bench:[{name:'星神★阿哈'}],front:[{name:'火花'}]};
  const deploy=[{from:1,name:'星神★阿哈',row:'front',slot:1,replace:'火花'},
    {from:1,name:'火花',row:'back',slot:5}];
  assert.deepEqual(currencyNameConflicts(hints,{deploy}),[]);
  const wrong={...hints,front:[{name:'花火'}]};
  assert.deepEqual(currencyNameConflicts(wrong,{deploy}),
    [{kind:'displaced',row:'front',slot:1,name:'火花',visible:'花火'}]);
  assert.equal(currencyNameConflicts(hints,{deploy:[deploy[1]]})[0].row,'bench');
  const repeat=[deploy[0],{...deploy[1],replace:'星期日'}];
  assert.deepEqual(currencyNameConflicts(hints,{deploy:repeat}),[]);
  assert.equal(currencyNameConflicts(wrong,{deploy:repeat})[0].row,'front');
  const fresh={buy:[{id:'s1'}],deploy:[{...repeat[0],from:'s1'},{...repeat[1],from:2}]};
  assert.equal(currencyNameConflicts(wrong,fresh)[0].row,'front');
  assert.deepEqual(currencyNameConflicts(hints,fresh),[]);
});

test('missing, unsupported or unreadable local calibration cannot block ordinary review',async()=>{
  const home=await mkdtemp(join(tmpdir(),'portrait-reader-'));
  const index=join(home,file),model=portraitFile(index);
  try{
    assert.equal(await openPortraitHints(scope,index),undefined);
    assert.throws(()=>portraitFile(join(home,'4.7-voyage.json')),/wrong/);
    await writeFile(model,'{');
    assert.equal(await openPortraitHints(scope,index),undefined);
    await writeFile(model,JSON.stringify(reference()));
    assert.equal(typeof await openPortraitHints(scope,index),'function');
    assert.equal(await openPortraitHints({...scope,runMode:'overclock'},index),undefined);
  }finally{
    await unlink(model).catch(()=>{});
    await rmdir(home);
  }
});
