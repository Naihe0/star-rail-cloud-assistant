import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectUiSignals, uiState } from './ui-signals.mjs';
import { scanScreen, reviewJpeg } from './screen-scan.mjs';
import { compressViewport } from './tab-observer.mjs';
import { roomTemplates } from './universe-room-templates.mjs';
import { openGameSession } from '../session.mjs';
import { scoreAmounts, scoreRegions } from '../vision/replay-ui.mjs';

function fixture(pad=0) {
  const width=880+2*pad,height=495;
  const data=new Uint8ClampedArray(4*width*height);
  const image={width,height,data};
  function fill(x,y,w,h,rgb) {
    for (let j=y;j<y+h;j++) for (let i=x;i<x+w;i++) data.set([...rgb,255],4*(j*width+i+pad));
  }
  function box(kind,x,y,w,h,score=.92) {
    return {kind,score,box:[(x+pad)/width,y/height,(x+pad+w)/width,(y+h)/height]};
  }
  function stamp(name) {
    const {box:[x,y,w,h],grid:[cols,rows],pixels}=roomTemplates[name];
    const raw=Buffer.from(pixels,'base64');
    for (let j=0;j<h;j++) for(let i=0;i<w;i++) {
      const value=raw[Math.floor(j*rows/h)*cols+Math.floor(i*cols/w)];
      fill(x+i,y+j,1,1,[value,value,value]);
    }
  }
  return {image,fill,box,stamp};
}

test('field evidence ignores minimap icons, gold missions, chat text, or a missing F key',async()=>{
  for (const pad of [0,81]) {
    const {image,fill,box,stamp}=fixture(pad);
    const mark=box('objective_marker',330,200,15,15,.24);
    const rows=[box('mission_tracker',15,125,240,60),mark,box('objective_marker',64,60,16,16),
      box('interaction_prompt',490,267,216,31),box('interaction_prompt',490,300,218,30)];
    fill(330,200,15,15,[33,163,205]);
    fill(64,60,16,16,[33,163,205]);
    fill(20,130,13,12,[243,175,45]);
    const gold=inspectUiSignals(image,rows);
    assert.equal(gold.trackerTone,'gold');
    assert.equal(gold.markerCount,0);
    assert.equal(gold.hasKey,false);
    fill(20,130,13,12,[40,182,212]);
    stamp('promptKey');
    const blue=inspectUiSignals(image,rows);
    assert.equal(blue.trackerTone,'blue');
    assert.equal(blue.markerCount,1);
    assert.equal(blue.hasKey,true);
    const found=blue.objects.find(o=>o.kind==='objective_marker');
    assert.equal(found.direction,'left');
    assert.equal(found.meters,null);
    assert.ok(found.region.left >= pad);
    assert.equal(blue.objects.filter(o=>o.kind==='interaction_prompt').length,1);
    assert.ok((await reviewJpeg(image,blue.reviewRegions)).length);
    assert.equal(inspectUiSignals(image,[mark]).markerCount,0);
  }
});

test('require ordered adjacent counters and a containing bright pill, merge duplicates of one slider',()=>{
  const {image,box,fill}=fixture();
  const normal=box('power_counter',730,19,91,21);
  const reserve=box('reserve_counter',655,19,70,21);
  const parts=[box('power_quote',605,435,55,27),box('run_selector',550,363,309,64),
    box('run_selector',551,355,308,65,.66),box('action_pill',595,434,270,28)];
  const read=rows=>inspectUiSignals(image,[...rows,...parts]).objects.map(o=>o.kind);
  assert.ok(!read([reserve,normal]).includes('power_quote'));
  fill(595,434,270,28,[233,224,218]);
  assert.ok(!read([]).includes('power_quote'));
  assert.ok(!read([normal]).includes('run_selector'));
  assert.ok(!read([normal,{...normal,kind:'reserve_counter'}]).includes('power_quote'));
  assert.equal(read([reserve,normal]).filter(k=>k==='run_selector').length,1);
  const result=inspectUiSignals(image,[reserve,normal,...parts]);
  assert.equal(result.readOnly,true);
  assert.equal(result.pairedCounters,true);
  assert.deepEqual(result.amounts,{readOnly:true});
  assert.equal(result.reviewRegions.length,2);
  assert.ok(!('cost' in result) && !('controls' in result));
});

test('reviewed counts do not mix missing, unexpected or wrong amounts',()=>{
  assert.deepEqual(scoreAmounts([
    {expected:{power:0,quote:null},amounts:{power:{value:0}}},
    {expected:{power:5,quote:null},amounts:{power:{value:6},quote:{value:20}}},
    {expected:{power:7}},{amounts:{power:{value:1}}},
  ]), {power:{present:3,correct:1,wrong:1,missed:1,absent:0,unexpected:0},
       quote:{present:0,correct:0,wrong:0,missed:0,absent:2,unexpected:1}});
  assert.throws(()=>scoreAmounts([{expected:{power:'30'}}]),/invalid-amount-labels/);
});

