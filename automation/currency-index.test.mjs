import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCurrencyIndex, currencyIndexFile, currencySightings, indexKinds,
  createCurrencyDiscovery, reviewedCurrencyOptions } from './currency-index.mjs';
import { openGameSession } from '../session.mjs';

const scope = {version:'4.7',season:'Voyage Into the Canvas'};
const fact = {kind:'lineup-character',name:'新队友',source:'data-bank',
  fields:{shopCost:3, roles:['support'], positions:['back'], bondsZh:['连击','能量']}};
async function temp(t) {
  const dir=await mkdtemp(join(tmpdir(),'rail-bank-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return join(dir,'shared.json');
}

test('the shared seed and deltas survive a component upgrade without copying profiles', async t=>{
  const file=await temp(t);
  const old=currencyIndexFile(join('home','components','1234567890abcdef0123','.local','profile.json'));
  assert.equal(old,currencyIndexFile(join('home','profile.json')));
  const index=createCurrencyIndex(file);
  const status=await index(scope);
  assert.equal(status.firstUse,true);
  assert.ok(status.counts['lineup-character']>=60 && status.counts.bond>=23);
  assert.equal(status.next,'check-data-bank');
  for(const kind of indexKinds) await index({...scope,op:'checked',kind,confirmed:true});
  const another=createCurrencyIndex(file);
  assert.equal((await another(scope)).next,'guide');
  const known=await another({...scope,op:'lookup',kind:'lineup-character',name:'星期日'});
  assert.deepEqual(known.fields.roles,['support']);
  const seen=[{kind:'lineup-character',name:fact.name}];
  assert.equal((await another({...scope,op:'observe',seen})).added.length,1);
  assert.equal((await index({...scope,op:'observe',seen})).added.length,0);
  const write={...scope,op:'record',entries:[fact],confirmed:true};
  assert.deepEqual((await index(write)).learned,[fact.name]);
  assert.equal((await another(write)).updated,false);
  assert.equal((await another(scope)).pending.length,0);
  assert.equal((await another({...scope,op:'lookup',...seen[0]})).fields.shopCost,3);
  const change={...write,entries:[{...fact,fields:{shopCost:2}}]};
  await assert.rejects(index(change),/conflict/);
  await index({...change,replaceConfirmed:true});
  const after=await another({...scope,op:'lookup',...seen[0]});
  assert.equal(after.fields.shopCost,2);
  assert.deepEqual(after.fields.roles,['support']);
  assert.doesNotMatch(await readFile(file,'utf8'),/uid|account|home|profile|proof|eidolon|\.jpg/i);
});

test('4.8 records a fresh journal and can verify prices that agree with the historical catalog',async t=>{
  const profile=await temp(t);
  const newer={...scope,version:'4.8'};
  const olderFile=currencyIndexFile(profile);
  const newFile=currencyIndexFile(profile,undefined,newer.version);
  assert.notEqual(newFile,olderFile);
  assert.throws(()=>currencyIndexFile(profile,undefined,'../../dst'));
  const older=createCurrencyIndex(olderFile);
  const fresh=createCurrencyIndex(newFile,newer.version);
  const card={kind:'lineup-character',name:'星期日'};
  const previous=await older({...scope,op:'lookup',...card});
  assert.deepEqual(previous.fields.roles,['support']);
  assert.equal(await fresh({...newer,op:'lookup',...card}),null);
  const seen=await fresh({...newer,op:'observe',seen:[card]});
  assert.equal(seen.referenceVersion,'4.7');
  assert.equal(seen.seeded,0);
  assert.equal(seen.added.length,1);
  const entry={...card,source:'in-game',fields:{shopCost:previous.fields.shopCost}};
  const saved=await fresh({...newer,op:'record',confirmed:true,entries:[entry]});
  assert.deepEqual(saved.learned,['星期日']);
  assert.equal(saved.recorded[card.kind],1);
  assert.deepEqual((await fresh({...newer,op:'lookup',...card})).fields,entry.fields);
  assert.deepEqual(await fresh({...newer,op:'context'}),[entry]);
  assert.deepEqual(await older({...scope,op:'context'}),[]);
  const raw=await readFile(newFile,'utf8');
  await assert.rejects(createCurrencyIndex(newFile)(scope),/invalid-currency-index/);
  assert.equal(await readFile(newFile,'utf8'),raw);
  await assert.rejects(fresh({...newer,op:'record',confirmed:true,entries:[{...entry,uid:'12345'}]}));
});

test('bad proof, unsupported seasons, private fields and unreadable files cannot modify the journal',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file);
  const write={...scope,op:'record',entries:[fact],confirmed:true};
  for(const bad of [{version:'4.8'},{season:'other'},{confirmed:false},{entries:[fact,fact]},
    {entries:[{...fact,uid:1}]},{entries:[{...fact,fields:{eidolon:3}}]},
    {entries:[{...fact,fields:{roles:['other']}}]},{entries:[{...fact,name:'123456789'}]},
    {entries:[{...fact,source:'guide'}]}]) await assert.rejects(index({...write,...bad}));
  await assert.rejects(readFile(file),{code:'ENOENT'});
  await writeFile(file,'broken');
  await assert.rejects(index(write));
  assert.equal(await readFile(file,'utf8'),'broken');
});

