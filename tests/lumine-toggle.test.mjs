import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readNativeFeatures, setLumineTakeover, liveNavigation } from '../native/lumine-toggle.mjs';
import { validSegment } from '../native/lumine/segment.mjs';
import { makeRouteRunner } from '../native/route-view.mjs';

async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'rail-toggle-'));
  const file=join(dir,'features.json');
  t.after(async()=>{
    await unlink(file).catch(e=>{if(e.code!=='ENOENT') throw e;});
    await rmdir(dir);
  });
  return {dir,file};
}

test('only explicit on or off migrates old modes and keeps unrelated user preferences',async t=>{
  const {dir,file}=await fixture(t);
  const rest={pauseSteamStartup:true,uiObjectAssist:false};
  const original='\uFEFF'+JSON.stringify({...rest,lumineMode:'assist',travelLumineMode:'segment'});
  await writeFile(file,original);
  await assert.rejects(readNativeFeatures(file),/lumine-toggle/);
  assert.equal(await readFile(file,'utf8'),original);
  for(const on of [false,true,true,false]){
    await setLumineTakeover(on,file);
    assert.deepEqual(await readNativeFeatures(file),{...rest,lumineTakeover:on});
    assert.deepEqual(await readdir(dir),['features.json']);
  }
});

test('a new configuration starts with a single user choice and invalid settings remain untouched',async t=>{
  const {file}=await fixture(t);
  await setLumineTakeover(false,file);
  assert.deepEqual(await readNativeFeatures(file),{lumineTakeover:false});
  await assert.rejects(setLumineTakeover('on',file),/boolean/);
  for (const raw of ['null','[true]','{"lumineTakeover":"off"}','{"foo":true}','{']){
    await writeFile(file,raw);
    await assert.rejects(setLumineTakeover(true,file));
    assert.equal(await readFile(file,'utf8'),raw);
  }
});

test('a movement request cannot switch takeover, inject an adviser or replace missing clearance',async()=>{
  const q={sceneId:'one',kind:'adventure',tone:'blue',sessionId:'local',cycleId:'cycle'};
  assert.deepEqual(liveNavigation(q,false),q);
  assert.equal(validSegment(liveNavigation(q,true)),false);
  for (const k of ['controller','inputMode','assist','advise','shadow','travelLumineMode','lumineMode',
    'policy','journey','openJourney','instant']) {
    for (const on of [true,false]) assert.throws(()=>liveNavigation({...q,[k]:true},on),/toggle/);
  }
  assert.throws(()=>liveNavigation({...q,clearance:{assist:true}},false),/retired/);
  const enabled=liveNavigation({...q,allowMovement:true,costFree:true,reversible:true,freeRoam:true,turnVerified:true},true);
  assert.equal(enabled.controller,'lumine');
  assert.equal(enabled.inputMode,'continuous');
  assert.equal(validSegment(enabled),true);
  const off=makeRouteRunner({});
  const on=makeRouteRunner({segment:{prepare:()=>assert.fail('unexpected dispatch')}});
  assert.equal((await off({intent:enabled})).reason,'segment-disabled');
  assert.equal((await on({intent:q})).reason,'takeover-required');
  assert.equal((await on({intent:{...enabled,inputMode:'native'}})).reason,'continuous-takeover-only');
  assert.equal((await on({intent:enabled,advise:()=>{}})).reason,'adviser-disabled');
  for (const segment of [
    {prepare:()=>({status:'ready',policy:'instant'}),decide:()=>assert.fail('wrong policy')},
    {prepare:()=>({status:'ready',policy:'structured'}),openJourney:()=>assert.fail('live Instant')},
  ]) {
    assert.equal((await makeRouteRunner({segment})({intent:enabled})).reason,'model-unavailable');
  }
});
