import assert from 'node:assert/strict';
import { test } from 'node:test';
import { movement, targetHint } from '../native/lumine/client.mjs';
import { latencyBudget, recoveryBudget } from '../native/recovery.mjs';
import { agrees, createNativeNavigator, readLandmark, recoveryStep } from '../native/navigator.mjs';
import { openGameSession, runSessionExtension } from '../session.mjs';

const forward = {kind:'walk',key:'W',ms:132};
const intent = {sessionId:'test',cycleId:'cycle',sceneId:'street',kind:'adventure',goal:'approach',allowMovement:true};
const frame = {width:1280,height:720,id:intent.sceneId,kind:intent.kind,prompt:false,target:{x:.5,y:.55},distance:5};
const base = new URL('../config/profile.example.json',import.meta.url);

function fixture(changes={}) {
  const log=[];
  let time=100;
  const ledger=changes.ledger ?? recoveryBudget();
  const state={
    now:()=>time, active:()=>true, mode:'assist', intent, ledger,
    async read(phase) {
      time+=50;
      log.push(phase);
      const props=changes[phase] ?? {};
      return {...frame, distance:phase==='feedback' ? 4 : 5,capturedAt:time,observation:{phase},...props};
    },
    async ask() {log.push('ask');time+=changes.lag ?? 140;return {proposal:changes.action ?? forward,totalMs:150};},
    async move(action, observation) {
      log.push('move');
      assert.deepEqual(action,forward);
      assert.equal(observation.phase,'confirm');
      time+=action.ms;
    },
  };
  return { state, log, increment:n=>{time+=n;}, run:opts=>recoveryStep({...state,...opts}) };
}

test('cloud sessions never accept a Lumine worker or create a navigation API',async()=>{
  const game=await openGameSession({}, {lumineMode:'assist',profileFile:base});
  assert.equal(game.navigation,undefined);
  assert.equal(game.prepareLumine,undefined);
  const blocked = runSessionExtension(game, async () => {
    await assert.rejects(game.scan({}), /同一会话/);
    return {mode:'agent'};
  });
  await blocked;
  assert.throws(()=>runSessionExtension({},()=>{}), /invalid-session/);
});

test('movement is a strict, bounded primitive with no clicks, confirmation or mixed payloads',()=>{
  for(const value of [null,{},[],{...forward,ms:199},{...forward,ms:0},{...forward,key:'F'},
    {...forward,click:[2,2]}, {...forward,ms:33.5}, {kind:'buy'}, {kind:'look',dx:NaN},
    {kind:'look',dx:121},{kind:'look',dx:0},{kind:'wait',keys:[]},{kind:'look',dx:1,dy:0}]) {
    assert.equal(movement(value),undefined);
  }
  for(const value of [forward, {kind:'walk',key:'S',ms:198}, {kind:'wait'}, {kind:'look',dx:-120}]) {
    assert.deepEqual(movement(value),value);
  }
  assert.equal(agrees('approach',{...forward,key:'S'},frame,true),false);
  const left={...frame,target:{x:.1}};
  assert.equal(agrees('align',{kind:'look',dx:-20},left,true),true);
  assert.equal(agrees('align',{kind:'look',dx:-20},left),false);
  assert.equal(agrees('align',{kind:'look',dx:20},left,true),false);
});

test('P95 includes sampling slack once and rejects short, uncertain, or unstable windows',()=>{
  assert.deepEqual(latencyBudget(),{ok:true,timed:false});
  const enough={windowMs:900,feedbackMs:[...Array(18).fill(300),400,900]};
  assert.equal(latencyBudget(enough).p95,400);
  assert.equal(latencyBudget({...enough,windowMs:500}).ok,false);
  assert.equal(latencyBudget({...enough,ageMs:802}).ok,false);
  assert.equal(latencyBudget({...enough,remainingMs:410,ageMs:110}).ok,true);
  assert.equal(latencyBudget({...enough,remainingMs:890,steps:2,ageMs:110}).ok,false);
  assert.equal(latencyBudget({...enough,continuous:true,periodMs:950,frameGapsMs:[...Array(19).fill(20),860]}).reason,'cadence');
  for(const params of [{windowMs:350},{remainingMs:12},{...enough,marginMs:-10},
    {windowMs:800,feedbackMs:[1,NaN]}, {...enough,feedbackMs:Array(20)}]) assert.equal(latencyBudget(params).ok,false);
});

test('shadow takes a confirmation without moving and assist executes once before measuring progress',async()=>{
  const a=fixture();
  const result=await a.run({mode:'shadow'});
  assert.deepEqual(a.log,['before','ask','confirm']);
  assert.equal(result.reason,'shadow');
  assert.equal(result.stats.inputs,0);
  assert.equal(result.readOnly,true);
  const b=fixture();
  const actual=await b.run();
  assert.deepEqual(b.log,['before','ask','confirm','move','feedback']);
  assert.equal(actual.progress,true);
  assert.equal(actual.stats.inputs,1);
  assert.equal(actual.stats.feedbackMs,422);
});

test('stale feedback cannot count as an interaction, including on a new viewport',async()=>{
  for(const changes of [{capturedAt:200,prompt:true},{width:1120,prompt:true},{id:'other',prompt:true}]){
    const r=await fixture({feedback:changes}).run();
    assert.equal(r.mode,'user');
    assert.equal(r.stats.inputs,1);
  }
  assert.equal((await fixture({feedback:{prompt:true}}).run()).mode,'done');
  assert.equal((await fixture({feedback:{mode:'stop',reason:'captcha'}}).run()).mode,'stop');
});