test('only complete, unobstructed detections become leads, never account unlocks',()=>{
  const view={kind:'preparation',family:'currency',shopOpen:true,
    shop:{complete:true,offers:[{id:'s1',name:'大黑塔',owned:true,account:'private'}]}};
  assert.deepEqual(currencySightings(view),[{kind:'lineup-character',name:'大黑塔'}]);
  for(const patch of [{ui:{covered:true}},{assist:true},{shopOpen:false},{shop:{complete:false}}])
    assert.deepEqual(currencySightings({...view,...patch}),[]);
  assert.deepEqual(currencySightings({kind:'currencyIndex',category:'currency-equipment',readOnly:true,name:'员工投影仪'}),
    [{kind:'consumable',name:'员工投影仪'}]);
  assert.deepEqual(currencySightings({kind:'currencyIndex',category:'lineup-character',name:null,readOnly:true}),[]);
});

test('a session uses previously confirmed facts for decisions with no game inputs',async t=>{
  const file=await temp(t), tab={click(){throw Error('unexpected input')}};
  const open=()=>openGameSession(tab,{currencyIndexFile:file,screenAssist:false,captureTraining:false});
  const game=await open();
  const request={...scope,kind:'supply',family:'currency',runMode:'standard',state:{preferredBond:'连击'},
    candidates:[{id:'a',name:fact.name},{id:'b',name:'大黑塔'}]};
  assert.deepEqual((await game.adviseChoice(request)).preferredIds,[]);
  await game.currencyIndex({...scope,op:'record',entries:[fact],confirmed:true});
  const fresh=await open();
  const result=await fresh.adviseChoice(request);
  assert.deepEqual(result.preferredIds,['a']);
  assert.ok(!result.action);
  assert.deepEqual((await fresh.adviseChoice({...request,version:'5.0'})).preferredIds,[]);
});

test('a verified currency opening returns the first-use checklist, with no automatic UI actions',async t=>{
  const file=await temp(t);
  const game=await openGameSession({click:assert.fail,pressKey:assert.fail},
    {currencyIndexFile:file,screenAssist:false,captureTraining:false});
  const runMode='standard', identity={sessionId:'sim',cycleId:'cycle'};
  const start=()=>game.start({flow:'currency',...identity,plan:{kind:'rank',runMode}});
  const frame={...scope,screen:'mode-select',runMode,observation:{...identity,
    auth:'ready',blocker:'none',screenVerified:true,width:1280,height:720,
    coordinateSpace:'tab-click',stateKey:'mode-select',capturedAt:Date.now()}};
  const other=await start()({...frame,observation:{...frame.observation,sessionId:'other'}});
  assert.equal(other.indexStatus,undefined);
  await assert.rejects(readFile(file),{code:'ENOENT'});
  const first=await start()(frame);
  assert.equal(first.mode,'agent');
  assert.equal(first.indexStatus.firstUse,true);
  assert.equal(first.indexStatus.next,'check-data-bank');
  assert.deepEqual(first.indexStatus.remaining,indexKinds);
});

test('a damaged journal preserves the original file and allows built-in comparisons',async t=>{
  const file=await temp(t);
  await writeFile(file,'bad-json');
  const game=await openGameSession({click:assert.fail},{currencyIndexFile:file,captureTraining:false});
  const request={...scope,family:'currency',runMode:'standard',kind:'lineup',
    state:{preferredBond:'能量',bondCounts:{能量:1}},candidates:[
      {id:'gain',bondDeltas:{能量:1}},{id:'keep',bondDeltas:{能量:0}}]};
  const result=await game.adviseChoice(request);
  assert.deepEqual(result.preferredIds,['gain']);
  assert.equal(result.indexStatus.next,'review-storage');
  assert.equal(await readFile(file,'utf8'),'bad-json');
});

