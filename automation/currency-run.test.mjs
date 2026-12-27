import test from 'node:test';
import assert from 'node:assert/strict';
import { battleTemplates } from './battle-templates.mjs';
import { compressViewport } from './tab-observer.mjs';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { inspectBattleFrame } from './battle-vision.mjs';
import { readLooseGear } from './currency-gear.mjs';
import { gatherAfterVictory, runCurrencyPreparation, inspectCurrencyReview, readCurrencyReview } from './currency-run.mjs';

// Synthetic, letterboxed controls. Each observation contains a distinct JPEG.
async function image(deployed,variant,screen='closed') {
  const width=960,height=495;
  const data=new Uint8ClampedArray(width*height*4);
  const pixel=(x,y,rgb)=>data.set([...rgb,255],4*(width*y+40+x));
  data.fill(variant*55,0,40*4);
  const open=screen==='open',win=screen==='win';
  if(screen==='tray')for(let x=582;x<744;x++)for(let y=68;y<204;y++)pixel(x,y,[44,36,99]);
  if(win)for(let x=360;x<=520;x++)for(let y=400;y<=422;y++)pixel(x,y,[230,230,230]);
  const widgets=screen==='hack'?['cwHackZh','cwHackDetailZh','cwHackConfirmZh','cwDeploy']:
    screen==='duet'?['cwDuetTitle','cwDuetInstruction','cwDuetBonus','cwDeploy']:
    screen==='trail'?['cwTrailTitle','cwTrailToken','cwDeploy','cwQuoteZh']:
    screen==='market'?['cwMarketTitle','cwMarketRotate','cwMarketSpecial','cwDeploy']:
    win?['cwContinue','cwWin','cwCoins','cwStats','cwHealth']:
    open?['battle','cwStoreTitleEn','cwStoreHideEn','cwStoreRefreshEn']:
    ['battle','phase','bench','cwStoreClosedEn','cwExperienceEn','cwLevel3En'];
  for (const id of widgets) {
    const p=battleTemplates[id],values=Buffer.from(p.pixels,'base64');
    for(let i=0;i<values.length;i++){
      const v=values[i];
      for(let k=0;k<(win?p.step*p.step:1);k++)
        pixel(p.x+i%p.width*p.step+k%p.step,p.y+Math.floor(i/p.width)*p.step+Math.floor(k/p.step),[v,v,v]);
    }
  }
  if(win)return compressViewport({width,height,data},96);
  const slot=(x,y,occupied,bench)=>{
    for(let i=-16;i<=16;i++)for(let j=-16;j<=16;j++)pixel(Math.round(x)+i,y+j,
      occupied?i>0?[224,214,191]:[92,80,64]:bench?[29,29,38]:[41,32,95]);
  };
  for(let i=0;i<4;i++)slot(open?362.75+51.5*i:343+64.6*i,open?222:183,i<2);
  for(let i=0;i<6;i++)slot(open?311.25+51.5*i:278+64.6*i,open?318:300,deployed && i===0);
  for(let i=0;i<9;i++)slot(201+57.2*i,416,!deployed && i===0,true);
  return compressViewport({width,height,data},96);
}
const [a,b,c,d]=await Promise.all([image(false,0),image(false,1),image(true,2),image(true,3)]);
test('lazy equipment samples use the verified copy even after a decoder recycles its buffer',async()=>{
  const src=await decodeTrainingJpeg(a),channel={};
  const frame={width:1280,height:720,data:new Uint8Array(1280*720*4)};
  for(let y=0;y<720;y++)for(let x=0;x<1280;x++){
    const p=4*(40+Math.round(x*880/1280)+src.width*Math.round(y*495/720));
    frame.data.set(src.data.subarray(p,p+4),4*(x+1280*y));
  }
  for(let y=163;y<200;y++)for(let x=1212;x<1249;x++)
    frame.data.set(x<1230?[25,46,58,255]:[226,199,160,255],4*(x+1280*y));
  const input=structuredClone(frame);
  const v=inspectCurrencyReview(channel,input);
  assert.equal(v?.slots?.front[0],'+');
  input.data.fill(0);
  const reviewed=readCurrencyReview(channel,frame);
  assert.equal(reviewed,v);
  const gear=board=>readLooseGear(board.slots,2,'front',1);
  const expected=gear(inspectBattleFrame(frame));
  assert.ok(expected?.ordinary);
  assert.deepEqual(gear(reviewed),expected);
  assert.notEqual(readCurrencyReview(channel,frame),reviewed);
});
test('only the same unchanged pixels on the same channel can consume a reviewed board once',async()=>{
  const pixels=await decodeTrainingJpeg(a),second=await decodeTrainingJpeg(c),channel={};
  const view=inspectCurrencyReview(channel,pixels);
  assert.equal(view.kind,'preparation');
  assert.notEqual(readCurrencyReview({},pixels),view);
  assert.equal(readCurrencyReview(channel,structuredClone(pixels)),view);
  assert.notEqual(readCurrencyReview(channel,pixels),view);
  const old=inspectCurrencyReview(channel,pixels);
  old.slots.bench='.........';
  assert.deepEqual(readCurrencyReview(channel,pixels),inspectBattleFrame(pixels));
  inspectCurrencyReview(channel,pixels);
  assert.deepEqual(readCurrencyReview(channel,second),inspectBattleFrame(second));
  const resized={width:pixels.height,height:pixels.width,data:pixels.data};
  inspectCurrencyReview(channel,pixels);
  assert.deepEqual(readCurrencyReview(channel,resized),inspectBattleFrame(resized));
});
const read=async jpeg=>inspectBattleFrame(await decodeTrainingJpeg(jpeg));
const scope={sessionId:'cw',cycleId:'today',planId:'run4-1-3'};
const plan={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',
  pendingChoice:false,finalNode:false,reserve:0,before:await read(a),
  goal:{kind:'rank',runMode:'standard'},deploy:[{name:'真珠',from:1,row:'back',slot:1}]};
