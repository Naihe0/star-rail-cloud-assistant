import test from 'node:test';
import assert from 'node:assert/strict';
import {compressViewport} from '../automation/tab-observer.mjs';
import {decodeTrainingJpeg} from '../automation/decode-jpeg.mjs';
import {createChildAdapter} from '../native/client.mjs';
import {createStoryProbe,createStoryFlow} from '../native/story-flow.mjs';

const bound={parent:4,session:12,pid:984,epoch:'123456789012345678',replay:false};
const ready={sessionId:'test',cycleId:'cycle',auth:'ready',screenVerified:true,blocker:'none'};
async function screen({line,choice,skip=false,confirm=false,blank=false}={}){
  const data=new Uint8Array(1280*720*4).fill(37),image={data,width:1280,height:720};
  const fill=([x,y,w,h],seed=0)=>{
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const value=(((i>>2)*13+(j>>2)*5+seed)%17)<7?241:39;
      data.set([value,value,value,255],4*((y+j)*1280+x+i));
    }
  };
  if(confirm){
    for(const box of [[515,331,250,35],[610,259,60,32],[451,426,108,40],[726,426,112,40]])
      fill(box,box[1]===331&&confirm==='different'?8:0);
  }else if(!blank){
    for(const box of [[53,30,25,18],[138,30,21,20],[1041,29,26,21],[1120,30,27,16],[1200,28,24,22]])fill(box);
    if(skip)fill([962,31,24,18]);
    if(choice)fill([871,choice,24,17]);
    if(line){
      fill([361,576,530,29],line);
      for(let j=670;j<676;j++)for(let i=637;i<=642;i++)
        data.set([251,201,36,255],4*(j*1280+i));
    }
  }
  const jpg=await compressViewport(image,93);
  return {im:await decodeTrainingJpeg(jpg),jpg:jpg.toString('base64')};
}
const [a,b,choice,mixed,skip,confirm,other,blank]=await Promise.all([
  {line:1},{line:8},{choice:441},{choice:405,line:1,skip:true},{skip:true},{confirm:true},
  {confirm:'different'},{blank:true},
].map(screen));
const references={talk:a.im,choice:choice.im,skip:skip.im,confirm:confirm.im};
const plan={...ready,references,kind:'adventure',entry:'dialogue',costFree:true,
  allowAdvance:true,allowSkip:true,verify:()=>ready,reviewed:a.im};
async function replay(frames,settings={}){
  let n=0,t=100;
  const actions=[],receipts=[],now=()=>t;
  const owner={...bound,replay:!!settings.replay};
  const flow=createStoryFlow({...plan,reviewed:frames[0].im,now,wait:async ms=>{t+=ms;},
    onReceipt:r=>receipts.push(r),verify:settings.verify??plan.verify,...settings.plan});
  const tab=createChildAdapter(owner,async cmd=>{
    if(cmd!=='frame 1280'){
      actions.push(cmd);
      if(settings.fail)throw Error('lost-receipt');
      return owner;
    }
    const frame=frames[Math.min(n++,frames.length-1)];
    t+=settings.delay??38;
    return {...owner,width:1920,height:1080,jpegWidth:1280,jpegHeight:720,
      jpeg:frame.jpg,ticket:n.toString(16).padStart(32,'0')};
  },{verify:flow.verify,now});
  const result=await flow.run(tab,{signal:settings.signal});
  await assert.rejects(flow.run(tab),/consumed/);
  return {...result,actions,receipts};
}
test('a choice wins over both skip and advance, including unaligned rows',async()=>{
  const read=createStoryProbe(references);
  assert.deepEqual([a,b,choice,mixed,skip,confirm,other,blank].map(r=>read(r.im)),
    ['line','line','choice','choice','skip','confirm','changed','changed']);
  assert.equal((await replay([mixed])).actions.length,0);
  assert.equal((await replay([skip,mixed])).actions.length,0);
  assert.equal((await replay([a,choice])).actions.length,0);
});
test('stable lines advance just once each, then a choice ends the loop',async()=>{
  const r=await replay([a,a,a,a,b,b,b,choice]);
  assert.equal(r.reason,'story-choice');
  assert.equal(r.actions.length,2);
  assert.ok(r.actions.every(x=>x.startsWith('key ')&&x.endsWith(' Space')));
  assert.deepEqual(r.receipts.map(x=>x.action),['line','line']);
});
test('only the confirmation following an acknowledged skip can be clicked',async()=>{
  const r=await replay([skip,skip,skip,confirm,confirm,confirm,blank,blank]);
  assert.equal(r.reason,'skip-dismissed');
  assert.deepEqual(r.actions.map(v=>v.split(' ').slice(2)),[['1461','60'],['1175','669']]);
  assert.deepEqual(r.receipts.map(x=>x.action),['skip','confirm']);
  assert.equal((await replay([a,confirm,confirm])).reason,'unsolicited-confirmation');
  assert.equal((await replay([skip,skip,other,other])).actions.length,1);
  assert.throws(()=>createStoryFlow({...plan,reviewed:confirm.im}),/unverified-dialogue-start/);
});
test('authorization, stale frames, cancellation and missing input receipts stop the conversation',async()=>{
  for(const patch of [{kind:'main'},{costFree:false},{allowAdvance:undefined},{entry:'menu'}])
    assert.throws(()=>createStoryFlow({...plan,...patch}),/invalid-story-plan/);
  for(const auth of ['expired','remoteLogin','captcha']){
    let n=0;
    const r=await replay([skip],{verify:()=>++n===1?ready:{auth}});
    assert.deepEqual([r.mode,r.reason,r.actions.length],['stop',auth,0]);
  }
  for(const e of [{blocker:'overlay'},{readOnly:true},{cycleId:'other'},{sessionId:'other'}])
    assert.equal((await replay([a],{verify:()=>({...ready,...e})})).actions.length,0);
  assert.equal((await replay([a],{delay:510,plan:{timeoutMs:2100}})).actions.length,0);
  assert.equal((await replay([skip],{replay:true})).actions.length,0);
  assert.equal((await replay([skip],{signal:AbortSignal.abort()})).actions.length,0);
  const failed=await replay([skip],{fail:true});
  assert.deepEqual([failed.mode,failed.reason,failed.stats.inputs],['stop','input-uncertain',0]);
});
