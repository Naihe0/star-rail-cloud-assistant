import test from 'node:test';
import assert from 'node:assert/strict';
import { battleTemplates } from '../automation/battle-templates.mjs';
import { compressViewport } from '../automation/tab-observer.mjs';
import { matchesPreview } from '../native/review.mjs';
import { createNativePreparation } from '../native/currency-prep.mjs';
import { arrivingSupplyChoices, readSupplyChoice, sameSupplyChoices } from '../native/currency-supply.mjs';

function supply(selected=-1,{flash=false,missing,changed,duplicate=false}={}){
  const data=new Uint8Array(1280*720*4);
  const rect=(x,y,w,h,c=232)=>{
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)data.set([c,c,c,255],4*(j*1280+i));
  };
  for(const key of ['cwSupply','cwSupplyBack','cwDetail','cwChoiceCount']){
    if(missing===key)continue;
    const {x,y,width,height,pixels}=battleTemplates[key],p=Buffer.from(pixels,'base64');
    for(let j=0;j<height;j++)for(let i=0;i<width;i++)
      rect(Math.floor((x+i+.5)*1280/880),Math.floor((y+j+.5)*1280/880),2,2,p[j*width+i]);
  }
  for(const [i,x]of [167,404,640,876,1112].entries()){
    rect(x-60,224,75,30);
    rect(x-75,367,47,17);
    rect(x-(i===changed?71:90),445,21,37);
    if(i!==selected && !(duplicate && i===0))continue;
    rect(x-111,246,4,244);
    rect(x+108,246,4,244);
    rect(x-67,192,134,3);
    rect(x-10,511,20,18);
    if(flash)rect(x-83,401,167,93);
  }
  if(missing!=='counter'){
    rect(1136,611,24,12,26);
    rect(1139,612,selected<0?4:2,selected<0?9:7);
    rect(1156,612,selected<0?2:1,10);
    rect(1154,612,2,2);
  }
  if(selected>=0 && missing!=='button'){
    rect(1017,646,210,18);
    rect(1101,646,29,18,16);
  }
  return {width:1280,height:720,data};
}

test('a supply page needs all four anchors, one bundle, the right counter and button',()=>{
  const a=supply();
  assert.equal(readSupplyChoice(a)?.selected,-1);
  for(let i=0;i<5;i++){
    assert.deepEqual(readSupplyChoice(supply(i)),{selected:i,flash:false});
    assert.equal(readSupplyChoice(supply(i,{flash:true})).flash,true);
    assert.equal(sameSupplyChoices(a,supply(i),i),true);
    for(let changed=0;changed<5;changed++)
      assert.equal(sameSupplyChoices(a,supply(i,{changed}),i),false);
  }
  for(const missing of ['cwSupply','cwSupplyBack','cwDetail','cwChoiceCount','button','counter'])
    assert.equal(readSupplyChoice(supply(3,{missing})),undefined);
  assert.equal(readSupplyChoice(supply(3,{duplicate:true})),undefined);
});

test('a whole shelf can settle together, and a local tint cannot mask a different item',()=>{
  const base=supply(),early=supply(),lit=supply(4);
  for(let y=189;y<=493;y++)early.data.copyWithin(y*5120,(y+2)*5120,(y+3)*5120);
  assert.equal(arrivingSupplyChoices(early,base),true);
  assert.equal(arrivingSupplyChoices(early,supply(-1,{changed:1})),false);
  assert.equal(sameSupplyChoices(early,base,-1),false);
  const tint=frame=>{
    for(let j=440;j<490;j++)for(let i=1016;i<1072;i++){
      const p=4*(1280*j+i);
      for(let k=0;k<3;k++)frame.data[p+k]=Math.min(255,frame.data[p+k]+39);
    }
    return frame;
  };
  assert.equal(sameSupplyChoices(base,tint(lit),4),true);
  assert.equal(sameSupplyChoices(base,lit,-1),false);
  assert.equal(sameSupplyChoices(base,tint(supply(4,{changed:4})),4),false);
});