const launch={...plan,formationReady:true,goalConditionsMet:true,startBattle:true,
  review:{node:'ordinary',drops:'collected',boxes:'none',bench:'checked',equipment:'checked',
    shop:{readOnly:true,language:'en',coins:17,offers:[],soldOut:['s1','s2','s3','s4','s5'],unresolved:[]}}};
function fixture(images,tabExtras={},combined=false) {
  const events=[];
  let tick=0;
  const now=()=>tick;
  const tab={drag:(p,q)=>events.push(['drag',p,q]),click:(p,d)=>events.push(['click',p,d]),
    getAXState:()=>events.push(['check']),...tabExtras};
  const observe=async()=>{
      const frame=images.shift();
      if (!frame) return {observation:{auth:'expired'}};
      const capturedAt=tick+10;
      tick+=frame.latency??160;
      return {jpeg:frame.jpeg??frame,observation:{...scope,capturedAt,width:1920,height:990,
        auth:'ready',blocker:'none',coordinateSpace:'tab-click',screenVerified:true,...frame.o}};
    };
  if(combined)tab.observeCurrencyReceipt=observe;
  const run=(custom=plan,other={})=>runCurrencyPreparation(tab,{...scope,plan:custom,now,observe,...other});
  return {events,run};
}

test('a duet after a swap stops the batch and returns a decision, never a second gesture',async()=>{
  const f=fixture([a,b,{jpeg:await image(false,4,'duet'),o:{readOnly:true}}]);
  const r=await f.run();
  assert.equal(r.handoff.kind,'decision',r.reason);
  assert.equal(r.view.choiceKind,'duet');
  assert.match(r.reason,/梦境交织/);
  assert.equal(r.actions.length,1);
  assert.equal(r.stats.confirmed,0);
  assert.equal(f.events.some(([k])=>k==='click'),false);
});
test('an in-game hacker choice after a transfer goes to the agent without another gesture',async()=>{
  const f=fixture([a,b,{jpeg:await image(false,4,'hack'),o:{readOnly:true}}]);
  const r=await f.run();
  assert.equal(r.handoff.kind,'decision',r.reason);
  assert.equal(r.view.choiceKind,'hacker');
  assert.equal(r.actions.length,1);
  assert.equal(r.stats.confirmed,0);
  assert.equal(f.events.some(([k])=>k==='click'),false);
});
test('a Trailblazer shop over the board ends the plan without spending its currency',async()=>{
  const f=fixture([a,b,{jpeg:await image(false,4,'trail'),o:{readOnly:true}}]);
  const r=await f.run();
  assert.equal(r.handoff.kind,'decision',r.reason);
  assert.equal(r.view.choiceKind,'trailblazer-store');
  assert.equal(r.actions.length,1);
  assert.equal(r.stats.confirmed,0);
  assert.equal(f.events.some(([k])=>k==='click'),false);
});
test('a black market overlay yields a decision with no purchase or automatic reroll',async()=>{
  const f=fixture([a,b,{jpeg:await image(false,4,'market'),o:{readOnly:true}}]);
  const r=await f.run();
  assert.equal(r.handoff.kind,'decision',r.reason);
  assert.equal(r.view.choiceKind,'black-market');
  assert.equal(r.actions.length,1);
  assert.equal(r.stats.confirmed,0);
  assert.equal(f.events.some(([k])=>k==='click'),false);
});
test('a bound native receipt replaces one status request with the actual next verified capture',async()=>{
  const ordinary=fixture([a,b,c,d]);
  const together=fixture([a,b,c,d],{},true);
  const old=await ordinary.run(),fresh=await together.run();
  assert.equal(fresh.mode,'done',fresh.reason);
  assert.equal(fresh.stats.frames,old.stats.frames);
  assert.equal(fresh.stats.receiptReads,1);
  assert.deepEqual(together.events,ordinary.events.filter(e=>e[0]!=='check'));
  const other=fixture([a,b,c,d],{observeCurrencyReceipt:()=>{throw Error('wrong observer');}});
  assert.equal((await other.run()).mode,'done');
  assert.deepEqual(other.events,ordinary.events);
  for(const change of [{auth:'expired'},{blocker:'popup'},{sessionId:'other'},{screenVerified:false}]){
    const bad=fixture([a,b,{jpeg:c,o:change},d],{},true);
    const r=await bad.run();
    assert.equal(r.mode,change.auth?'stop':'agent');
    assert.equal(r.stats.confirmed,0);
    assert.equal(bad.events.length,1);
  }
});

