import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCurrencyIndex, currencyIndexFile, currencySightings, indexKinds,
  createCurrencyDiscovery, reviewedCurrencyOptions } from './currency-index.mjs';
import { openGameSession } from '../session.mjs';
import { inspectOfferRows, witnessedOfferRows } from './currency-placement.mjs';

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
test('local coverage unions descriptions and facts independently of account unlocks',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  const snap={kind:'investment-environment',total:72,unlocked:15,visible:[
    {name:'已见但未选',unlocked:false},{name:'已解锁待补',unlocked:true},{name:'效果已读'}]};
  const op={...current,op:'coverage',catalogs:[snap]};
  const first=await index(op);
  await assert.rejects(readFile(file),{code:'ENOENT'});
  await index({...current,op:'observe',seen:[{kind:snap.kind,name:'已见但未选'},{kind:snap.kind,name:'只见名字'}]});
  await index({...current,op:'record',confirmed:true,entries:[{kind:snap.kind,name:'效果已读',
    fields:{startingBond:'召唤'},source:'in-game'}]});
  await index({...current,op:'recordEffects',confirmed:true,entries:['已见但未选','效果已读'].map(name=>({
    kind:snap.kind,name,effect:'开局获得一个羁绊。'}))});
  const raw=await readFile(file,'utf8'),r=await index(op);
  assert.equal(r.known-first.known,2);
  assert.equal(r.withEffect-first.withEffect,2);
  assert.equal(r.withFields-first.withFields,1);
  assert.equal(r.byKind[snap.kind].pending,1);
  assert.equal(r.byKind[snap.kind].fields.startingBond,1);
  assert.deepEqual(r.snapshots[0],{kind:snap.kind,total:72,unlocked:15,visible:3,
    unlockedSeen:1,lockedSeen:1,matched:2,withEffect:2,complete:false,
    lockedKnown:['已见但未选'],unlockedMissing:['已解锁待补'],missingText:['已解锁待补']});
  assert.equal(await readFile(file,'utf8'),raw);
  assert.doesNotMatch(raw,/已解锁待补|unlocked|visible/);
  for(const change of [{total:14},{unlocked:0},{visible:[snap.visible[0],snap.visible[0]]},
      {visible:[{kind:'bond',name:'其他'}]}])
    await assert.rejects(index({...op,catalogs:[{...snap,...change}]}),/catalog/);
  const mixed=await index({...op,catalogs:[{kind:'currency-equipment',total:154,unlocked:77,
    visible:[{kind:'consumable',name:'员工投影仪'}]}]});
  assert.equal(mixed.snapshots[0].visible,1);
  assert.equal(mixed.snapshots[0].lockedSeen,0);
});
test('catalog totals count verified matches separately from locked, unknown and unseen cards',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  const gear={kind:'currency-equipment',total:154,unlocked:78,visible:[
    {name:'轮滑鞋',unlocked:true},{name:'好运令牌',kind:'consumable',unlocked:false},
    {name:'未知道具',unlocked:false}]};
  const investments={kind:'investment',total:298,unlocked:51,visible:[
    {name:'黄金期货'},{name:'已见新卡',unlocked:true}]};
  const read=catalogs=>index({...current,op:'coverage',catalogs});
  const r=await read([gear,investments]);
  assert.deepEqual(r.catalogTotals,{total:452,visible:5,unseen:447,unlocked:129,
    matched:3,withEffect:3,lockedKnown:1,unlockedMissing:1,unknownStatus:1});
  assert.equal((await read([])).catalogTotals,null);
  const nested=await read([gear,{kind:'consumable',total:12,unlocked:8,visible:[]}]);
  assert.equal(nested.catalogTotals,null);
  assert.equal(nested.snapshots.length,2);
  await assert.rejects(read([{...gear,total:Number.MAX_SAFE_INTEGER},investments]),/catalog/);
  await assert.rejects(readFile(file),{code:'ENOENT'});
});
test('lookupMany returns just this screen in order across categories, including misses and duplicates',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  const item={kind:'investment',name:'待选方案·金'},actor={kind:'lineup-character',name:'新队友'};
  await index({...current,op:'record',confirmed:true,entries:[fact]});
  await index({...current,op:'recordEffects',confirmed:true,entries:[{...item,effect:'获得一次免费刷新。'}]});
  const original=await readFile(file,'utf8');
  const items=[actor,{kind:'plot-armor',name:'新光环'},item,{kind:'currency-equipment',name:' 火力风暴潮 '},
    {...item,name:'待选方案•金'},{kind:'shop-effect',name:'一鼓作气'},{kind:'node-rule',name:'一鼓作气'}];
  const batch={...current,op:'lookupMany',items},rows=await index(batch);
  assert.deepEqual(rows,await Promise.all(items.map(i=>index({...current,...i,op:'lookup'}))));
  assert.deepEqual(rows[0].fields,fact.fields);
  assert.equal(rows[1],null);
  assert.match(rows[2].standard.effect,/免费刷新/);
  assert.match(rows[3].standard.effect,/每次攻击/);
  assert.doesNotMatch(rows[3].standard.effect,/阿哈/);
  assert.deepEqual(rows[4],rows[2]);
  rows[2].standard.effect='修改返回值';
  assert.match(rows[4].standard.effect,/免费刷新/);
  assert.match(rows[5].standard.effect,/每人限一次/);
  assert.equal(rows[6],null);
  assert.deepEqual(await index({...batch,runMode:'overclock'}),[rows[0],null,null,null,null,null,null]);
  for(const bad of [[],Array(101).fill(item),Array(3),[null],[{...item,id:1}],[{...item,kind:'other'}],
    [{...item,name:'123456'}]])await assert.rejects(index({...batch,items:bad}),/invalid-index-query/);
  assert.equal(await readFile(file,'utf8'),original);
});
test('confirmed Standard effects survive restarts without changing the shared journal',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  await index(current);
  const original=await readFile(file,'utf8');
  const row={kind:'investment',name:'新卡·金',effect:'战斗后获得 2 金。'};
  const environment={kind:'investment-environment',name:'随机环境',effect:'开始额外获得 6 金。'};
  const event={kind:'encounter',name:'奖励节点',effect:'恢复 20 点小队生命。'};
  const write={...current,op:'recordEffects',confirmed:true,entries:[row,environment,event]};
  const prior=(await index({...current,op:'reference'})).length;
  assert.deepEqual((await index(write)).learned,write.entries.map(r=>r.name));
  assert.equal((await index(write)).updated,false);
  const fresh=createCurrencyIndex(file,'4.8');
  assert.equal((await fresh({...current,op:'reference'})).length,prior+3);
  const q={...current,op:'lookup',kind:row.kind,name:'新卡•金'};
  assert.equal((await fresh(q)).standard.effect,row.effect);
  assert.equal(await fresh({...q,runMode:'overclock'}),null);
  assert.deepEqual(await fresh({...current,op:'context'}),[]);
  assert.equal(await readFile(file,'utf8'),original);
  const game=await openGameSession({}, {currencyIndexFile:file,screenAssist:false,captureTraining:false});
  const page={...current,family:'currency',kind:'investment',
    candidates:[row.name,'创伤小组','四费晋升'].map((name,id)=>({id:String(id),name}))};
  const info=await game.adviseChoice(page);
  assert.equal(info.candidates[0].reasons[0],row.effect);
  assert.deepEqual(info.preferredIds,[]);
  assert.deepEqual((await game.adviseChoice({...page,state:{investmentGoal:'four-cost-upgrade'}})).preferredIds,['2']);
});

