import test from 'node:test';
import assert from 'node:assert/strict';
import { strategyTemplates } from '../automation/strategy-templates.mjs';
import { investmentHighlight, unchangedInvestments, createInvestmentPick } from '../native/currency-investment.mjs';
import { compressViewport } from '../automation/tab-observer.mjs';
import { matchesPreview } from '../native/review.mjs';
import { createNativePreparation } from '../native/currency-prep.mjs';

function page(selected=-1) {
  const data=new Uint8Array(1280*720*4),img={width:1280,height:720,data};
  const paint=(x,y,w,h,c=242)=>{
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)data.set([c,c,c,255],4*(j*1280+i));
  };
  paint(0,0,1280,720,23);
  for(const key of ['investmentZh','guideZh']){
    const {box:[x,y,w,h],grid:[cols,rows],pixels}=strategyTemplates[key];
    const values=Buffer.from(pixels,'base64'),scale=1280/880;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const p=values[Math.floor((j+.5)*rows/h)*cols+Math.floor((i+.5)*cols/w)];
      paint(Math.floor(scale*(x+i+.5)),Math.floor(scale*(y+j+.5)),2,2,p);
    }
  }
  for(const [i,x] of [307,640,972].entries()){
    paint(x-20,223,35,30);
    paint(x-30,318,60,13);
    paint(x-96,364,140,10);
    if(selected!==i)continue;
    paint(x-100,126,200,6);
    paint(x-141,147,6,345);
    paint(x+135,147,6,345);
    paint(x-108,541,216,8);
    paint(521,641,230,27);
    paint(608,646,19,17,10);
    paint(638,646,28,14,10);
  }
  return img;
}

test('only the chosen investment with complete frame, intact text and active confirmation can continue',()=>{
  const ref=page();
  assert.equal(investmentHighlight(ref),-1);
  for(let i=0;i<3;i++){
    const chosen=page(i);
    assert.equal(investmentHighlight(chosen),i);
    assert.equal(unchangedInvestments(ref,chosen),true);
    chosen.data.fill(0,4*(1280*642),4*(1280*666));
    assert.equal(investmentHighlight(chosen),undefined);
  }
  for(const y of [207,314,356]){
    const chosen=page(1);
    chosen.data.fill(0,4*1280*y,4*1280*(y+39));
    assert.equal(unchangedInvestments(ref,chosen),false);
  }
  assert.equal(investmentHighlight({...ref,width:1040}),undefined);
  ref.data.fill(0,0,4*1280*105);
  assert.equal(investmentHighlight(ref),undefined);
});

test('a verified two-step investment never clicks an unreviewed, already selected or changed option',async()=>{
  const meta={parent:1,session:3,pid:27,epoch:'134123456789012345',replay:false,
    capturedAt:100,width:1920,height:1080,jpegWidth:1280,jpegHeight:720};
  const pick={side:'right',name:'右侧卡',verified:true};
  const req={sessionId:'s',cycleId:'c',currency:{goal:{kind:'rank',runMode:'standard'},version:'4.8',
    season:'Voyage Into the Canvas',runMode:'standard',finalNode:false,pendingChoice:false,investmentPick:pick}};
  const reference=page();
  const newPick=(props={},ref=reference,metadata=meta)=>createInvestmentPick(metadata,ref,
    {...req,currency:{...req.currency,...props}},matchesPreview);
  for(const bad of [{finalNode:true},{startBattle:true},{reserve:1},{collect:true},
    {investmentPick:{...pick,verified:false}},{investmentPick:{...pick,side:'s1'}},
    {investmentPick:{...pick,point:[123,456]}}])assert.throws(()=>newPick(bad),/invalid-investment/);
  assert.throws(()=>newPick({},page(2)),/invalid-investment/);
  assert.throws(()=>createNativePreparation(meta,page(2),req,matchesPreview),
    e=>e.code==='currency-plan-rejected' && /投资环境/.test(e.message));
  assert.throws(()=>newPick({},reference,{...meta,replay:true}),/invalid-investment/);
  const a=await compressViewport(reference),b=await compressViewport(page(2)),c=await compressViewport(page(0));
  const run=async(seq,overrides={},check=()=>{})=>{
    let time=300;
    const clicks=[];
    const f=createInvestmentPick(meta,reference,req,matchesPreview,()=>time);
    const tab={
      getAXState:async()=>({status:'active'}),
      async getAXStateAndScreenshot({captureOnly}){
        const evidence=await f({...meta,capturedAt:time+=185,
          ...(typeof overrides==='function'?overrides(clicks.length):overrides)},seq.shift());
        assert.equal(!!evidence.readOnly,captureOnly);
        return {state:{evidence}};
      },
      async click(point){clicks.push(point);time+=101}
    };
    const result=await f.run({tab});
    check(result);
    if(clicks.length===2)await assert.rejects(f({...meta,capturedAt:time+=185},b),/stale-investment/);
    await assert.rejects(f.run({tab}),/currency-review-used/);
    return clicks;
  };
  const next=page();
  next.data.fill(245,4*(1280*365+204),4*(1280*370+204));
  const d=await compressViewport(next);
  const both=[[1458,486],[960,981]];
  const lit=page(2);
  for(let j=192;j<290;j++)lit.data.fill(249,4*(1280*j+914),4*(1280*j+1025));
  const glow=await compressViewport(lit);
  assert.deepEqual(await run([a,a,b,b,glow,d],{},r=>{
    assert.equal(r.stats.nextPage,'investment');
    assert.equal(r.stats.postReads,2);
  }),both);
  assert.deepEqual(await run([a,a,glow]),[[1458,486]]);
  assert.deepEqual(await run([a,a,a,b,b,b,d],{},r=>{
    assert.equal(r.handoff.kind,'decision');
    assert.equal(r.stats.nextPage,'investment');
    assert.equal(r.stats.confirmed,2);
    assert.equal(r.stats.postReads,2);
  }),both);
  for(const remaining of [[a],[c],Array(7).fill(b)])
    assert.deepEqual(await run([a,a,b,b,...remaining],{},r=>{
      assert.equal(r.handoff.kind,'review');
      assert.equal(r.stats.confirmed,1);
      assert.equal(r.stats.postReads,remaining.length);
    }),both);
  await assert.rejects(run([a,a,b,b,d],n=>n===2?{session:4}:{}),/stale-investment/);
  assert.deepEqual(await run([a,b]),[]);
  assert.deepEqual(await run([a,a,c]),[[1458,486]]);
  assert.deepEqual(await run([a,a,b,c]),[[1458,486]]);
  await assert.rejects(run([a],{session:4}),/stale-investment/);
});