test('one reviewed plan can field, battle, continue and uncover the next shop without a second trading decision',async()=>{
  const [win1,win2,tray1,tray2,shop1,shop2]=await Promise.all(['win','tray','open'].flatMap(
    s=>[image(true,1,s),image(true,2,s)]));
  const f=fixture([a,b,c,d,win1,win2,{jpeg:tray1,o:{readOnly:true}},tray1,tray2,shop1,shop2]);
  let transitions=0;
  const r=await f.run({...launch,afterBattle:'collect'},{beginGather:()=>{transitions++}});
  assert.equal(transitions,1,r.reason);
  assert.equal(r.mode,'agent');
  assert.equal(r.handoff.kind,'decision',r.reason);
  assert.equal(r.reason,'plan-turn');
  assert.equal(r.battleNext,'currency');
  assert.equal(r.view.shopOpen,true);
  assert.equal(r.preparation.stats.confirmed,1);
  assert.deepEqual(r.actions,[{action:'currency.continueNode'}]);
  assert.deepEqual(r.gather.actions.map(a=>a.kind),['show']);
  assert.equal(r.gather.stats.confirmed,1);
  assert.equal(r.gather.stats.spent,0);
  assert.equal(r.receipts.length,1);
  assert.equal(f.events.filter(e=>e[0]==='click').length,3);
});

