import assert from 'node:assert/strict';
import { test } from 'node:test';
import { movement, targetHint } from '../native/lumine/client.mjs';
import { latencyBudget } from '../native/recovery.mjs';
import { openGameSession, runSessionExtension } from '../session.mjs';

const forward = {kind:'walk',key:'W',ms:132};
const base = new URL('../config/profile.example.json',import.meta.url);

test('cloud sessions never accept a Lumine worker or create a navigation API',async()=>{
  const game=await openGameSession({}, {lumineTakeover:true,profileFile:base});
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

test('crop hints respect padding on both axes and reject clipped targets',()=>{
  assert.deepEqual(targetHint({x:.5,y:.5},1600,900),[50,50]);
  assert.deepEqual(targetHint({x:.25,y:.25},1600,1200),[25,17]);
  assert.deepEqual(targetHint({x:.25,y:.25},2000,900),[19,25]);
  assert.equal(targetHint({x:.05,y:.5},2000,900),undefined);
  assert.equal(targetHint({x:.5,y:.98},1600,1200),undefined);
  assert.equal(targetHint({x:NaN,y:.5},1200,600),undefined);
});
