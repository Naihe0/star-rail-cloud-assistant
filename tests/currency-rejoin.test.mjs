import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectCurrencyRejoin,returnLabels} from '../automation/currency-rejoin.mjs';
import {readCurrencySavedNode} from '../automation/currency-coins.mjs';
import {compressViewport} from '../automation/tab-observer.mjs';
import {canResampleCurrencyHub,createReviewVerifier,matchesPreview} from '../native/review.mjs';
import {battleTemplates} from '../automation/battle-templates.mjs';

const meta={reviewId:'1'.repeat(24),parent:1,session:2,pid:5,epoch:'7',replay:false,
  width:1920,height:1080,jpegWidth:1280,jpegHeight:720,capturedAt:10};
const currency={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',
  goal:{kind:'rank',runMode:'standard'},finalNode:false,pendingChoice:false,resumeSaved:{node:'1-1'}};
const req={reviewId:meta.reviewId,flow:'currency-prep',sessionId:'test',cycleId:'example',currency};
function mockHub(motion=false,covered=false) {
  const data=new Uint8Array(1280*720*4);
  for(let y=0;y<720;y++)for(let x=0;x<1280;x++){
    const v=motion && x>264 && x<896?220:21;
    data.set([v,v,v,255],4*(x+1280*y));
  }
  const scale=720/495;
  for(const name of ['cwHubMenu','cwHub','cwHome']){
    const {x,y,width,height,step,pixels}=battleTemplates[name],g=Buffer.from(pixels,'base64');
    for(let a=0;a<height;a++)for(let b=0;b<width;b++){
      const v=g[a*width+b];
      for(let j=Math.round((y+a*step)*scale);j<Math.round((y+a*step+step)*scale);j++)
        for(let i=Math.round((x+b*step)*scale);i<Math.round((x+b*step+step)*scale);i++)
          data.set([v,v,v,255],4*(i+j*1280));
    }
  }
  if(covered)for(let x=1150;x<1160;x++)for(let y=635;y<648;y++)data.set([255,255,255,255],4*(x+y*1280));
  return {width:1280,height:720,data};
}

test('sparkles below the guide label allow a resample, a changed label does not',()=>{
  const ref=mockHub(),moving=mockHub(true);
  const mark=y=>{
    for(let i=y;i<y+7;i++)for(let x=98;x<111;x++)
      moving.data.set([255,255,255,255],4*(i*1280+x));
  };
  mark(311);
  assert.equal(canResampleCurrencyHub(ref,moving,[1069,645],0),true);
  assert.equal(matchesPreview(ref,moving,false),false);
  mark(286);
  assert.equal(canResampleCurrencyHub(ref,moving,[1069,645],0),false);
});