test('auto-gather never runs after a final, a decision, a loss, no receipt or a different destination',async()=>{
  const result={mode:'done',next:'currency',view:plan.before,actions:[{action:'currency.continueNode'}],
    receipts:[{source:'battleResult',family:'currency'}]};
  const opts={...scope,plan:{...launch,afterBattle:'collect'},beginGather:assert.fail};
  for(const change of [{mode:'stop'},{mode:'agent'},{next:'review'},{actions:[]},{receipts:[]},
    {view:{...plan.before,pendingChoice:true}},{view:{kind:'currencyHub'}},{view:{kind:'choice'}},
    {view:{...plan.before,assist:true}},{actions:[{action:'currency.settleRun'}]}]){
    const r={...result,...change};
    assert.equal(await gatherAfterVictory({},opts,r),r);
  }
  for(const change of [{afterBattle:'anything'},{afterBattle:'collect',finalNode:true},
                       {afterBattle:'collect',startBattle:false}]) {
    const f=fixture([a,b,c,d]);
    assert.equal((await f.run({...launch,...change},{onReceipt:()=>{}})).mode,'agent');
    assert.deepEqual(f.events,[]);
  }
});

test('two fresh views bind a single gesture across a 2x viewport and its exact receipt',async()=>{
  assert.equal(plan.before.slots.deployed,2);
  const f=fixture([a,b,c,d]);
  const r=await f.run();
  assert.equal(r.mode,'done',r.reason);
  assert.equal(r.stats.confirmed,1);
  assert.deepEqual(f.events,[['drag',[486,830],[617,632]],['check']]);
  assert.equal((await f.run()).mode,'agent');
  assert.equal(f.events.length,2);
});

test('a slow opening read is discarded and can never form the first half of a gesture',async()=>{
  const stale={jpeg:c,latency:2180};
  const f=fixture([stale,a,b,c,d]);
  const r=await f.run();
  assert.equal(r.mode,'done',r.reason);
  assert.equal(r.stats.stale,1);
  assert.equal(r.stats.frames,5);
  assert.equal(f.events.filter(e=>e[0]==='drag').length,1);
  const incomplete=fixture([{...stale,jpeg:a},b]);
  assert.equal((await incomplete.run()).mode,'stop');
  assert.deepEqual(incomplete.events,[]);
  const lost=fixture([a,b,stale,c,d]);
  const result=await lost.run();
  assert.equal(result.mode,'agent');
  assert.match(result.reason,/延迟/);
  assert.equal(lost.events.filter(e=>e[0]==='drag').length,1);
});

test('the Windows observer can replace one late receipt, never a gesture or a blocked read',async()=>{
  const slow={jpeg:a,latency:1800};
  const f=fixture([a,b,slow,c,d],{},true);
  const r=await f.run();
  assert.equal(r.stats.lateReceipt,1);
  assert.equal(r.mode,'done',r.reason);
  assert.equal(f.events.filter(e=>e[0]==='drag').length,1);
  for(const unexpected of [{...slow,jpeg:c},{...slow,o:{auth:'expired'}},{...slow,o:{sessionId:'wrong'}}]){
    const g=fixture([a,b,slow,unexpected,c,d],{},true);
    const result=await g.run();
    assert.notEqual(result.mode,'done');
    assert.equal(g.events.filter(e=>e[0]==='drag').length,1);
  }
});

test('a positively unchanged portrait and empty slot permit just one alternative drag in the same call',async()=>{
  const f=fixture([a,b,a,b,a,b,a,b,a,b,a,b,a,b,a,b,a,b,a,b,c,d]);
  const result=await f.run();
  assert.equal(result.mode,'done',result.reason);
  assert.equal(result.stats.retries,1);
  assert.equal(result.stats.confirmed,1);
  assert.deepEqual(f.events.filter(e=>e[0]==='drag'),[
    ['drag',[486,830],[617,632]],['drag',[482,832],[637,600]]]);
});