test('a supply item can sparkle while the selected bundle lights up',()=>{
  const before=supply(),after=supply(2);
  const brighten=(x,y,w,h,by)=>{
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)for(let c=0;c<3;c++){
      const p=4*(1280*j+i)+c;
      after.data[p]=Math.min(255,after.data[p]+by);
    }
  };
  brighten(103,450,7,6,56);
  brighten(560,364,147,25,28);
  brighten(548,444,46,44,59);
  assert.equal(sameSupplyChoices(before,after,2),true);
  assert.equal(sameSupplyChoices(before,after,-1),false);
  brighten(356,230,65,36,160);
  assert.equal(sameSupplyChoices(before,after,2),false);
});

test('one reviewed supply selection waits for the flash and never retries Confirm',async()=>{
  const meta={parent:1,session:3,pid:27,epoch:'134123456789012345',replay:false,
    capturedAt:100,width:1920,height:1080,jpegWidth:1280,jpegHeight:720};
  const pick={slot:3,name:'千冶·刃',item:'折叠小刀',verified:true};
  const req={sessionId:'s',cycleId:'c',currency:{goal:{kind:'rank',runMode:'standard'},version:'4.8',
    season:'Voyage Into the Canvas',runMode:'standard',finalNode:false,pendingChoice:false,supplyPick:pick}};
  const reference=supply();
  const compile=(patch,now)=>createNativePreparation(meta,reference,
    {...req,currency:{...req.currency,...patch}},matchesPreview,now);
  for(const bad of [{buy:[]},{refresh:true},{reserve:1},{finalNode:true},{pendingChoice:true},
    {version:'4.7'},...[{name:''},{item:''},{slot:0},{slot:6},{verified:false},{x:300}].map(x=>({supplyPick:{...pick,...x}}))])
    assert.throws(()=>compile(bad),/invalid-supply/);
  const [before,flash,stable,wrong,changed]=await Promise.all(
    [reference,supply(2,{flash:true}),supply(2),supply(3),supply(2,{changed:1})].map(x=>compressViewport(x)));
  async function run(seq){
    const clicks=[];
    let t=110;
    const f=compile({},()=>t);
    const out=await f.run({tab:{getAXState:async()=>({}),async getAXStateAndScreenshot({captureOnly}){
      const evidence=await f({...meta,capturedAt:t+=155},seq.shift());
      assert.equal(Boolean(evidence.readOnly),captureOnly);
      return {state:{evidence}};
    },async click(point){clicks.push(point);t+=118}}});
    await assert.rejects(f.run({tab:{}}),/currency-review-used/);
    if(clicks.length<2)assert.equal(out.stats.failure.phase,clicks.length?'confirm':'select');
    return clicks;
  }
  const appearing=await compressViewport(supply(2,{missing:'button'}));
  assert.deepEqual(await run([before,before,appearing,flash,stable,stable,...Array(7).fill(stable)]),
    [[960,407],[1692,983]]);
  assert.deepEqual(await run([before,before,flash,stable,stable,...Array(7).fill(stable)]),
    [[960,407],[1692,983]]);
  // A late glow after four transition reads must still be followed by
  // two clean matching reads. A real replacement never gets confirmed.
  const glow=supply(2);
  for(let y=445;y<472;y++)for(let x=548;x<594;x++)
    glow.data.set([234,218,221,255],4*(y*1280+x));
  const fading=await compressViewport(glow);
  assert.deepEqual(readSupplyChoice(glow),{selected:2,flash:false});
  assert.equal(sameSupplyChoices(reference,glow,2),false);
  const late=[before,before,...Array(4).fill(flash),fading];
  assert.deepEqual(await run([...late,stable,stable,...Array(7).fill(stable)]),[[960,407],[1692,983]]);
  assert.deepEqual(await run([...late,...Array(5).fill(changed)]),[[960,407]]);
  assert.deepEqual(await run([...late,fading,stable,stable,...Array(7).fill(stable)]),[[960,407],[1692,983]]);
  assert.deepEqual(await run([...late,fading,wrong]),[[960,407]]);
  assert.deepEqual(await run([...late,stable,wrong]),[[960,407]]);
  assert.deepEqual(await run([before,wrong]),[]);
  for(const other of [wrong,changed,flash,before,appearing])
    assert.deepEqual(await run([before,before,stable,other]),[[960,407]]);
  assert.deepEqual(await run([before,before,...Array(10).fill(flash)]),[[960,407]]);
});