test('a moving hub background can trigger two observations, never a click on a mismatch',async()=>{
  const base=mockHub(),moving=mockHub(true),covered=mockHub(true,true),at=[1060,648];
  assert.equal(inspectCurrencyRejoin(base)?.phase,'hub');
  assert.equal(matchesPreview(base,moving,false),false);
  for(const k of [0,1])assert.equal(canResampleCurrencyHub(base,moving,at,k),true);
  for(const x of [[base,moving,at,2],[base,moving,[992,52],0],[base,covered,at,0],
    [base,mock(),at,0],[base,moving,'F',0]])assert.equal(canResampleCurrencyHub(...x),false);
  const bytes=await Promise.all([base,moving,covered].map(im=>compressViewport(im,96)));
  async function take(sequence){
    let t=80,k=0;
    const review=createReviewVerifier(meta,base,req,()=>t);
    const actions=[];
    const result=await review.run({tab:{
      async getAXStateAndScreenshot({captureOnly}){
        const ix=sequence[k++];
        if(ix===undefined)throw Error('end-test');
        const evidence=await review({...meta,capturedAt:t+=120},bytes[ix]);
        if(captureOnly||ix!==0)assert.equal(evidence.readOnly,true);
        return {state:{evidence}};
      },
      async click(xy){actions.push(xy);throw Error('unconfirmed')}
    }});
    return {actions,result,k};
  }
  const held=await take([1,1,1,0,0]);
  assert.equal(held.result.reason,'changed-rejoin-preview');
  assert.equal(held.result.stats.hubReads,2);
  assert.deepEqual(held.actions,[]);
  const unavailable=await take([2,0,0]);
  assert.equal(unavailable.k,1);
  assert.deepEqual(unavailable.actions,[]);
  const once=await take([0,1,0,0,0]);
  assert.equal(once.k,4);
  assert.deepEqual(once.actions,[[1590,972]]);
  assert.equal(once.result.mode,'stop');
});
const one=[48,112,124,124,96,96,96,96,96,96,96,96,32],two=[48,248,476,396,384,448,192,224,48,48,28,252,508];
function mock({plane,skip,alternative=false}={}){
  const image={data:new Uint8Array(1280*720*4),width:1280,height:720};
  const point=(x,y,c)=>image.data.set([c,c,c,255],4*(1280*y+x));
  const mark=(name,dx=0)=>{
    if(skip===name)return;
    const [x,y,w,h,t,raw]=returnLabels[name],bits=Buffer.from(raw,'base64');
    for(let i=0;i<w*h;i++)for(let u=0;u<2;u++)for(let v=0;v<2;v++)
      point(x+dx+2*(i%w)+u,y+2*Math.floor(i/w)+v,!!(bits[i>>3]&(1<<(i%8)))===(t>0)?235:20);
  };
  if(plane){
    mark('blank');
    const dx=(plane-1)*344;
    mark('plane',dx);
    if(skip!=='gold')for(let x=255+dx;x<337+dx;x++)for(let y=269;y<355;y++)
      image.data.set([251,191,50,255],(y*1280+x)*4);
    return image;
  }
  for(const name of ['ongoing','standard','progress','resume','settle'])mark(name);
  for(let j=0;j<13;j++)for(let i=0;i<10;i++){
    if(one[j]&(1<<i))point(1094+i,572+j,232);
    if((alternative?two:one)[j]&(1<<i))point(1110+i,572+j,232);
  }
  if(skip!=='dash')for(let x=1104;x<1110;x++)for(let y of [579,580])point(x,y,214);
  return image;
}

test('a saved node needs both digits, standard mode, ongoing progress, and both distinct neighbouring labels',()=>{
  assert.equal(readCurrencySavedNode(mock()),'1-1');
  assert.equal(readCurrencySavedNode(mock({alternative:true})),'1-2');
  assert.equal(inspectCurrencyRejoin(mock()).node,'1-1');
  for(const skip of ['ongoing','standard','progress','resume','settle','dash'])
    assert.equal(inspectCurrencyRejoin(mock({skip})),undefined,skip);
  for(const plane of [1,2,3]){
    assert.equal(inspectCurrencyRejoin(mock({plane})).plane,plane);
    for(const skip of ['gold','blank','plane'])assert.equal(inspectCurrencyRejoin(mock({plane,skip})),undefined);
  }
  for(const bad of [null,{},new Uint8Array(6),{...mock(),width:1920}])
    assert.equal(inspectCurrencyRejoin(bad),undefined);
});

test('a rejoin request cannot bundle an old plan, start a new game, or change the node or game identity',()=>{
  const image=mock();
  for(const edit of [{collect:true},{rolePreview:{}},{buy:[]},{startBattle:true},{before:{}},
    {resumeAt:'team'},{pendingChoice:true},{finalNode:true},{goalSatisfied:true},{version:'4.7'},
    {runMode:'overclock'},{resumeSaved:null},{resumeSaved:{node:'1-2'}},{resumeSaved:{node:'x'}},
    {resumeSaved:{node:'1-1',at:[930,640]}}])
    assert.throws(()=>createReviewVerifier(meta,image,{...req,currency:{...currency,...edit}}),/rejoin/);
  for(const patch of [{session:1},{replay:true},{width:1921},{epoch:undefined}])
    assert.throws(()=>createReviewVerifier({...meta,...patch},image,req),/rejoin/);
  assert.throws(()=>createReviewVerifier(meta,image,{...req,fromCurrency:meta.reviewId}),/rejoin/);
  assert.throws(()=>createReviewVerifier(meta,mock({plane:1}),req),/rejoin/);
});

