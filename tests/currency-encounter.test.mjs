import test from 'node:test';
import assert from 'node:assert/strict';
import { battleTemplates } from '../automation/battle-templates.mjs';
import { readEncounterRoutes, sameEncounterRoutes } from '../native/currency-encounter.mjs';
import { createNativePreparation } from '../native/currency-prep.mjs';
import { matchesPreview } from '../native/review.mjs';
import { compressViewport } from '../automation/tab-observer.mjs';

function routes({tiers=[2,3],selected=-1,changed,skip}={}){
  const data=new Uint8Array(1280*720*4),img={width:1280,height:720,data};
  const rect=(x,y,w,h,c=[238,238,238])=>{
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)data.set(c,4*(1280*j+i));
  };
  for(const key of ['cwEncounter','cwReturnPrep','cwEncounterWarning']){
    if(skip===key)continue;
    const {x,y,width,height,pixels}=battleTemplates[key],p=Buffer.from(pixels,'base64');
    for(let j=0;j<height;j++)for(let i=0;i<width;i++){
      const u=p[j*width+i];
      rect(Math.floor((x+i+.5)*1280/880),Math.floor((y+j+.5)*1280/880),2,2,[u,u,u]);
    }
  }
  for(const [side,c] of [444,835].entries()){
    const n=tiers[side];
    rect(c-22,251,44,9);
    for(let i=0;i<n;i++)rect(c+Math.round((i-(n-1)/2)*41.5)-15,311,30,13,[64,111,240]);
    rect(c-83,412,42,25,[214,167,58]);
    rect(c-26,422,46,14);
    rect(c-(side===changed?43:47),441,3,12);
    if(selected===side || selected===2){
      rect(c-130,248,5,201);
      if(skip!=='rim')rect(c+125,248,5,201);
    }
  }
  if(selected>=0 && skip!=='confirm'){
    rect(616,591,204,18);
    rect(710,594,21,12,[12,12,12]);
  }
  return img;
}

test('encounters bind both difficulty marks, reward quantities, the selected side and button',()=>{
  for(const tiers of [[1,4],[2,3],[1,2]]){
    const ref=readEncounterRoutes(routes({tiers}));
    assert.deepEqual(ref?.tiers,tiers);
    assert.equal(ref.selected,-1);
    for(const selected of [0,1]){
      const v=readEncounterRoutes(routes({tiers,selected}));
      assert.equal(v?.selected,selected);
      assert.equal(sameEncounterRoutes(ref,v),true);
      for(const changed of [0,1])
        assert.equal(sameEncounterRoutes(ref,readEncounterRoutes(routes({tiers,selected,changed}))),false);
    }
  }
  for(const skip of ['cwEncounter','cwReturnPrep','cwEncounterWarning','rim','confirm'])
    assert.equal(readEncounterRoutes(routes({selected:1,skip})),undefined);
  assert.equal(readEncounterRoutes(routes({selected:2})),undefined);
  assert.equal(readEncounterRoutes(routes({tiers:[0,2]})),undefined);
});

test('both encounter quantities must agree at the same vertical offset',()=>{
  const ref=readEncounterRoutes(routes());
  const shifted=(i,j)=>{
    const other=readEncounterRoutes(routes({selected:1}));
    for(const [k,alignment] of [i,j].entries()){
      const q=other.rewards[k].amount;
      other.rewards[k].amount=q.map((_,offset)=>offset===alignment ? q[1] : Array(84).fill(0));
    }
    return sameEncounterRoutes(ref,other);
  };
  for(const i of [0,1,2])for(const j of [0,1,2])assert.equal(shifted(i,j),i===j);
});

test('a reviewed encounter cannot refresh or confirm a switch of side, reward or difficulty',async()=>{
  const meta={parent:1,session:3,pid:27,epoch:'134123456789012345',replay:false,
    capturedAt:100,width:1920,height:1080,jpegWidth:1280,jpegHeight:720};
  const pick={side:'left',tier:2,verified:true};
  const req={sessionId:'s',cycleId:'c',currency:{goal:{kind:'rank',runMode:'standard'},version:'4.8',
    season:'Voyage Into the Canvas',runMode:'standard',finalNode:false,pendingChoice:false,encounterPick:pick}};
  const reference=routes();
  const compile=(patch={},clock)=>createNativePreparation(meta,reference,
    {...req,currency:{...req.currency,...patch}},matchesPreview,clock);
  for(const bad of [{startBattle:true},{refresh:true},{investmentPick:{}},{reserve:1},{finalNode:true},
    ...[{tier:1},{side:'middle'},{verified:false},{point:[200,345]}].map(p=>({encounterPick:{...pick,...p}}))])
    assert.throws(()=>compile(bad),/invalid-(encounter|investment)/);
  const encode=patch=>compressViewport(routes(patch));
  const [a,b,c,d,e]=await Promise.all([{}, {selected:0}, {selected:1}, {selected:0,changed:1},
    {selected:0,tiers:[1,3]}].map(encode));
  async function send(seq){
    const clicks=[];
    let t=110;
    const f=compile({},()=>t);
    const tab={getAXState:async()=>({status:'active'}),async getAXStateAndScreenshot({captureOnly}){
      const evidence=await f({...meta,capturedAt:t+=169},seq.shift());
      assert.equal(Boolean(evidence.readOnly),captureOnly);
      return {state:{evidence}};
    },async click(point){clicks.push(point);t+=104}};
    const result=await f.run({tab});
    assert.equal(result.handoff.kind,'review');
    await assert.rejects(f.run({tab}),/currency-review-used/);
    return clicks;
  }
  assert.deepEqual(await send([a,a,a,b,b,...Array(7).fill(b)]),[[666,489],[1082,905]]);
  const flash=await encode({selected:0,skip:'rim'});
  const obscured=await compressViewport({width:1280,height:720,data:new Uint8Array(1280*720*4)});
  assert.deepEqual(await send([a,a,obscured,b,b,...Array(7).fill(b)]),[[666,489],[1082,905]]);
  assert.deepEqual(await send([a,a,...Array(6).fill(obscured)]),[[666,489]]);
  assert.deepEqual(await send([a,a,b,obscured]),[[666,489]]);
  assert.deepEqual(await send([a,a,obscured,c]),[[666,489]]);
  assert.deepEqual(await send([obscured]),[]);
  assert.deepEqual(await send([a,a,a,flash,b,b,...Array(7).fill(b)]),[[666,489],[1082,905]]);
  assert.deepEqual(await send([a,a,...Array(6).fill(flash)]),[[666,489]]);
  for(const changed of [c,d,e])assert.deepEqual(await send([a,a,b,changed]),[[666,489]]);
  assert.deepEqual(await send([a,b]),[]);
});