test('sample tags include a new direction without storing locations or distances',()=>{
  const tag=(direction,meters)=>uiState({status:'ready',readOnly:true,objects:[
    {kind:'objective_marker',direction,meters},{kind:'notice_dot'},{kind:'notice_dot'}]});
  assert.deepEqual(tag('left',17),tag('left',5));
  assert.notDeepEqual(tag('left',17),tag('right',17));
  assert.notDeepEqual(tag('left',null),tag('left',17));
  assert.equal(uiState({status:'off'}),undefined);
});

test('dialog overlays mask background proposals while separate reward cards stay distinct',()=>{
  const {image,box,fill}=fixture();
  const panel=box('modal_dialog',218,135,440,222,.78);
  const dot=box('notice_dot',112,16,13,13);
  fill(112,16,13,13,[210,46,40]);
  fill(218,135,440,222,[237,234,218]);
  assert.deepEqual(inspectUiSignals(image,[panel,dot]).objects.map(o=>o.kind),['modal_dialog']);
  fill(350,135,18,222,[25,30,40]);
  const split=inspectUiSignals(image,[panel,dot]);
  assert.equal(split.covered,false);
  assert.deepEqual(split.objects.map(o=>o.kind),['notice_dot']);
  assert.deepEqual(split.reviewRegions,[]);
});

test('invalid, overlarge or prototype-shaped proposals never become evidence',()=>{
  const {image,box}=fixture();
  const sample=box('action_pill',300,422,150,30);
  const bad=[null,{}, {kind:'__proto__',score:1,box:[0,0,1,1]},
    {...sample,box:new Array(4)}, {...sample,box:[0,0,1,Infinity]},
    {...sample,box:[.5,.5,.4,.6]}, {...sample,score:NaN}];
  for(const rows of [bad,[...Array(25).fill(sample)],null,{}]){
    assert.deepEqual(inspectUiSignals(image,rows).objects,[]);
  }
  const results=scoreRegions([{truth:[['a',0,0,1,1]],objects:[{kind:'a',score:.9,box:[0,0,1,1]},
    {kind:'a',score:.8,box:[0,0,1,1]}]}]);
  assert.deepEqual(results.a,{tp:1,fp:1,fn:0});
});

test('scan inspects only the final verified frame and never promotes an unknown page',async()=>{
  const {image}=fixture();
  const jpeg=await compressViewport(image);
  const options={sessionId:'s',cycleId:'c',maxFrames:1,scope:'field'};
  let calls=0;
  const observe=extra=>()=>({jpeg,observation:{sessionId:'s',cycleId:'c',auth:'ready',screenVerified:true,
    blocker:'none',width:image.width,height:image.height,coordinateSpace:'tab-click',capturedAt:Date.now(),...extra}});
  const inspectUi=async bytes=>{
    calls++;
    assert.ok(bytes.equals(jpeg));
    return {status:'ready',objects:[],readOnly:true,covered:true,
      reviewRegions:[{left:200,top:155,width:400,height:120}]};
  };
  for(const extra of [{screenVerified:false},{auth:'expired'},{auth:'captcha'},{blocker:'other'}]){
    const r=await scanScreen({...options,observe:observe(extra),inspectUi});
    assert.equal(calls,0);
    assert.equal(r.view,undefined);
  }
  const r=await scanScreen({...options,observe:observe({}),inspectUi,onReview:()=>{}});
  assert.equal(r.next,'review');
  assert.equal(r.view.kind,'unknown');
  assert.equal(r.stats.reviews,1);
  assert.equal(calls,1);
  const fallback=await scanScreen({...options,observe:observe({}),inspectUi:async()=>{throw Error('worker failed');}});
  assert.equal(fallback.stats.ui.errors,1);
  assert.equal(fallback.next,'review');
});

test('the UI detector is optional, refuses unknown weights, and never writes to capture by default',async()=>{
  const profileFile=new URL('../config/profile.example.json',import.meta.url);
  const game=await openGameSession({}, {profileFile});
  assert.equal(game.uiModel.status,'off');
  const paused=await game.inspectUiObjects(new Uint8Array());
  assert.deepEqual(paused,{status:'off',readOnly:true,objects:[]});
  await assert.rejects(openGameSession({}, {profileFile,uiObjectAssist:'true'}),/uiObjectAssist/);
  const optional=await openGameSession({}, {profileFile,uiObjectAssist:true,uiModelFile:new URL('./absent',import.meta.url)});
  assert.equal((await optional.prepareUiDetector()).status,'unavailable');
  await optional.closeUiDetector();
  assert.equal(optional.uiModel.status,'idle');
});