test('one operation can deploy, start and stop for an expired login in battle',async()=>{
  const f=fixture([a,b,c,d]);
  const result=await f.run(launch);
  assert.equal(result.mode,'stop',result.reason);
  assert.equal(result.preparation.stats.confirmed,1);
  assert.deepEqual(f.events.slice(2),[['click',[1738,688],{durationMs:210}],['check']]);
  assert.equal((await f.run(launch)).mode,'agent');
  assert.equal(f.events.length,4);
});

test('run context stays scoped, is read once and never grants extra actions or appears after an auth stop',async()=>{
  let reads=0;
  const readRun=async q=>{
    assert.deepEqual(q,{sessionId:scope.sessionId,version:plan.version,season:plan.season,runMode:plan.runMode,runId:'run4'});
    reads++;
    return {status:'known',readOnly:true,tradeStrategy:'加强刷新',effects:['首刷免费'],
      privateData:'omit',interest:{maxInterest:5,coinsPerInterest:10}};
  };
  const tracked={...plan,runId:'run4'};
  const disabled=fixture([a,b]);
  assert.equal((await disabled.run(tracked)).handoff.kind,'review');
  const conflict=await disabled.run({...tracked,review:{terms:{maxInterest:10,coinsPerInterest:10}}},{readRun});
  assert.match(conflict.reason,/利息/);
  assert.equal(conflict.context.tradeStrategy,'加强刷新');
  assert.equal('privateData' in conflict.context,false);
  assert.deepEqual(disabled.events,[]);
  const f=fixture([a,b,c,d]);
  const stop=await f.run({...launch,runId:'run4'},{readRun});
  assert.equal(stop.mode,'stop');
  assert.equal(stop.context,undefined);
  assert.equal(reads,2);
  const err=fixture([a,b],{getAXState(){throw Error('new-shop')}});
  const out=await err.run(tracked,{readRun});
  assert.equal(out.handoff.kind,'review');
  assert.deepEqual(out.context.effects,['首刷免费']);
  assert.equal(reads,3);
});

test('a changed viewport, read-only session, wrong goal, missing drag and blocked screen send no gesture',async()=>{
  for(const o of [{width:960,height:495},{readOnly:true},{sessionId:'other'},{cycleId:'other'},
    {screenVerified:false},{blocker:'dialog'},{auth:'remoteLogin'},{capturedAt:10}]) {
    const f=fixture([a,{jpeg:b,o}]);
    const result=await f.run();
    assert.equal(result.mode,o.auth?'stop':'agent');
    assert.equal(f.events.length,0);
  }
  for (const change of [{goal:{kind:'rank',runMode:'overclock'}},{resumeAt:'team'},
      {startBattle:true,formationReady:true,goalConditionsMet:true,finalNode:true},{pendingChoice:true}]){
    const f=fixture([a,b]);
    assert.equal((await f.run({...plan,...change})).mode,'agent');
    assert.equal(f.events.length,0);
  }
  assert.equal((await fixture([a,b],{drag:undefined}).run()).mode,'agent');
});

test('repeated frames, a lost reply and cancellation cannot duplicate an input',async()=>{
  const f=fixture([a,a,b,c,d],{getAXState(){throw Error('no response')}});
  const result=await f.run();
  assert.equal(result.mode,'agent');
  assert.equal(result.stats.repeats,1);
  assert.equal(result.actions.length,1);
  assert.equal(result.stats.confirmed,0);
  assert.equal((await f.run()).mode,'agent');
  assert.equal(f.events.length,1);
  const g=fixture([a,b]);
  assert.equal((await g.run(plan,{signal:AbortSignal.abort()})).mode,'agent');
  assert.equal(g.events.length,0);
});