test('only two fresh matching captures can arm Continue and the matching plane, with no retry of either input',async()=>{
  const imgs=[mock(),mock({plane:1}),mock({alternative:true}),mock({plane:2})];
  const spinner={width:1280,height:720,data:new Uint8Array(4*1280*720)};
  for(const [x,y] of [[686,374],[626,406],[594,346],[654,314]])
    for(let i=-7;i<=7;i++)for(let j=-7;j<=7;j++){
      const r=Math.hypot(i,j);
      if(r>=5 && r<=7.5)spinner.data.set([160,200,240,255],4*((y+j)*1280+x+i));
    }
  imgs.push(spinner);
  const bytes=await Promise.all(imgs.map(img=>compressViewport(img,95)));
  async function replay(order,{swap=false,fail=false,old=false,stall=false}={}){
    const clicks=[],tickets=[];
    let time=40,i=0;
    const check=createReviewVerifier(meta,imgs[0],req,()=>time);
    const tab={
      async getAXStateAndScreenshot({captureOnly}){
        const file=order[i++];
        if(file===undefined)throw Error('no-more-frames');
        const t=time+=file===4?3200:180;
        if(file===4 && clicks.length===2)assert.equal(captureOnly,true);
        const evidence=await check({...meta,capturedAt:old&&i===2?t-180:t,pid:swap&&i===2?9:5},bytes[file]);
        if(captureOnly)assert.equal(evidence.readOnly,true);
        if(evidence.rejoin)tickets.push(evidence.rejoin.phase);
        if(stall&&i===2)time+=2100;
        return {state:{evidence}};
      },
      getAXState:()=>({status:'active'}),
      async click(at){clicks.push(at);if(fail)throw Error('reply-lost');time+=60}
    };
    const r=await check.run({tab});
    await assert.rejects(check.run({tab}),/used/);
    return {r,clicks,tickets};
  }
  const ok=await replay([0,0,0,1,1,1]);
  assert.deepEqual(ok.clicks,[[1692,962],[960,962]]);
  assert.deepEqual(ok.tickets,['save','plane']);
  assert.equal(ok.r.mode,'stop');
  assert.equal(ok.r.stats.confirmed,1);
  const delayed=await replay([0,0,1,1,...Array(8).fill(4)]);
  assert.equal(delayed.r.reason,'rejoin-needs-fresh-preview');
  assert.equal(delayed.r.stats.network,6);
  assert.deepEqual(delayed.clicks,ok.clicks);
  assert.deepEqual(delayed.tickets,ok.tickets);
  const blocked=await replay([0,0,...Array(7).fill(4)]);
  assert.equal(blocked.r.stats.network,4);
  assert.equal(blocked.clicks.length,1);
  const wrong=await replay([0,0,3]);
  assert.equal(wrong.r.reason,'different-saved-node');
  assert.equal(wrong.clicks.length,1);
  for(const opts of [{swap:true},{old:true},{stall:true}])
    assert.deepEqual((await replay([0,0],opts)).clicks,[]);
  assert.deepEqual((await replay([0,2])).clicks,[]);
  const failure=await replay([0,0,0,0],{fail:true});
  assert.equal(failure.r.mode,'stop');
  assert.equal(failure.r.stats.confirmed,0);
  assert.equal(failure.r.actions.length,1);
  assert.equal(failure.clicks.length,1);
});