test('no motion after timing loss, opt-out, a modal, repeated pixels, changing objective or user takeover',async()=>{
  for(const [changes,overrides] of [[{lag:1260},{}],[{action:{...forward,key:'F'}},{}],
    [{confirm:{mode:'stop',reason:'expired'}},{}],[{confirm:{mode:'repeat'}},{}],
    [{confirm:{mode:'agent',reason:'covered'}},{}],[{confirm:{target:{x:.54,y:.55}}},{}],
    [{confirm:{width:1024}},{}],[{before:{id:'another'}},{}],[{before:{prompt:true}},{}],
    [{},{intent:{...intent,kind:'main'}}],[{},{intent:{...intent,allowMovement:false}}],
    [{},{intent:{...intent,timing:{windowMs:200}}}],[{},{active:()=>false}],
    [{},{intent:{...intent,timing:{windowMs:425,feedbackMs:Array(20).fill(300)}}}]]){
    const f=fixture(changes);
    await f.run(overrides);
    assert.ok(!f.log.includes('move'));
  }
  const f=fixture();
  const r=await f.run({ask:async()=>{f.state.ledger.pause();return {proposal:forward};}});
  assert.equal(r.mode,'user');
  assert.ok(!f.log.includes('move'));
});

test('two unchanged moves and three improvements exhaust the same scene across handoffs',async()=>{
  for(const progress of [false,true]) {
    const ledger=recoveryBudget();
    for(let i=1;i<=(progress?3:2);i++) {
      const r=await fixture({ledger,feedback:{distance:progress?4:5}}).run();
      assert.equal(r.stats.budget.attempts,i);
      assert.equal(r.stats.budget.exhausted,i===(progress?3:2));
    }
    ledger.resume();
    const f=fixture({ledger});
    assert.equal((await f.run()).mode,'user');
    assert.equal(f.log.length,0);
  }
});

test('invalid or waiting advice is bounded across retries without inventing an input',async()=>{
  const ledger=recoveryBudget();
  const a=await fixture({ledger,action:{kind:'wait'}}).run();
  assert.equal(a.reason,'wait-and-reobserve');
  assert.equal(a.mode,'agent');
  assert.equal(a.stats.budget.attempts,0);
  assert.equal(a.stats.budget.declined,1);
  const b=await fixture({ledger,action:{...forward,key:'D'}}).run();
  assert.equal(b.mode,'user');
  assert.equal(b.stats.inputs,0);
  assert.equal(b.stats.budget.declined,2);
  const again=fixture({ledger});
  assert.equal((await again.run()).mode,'user');
  assert.deepEqual(again.log,[]);
  const shadow=fixture({action:{kind:'wait'}});
  for(let i=0;i<3;i++) assert.equal((await shadow.run({mode:'shadow'})).stats.budget.declined,0);
});

test('confirmation spends the original proposal lifetime even during read-only evaluation',async()=>{
  for (const mode of ['assist','shadow']) {
    const f=fixture({lag:1230});
    const result=await f.run({mode});
    assert.equal(result.reason,'stale-confirmation');
    assert.equal(result.stats.inputs,0);
  }
});

test('crop hints respect padding on both axes and reject clipped targets',()=>{
  assert.deepEqual(targetHint({x:.5,y:.5},1600,900),[50,50]);
  assert.deepEqual(targetHint({x:.25,y:.25},1600,1200),[25,17]);
  assert.deepEqual(targetHint({x:.25,y:.25},2000,900),[19,25]);
  assert.equal(targetHint({x:.05,y:.5},2000,900),undefined);
  assert.equal(targetHint({x:.5,y:.98},1600,1200),undefined);
  assert.equal(targetHint({x:NaN,y:.5},1200,600),undefined);
});

test('live scene verifier cannot be replaced by a visual suggestion and never opens a main mission',()=>{
  const navigation={kind:'adventure',sceneId:'street',costFree:true,freeRoam:true,reversible:true};
  for(const patch of [{kind:'main'},{sceneId:'elsewhere'},{costFree:undefined},{reversible:false},{freeRoam:0}]){
    const f={observation:{screenVerified:true,navigation:{...navigation,...patch}}};
    assert.equal(readLandmark(f,{},intent).reason,'unverified-scene');
  }
  const f={observation:{screenVerified:true,navigation}};
  for(const ui of [{status:'off'},{status:'ready',readOnly:true,covered:true},
    {status:'ready',readOnly:true,covered:false,objects:[{kind:'power_quote'}]}]) {
    assert.equal(readLandmark(f,ui,intent).reason,'unverified-or-covered');
  }
});

test('native fallback never starts the model for unapproved or timed requests, missing UI stays local',async()=>{
  const freeze=[];
  let starts=0;
  const game=await openGameSession({}, {profileFile:base});
  const nav=createNativeNavigator({game,mode:'assist',startWorker:()=>{starts++;},freeze:x=>freeze.push(x)});
  assert.equal((await nav.run({...intent,kind:'main'})).mode,'agent');
  assert.equal((await nav.run(intent)).reason,'ui-required');
  assert.equal((await nav.run({...intent,timing:{windowMs:200}})).mode,'user');
  assert.throws(()=>nav.resume({}),/explicit-resume/);
  nav.resume({userContinued:true});
  assert.deepEqual(freeze,[true,false]);
  await nav.close();
  assert.equal(starts,0);
});