const current={...scope,version:'4.8',runMode:'standard'};
test('unselected effects include instant purchases and alternate gear without expanding the bank',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  const items=await index({...current,op:'reference'});
  assert.equal(new Set(items.map(o=>o.kind+'/'+o.name)).size,items.length);
  for(const [kind,name,check] of [['shop-effect','一鼓作气',/每人限一次/],
    ['currency-equipment','炫酷墨镜LV.1',/隐藏分/],['bond','幻月游戏·经验',/11 级/]]){
    const q={...current,kind,name,op:'lookup'};
    assert.match((await index(q)).standard.effect,check);
    assert.equal(await index({...q,runMode:'overclock'}),null);
  }
  for(const item of items)assert.ok((await index({...current,op:'lookup',name:item.name,kind:item.kind})).standard);
  assert.ok(!indexKinds.includes('shop-effect'));
  await assert.rejects(readFile(file),{code:'ENOENT'});
});
const shelf={kind:'preparation',family:'currency',shopOpen:true,
  shop:{readOnly:true,complete:true,unresolved:[],soldOut:['s3','s4','s5'],
    offers:[{name:'星期日',cost:2,id:'s1'},{name:'真珠',cost:1,id:'s2'}]}};
const ready=capturedAt=>({capturedAt,screenVerified:true,auth:'ready',blocker:'none'});
test('the first and last unbought cards survive a batch even when the final board hides the shop',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  const d=createCurrencyDiscovery(current,index);
  d.observe(shelf,ready(1));
  d.observe(shelf,ready(210));
  d.observe({...shelf,shopOpen:false},ready(421));
  const status=await d.flush();
  assert.equal(status.seen,2);
  assert.deepEqual(status.learned,['星期日','真珠']);
  assert.equal((await index(current)).pending.length,0);
  const records=await index({...current,op:'context'});
  assert.deepEqual(records.map(r=>r.fields),[{shopCost:2},{shopCost:1}]);
  assert.doesNotMatch(await readFile(file,'utf8'),/s1|s2|chosen|owned|user|account|roster/);
  const repeat=createCurrencyDiscovery(current,index);
  repeat.observe(shelf,ready(520));
  repeat.observe(shelf,ready(740));
  assert.deepEqual((await repeat.flush()).learned,[]);
});

test('weak or stale evidence stays pending and a storage conflict cannot overwrite prior facts',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  const d=createCurrencyDiscovery(current,index);
  for(const change of [{screenVerified:false},{auth:'expired'},{blocker:'modal'}])
    d.observe(shelf,{...ready(12),...change});
  d.observe({...shelf,ui:{covered:true}},ready(15));
  assert.equal(await d.flush(),undefined);
  await assert.rejects(readFile(file),{code:'ENOENT'});
  d.observe(shelf,ready(200));
  d.observe(shelf,ready(200));
  d.observe(shelf,ready(2430));
  d.observe({...shelf,shop:{...shelf.shop,complete:false,unresolved:['s4']}},ready(2600));
  assert.equal((await d.flush()).added.length,2);
  assert.equal((await index(current)).recorded['lineup-character'],0);
  const prior={kind:'lineup-character',name:'星期日',fields:{shopCost:3},source:'data-bank'};
  await index({...current,op:'record',confirmed:true,entries:[prior]});
  const next=createCurrencyDiscovery(current,index);
  next.observe(shelf,ready(3000));next.observe(shelf,ready(3110));
  assert.equal((await next.flush()).next,'review-storage');
  assert.equal((await index({...current,op:'lookup',kind:prior.kind,name:prior.name})).fields.shopCost,3);
});

test('observed comparisons retain rejected choices, hypothetical comparisons and account labels stay out',async t=>{
  const file=await temp(t),game=await openGameSession({click:assert.fail},
    {currencyIndexFile:file,screenAssist:false,captureTraining:false});
  const page={...current,family:'currency',kind:'investment',state:{investmentGoal:'four-cost-upgrade'},
    candidates:['幻月集结','创伤小组','四费晋升'].map((name,i)=>({name,id:String(i)}))};
  assert.deepEqual((await game.adviseChoice(page)).preferredIds,['2']);
  assert.equal((await game.currencyIndex(current)).pending.length,0);
  const r=await game.adviseChoice({...page,observed:true});
  assert.deepEqual(r.indexStatus.pending.map(x=>x.name),page.candidates.map(c=>c.name));
  const other={...page,observed:true,kind:'supply',candidates:[{name:'private-alias',equipment:'幸运星'}]};
  assert.deepEqual(reviewedCurrencyOptions(other),[{kind:'currency-equipment',name:'幸运星'}]);
  const list=reviewedCurrencyOptions({...page,kind:'plot-armor',observed:true,
    state:{item:'如履添翼'},visibleItems:['收割者','如履添翼']});
  assert.deepEqual(list.map(x=>x.name),['如履添翼','收割者']);
  assert.equal((await game.currencyIndex(current)).recorded.investment,0);
  const query={...current,op:'lookup',kind:'investment',name:'创伤小组'};
  assert.match((await game.currencyIndex(query)).standard.effect,/30%/);
  assert.equal(await game.currencyIndex({...query,runMode:'overclock'}),null);
});