test('an incomplete or conflicting effect batch cannot change existing cards or expose private data',async t=>{
  const file=await temp(t),index=createCurrencyIndex(file,'4.8');
  const row={kind:'investment',name:'新卡',effect:'战斗后获得 2 金。'};
  const write={...current,op:'recordEffects',confirmed:true,entries:[row]};
  await index(write);
  const path=file.replace('.json','.effects.json'),first=await readFile(path,'utf8');
  for(const change of [{name:'账号'},{effect:'图片 C:/test.jpg'},{effect:'账号 12345678'},
    {kind:'unknown'},{kind:'lineup-character',name:'private-alias'},{effect:' '},{source:'home'}, {uid:123}]){
    await assert.rejects(index({...write,entries:[{...row,...change}]}),/unverified-standard-effect/);
  }
  for(const change of [{runMode:'overclock'},{confirmed:false},{entries:[]},{entries:[row,row]}])
    await assert.rejects(index({...write,...change}));
  await assert.rejects(index({...write,entries:[{...row,name:'另一张'},{...row,effect:'效果不同。'}]}),/conflict/);
  await assert.rejects(index({...write,replaceConfirmed:true,entries:[{...row,name:'四费晋升'}]}),/conflict/);
  assert.equal(await readFile(path,'utf8'),first);
  await writeFile(path,'{}');
  await assert.rejects(index(write),/invalid-standard-effects/);
  assert.equal(await readFile(path,'utf8'),'{}');
  await assert.rejects(readFile(file),{code:'ENOENT'});
});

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
test('two independently read CN position icons can add unbought rows, never override a verified detail',async t=>{
  const index=createCurrencyIndex(await temp(t),'4.8');
  const make=(back=true,blocked=false)=>{
    const v=structuredClone(shelf),data=new Uint8Array(1280*720*4);
    v.shop.language='zh';
    for(const [x,y,solid] of [[389,55,false],[389,67,back],[568,55,true],[568,67,false]]){
      for(let j=-5;j<=5;j++)for(let i=-5;i<=5;i++){
        if(solid || Math.max(Math.abs(i),Math.abs(j))===5){
          const pos=4*(x+i+(y+j)*1280);
          data.fill(235,pos,pos+3);
        }
      }
    }
    if(blocked)data.fill(244,4*(381+55*1280),4*(382+55*1280));
    v.offerRows=inspectOfferRows({scale:1280/880,top:0,left:0,stride:5120,data},v.shop);
    return v;
  };
  const a=make(),b=make();
  assert.deepEqual(a.offerRows.bySlot,{s1:['back'],s2:['front']});
  assert.equal(make(false).offerRows.bySlot.s1,undefined);
  assert.equal(make(true,true).offerRows.bySlot.s1,undefined);
  assert.equal(witnessedOfferRows(structuredClone(a.shop),a.shop.offers[0]),undefined);
  a.offerRows.bySlot.s1[0]='front';
  assert.deepEqual(witnessedOfferRows(a.shop,a.shop.offers[0]),['back']);
  const stale=createCurrencyDiscovery(current,index);
  stale.observe(a,ready(50));stale.observe(a,ready(120));
  await stale.flush();
  const lookup=name=>index({...current,op:'lookup',kind:'lineup-character',name});
  assert.deepEqual((await lookup('星期日')).fields,{shopCost:2});
  await index({...current,op:'record',confirmed:true,entries:[{name:'真珠',kind:'lineup-character',
    source:'data-bank',fields:{positions:['back']}}]});
  const d=createCurrencyDiscovery(current,index);
  d.observe(a,ready(200));d.observe(b,ready(470));
  assert.deepEqual((await d.flush()).learned,['星期日']);
  assert.deepEqual((await lookup('星期日')).fields,{shopCost:2,positions:['back']});
  assert.deepEqual((await lookup('真珠')).fields,{shopCost:1,positions:['back']});
});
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
