import test from 'node:test';
import assert from 'node:assert/strict';
import codec from 'jpeg-js';
import { battleTemplates } from './battle-templates.mjs';
import { readBattleControls,createBattleControlCheck } from './battle-controls.mjs';
import { ensureBattleControls,battleControlGuard } from './battle-setup.mjs';

const scope={sessionId:'demo',cycleId:'today',battleId:'entry-1',verifiedBattleEntry:true};

function hud(speed,auto,variant=0,pad=40) {
  const width=880+pad*2, height=495, data=Buffer.alloc(width*height*4,18);
  const put=(x,y,v,gold=false)=>data.set(gold?[Math.min(255,v+31),v,Math.max(0,v-79),255]:
    [v,v,v,255],(y*width+pad+x)*4);
  const place=(key,gold=false)=>{
    const {x,y,width:w,height:h,pixels}=battleTemplates[key];
    const values=Buffer.from(pixels,'base64');
    for (let i=0;i<w*h;i++) put(x+i%w,y+Math.floor(i/w),values[i],gold);
  };
  const frame=cx=>{
    for (let y=14;y<=29;y++) for (const dx of [-17,16]) put(cx+dx,y,141);
    for (let x=cx-17;x<=cx+16;x++) put(x,29,118);
    for (let y=28;y<=31;y++) for (let x=cx-1;x<=cx+1;x++) put(x,y,235,true);
  };
  if (speed) place(({on:'speedOn',off:'speedOff',locked:'speedLocked'})[speed]);
  if (auto) place(auto==='locked'?'autoLocked':'auto',auto==='on');
  if (speed==='on') frame(762);
  if (auto==='on') frame(808);
  if (auto==='off') for(let y=28;y<32;y++)for(let x=798;x<820;x++)put(x,y,35);
  if (speed||auto) place('pause');
  for(let x=20;x<60;x++)put(x,60,(variant*57)%255);
  return {width,height,data};
}
const encode=(...v)=>codec.encode(hud(...v),98).data;

test('speed, auto and disabled icons are independent; invisible controls never qualify',()=>{
  for (const speed of ['on','off','locked']) for (const auto of ['on','off','locked']) {
    assert.deepEqual(readBattleControls(hud(speed,auto)),{speed,auto},speed+'/'+auto);
  }
  assert.equal(readBattleControls(hud()),undefined);
  assert.equal(readBattleControls({width:880,height:495,data:Buffer.alloc(9)}),undefined);
});

test('an ultimate interrupts a pair and two stable observations allow only one attempt',()=>{
  const check=createBattleControlCheck(), one=hud('off','on');
  assert.equal(check(one,100).mode,'wait');
  assert.equal(check(hud('locked','on'),300).reason,'locked');
  assert.equal(check(one,400).mode,'wait');
  assert.equal(check(one,3200).mode,'wait');
  assert.equal(check(one,3400).control,'speed');
  assert.equal(check(one,3500).mode,'wait');
  assert.equal(check(one,3600).mode,'review');
  assert.equal(check(hud('on','on'),3700).mode,'wait');
  assert.equal(check(hud('on','on'),3800).mode,'done');
  assert.equal(check(one,3900).mode,'done');
});

const tab=()=>({ clicks:[],click(p){this.clicks.push(p)},getAXState(){} });
test('rank HUD discards only delayed captures, resetting both reads with a per-battle cap',async()=>{
  let t=100;
  const target=tab(),options={...scope,now:()=>t};
  const guard=battleControlGuard(target,options);
  const shot=(at,patch={})=>({rgba:hud('on','on'),observation:{...scope,capturedAt:at,
    width:1920,height:990,auth:'ready',blocker:'none',coordinateSpace:'tab-click',...patch}});
  assert.equal(await guard.inspect(shot(100),1,true),'confirm');
  t=1900;
  assert.equal(await guard.inspect(shot(200),2,true),'discarded');
  assert.equal(await guard.inspect(shot(1900),3,true),'confirm');
  t=2000;
  assert.equal(await guard.inspect(shot(2000),4,true),'confirmed');
  assert.equal(guard.summary().discarded,1);
  const second={...options,battleId:'other'};
  t=3000;
  assert.equal(await battleControlGuard(target,second).inspect(shot(200),1,true),'discarded');
  assert.equal(await battleControlGuard(target,second).inspect(shot(300),2,true),'discarded');
  assert.equal(await battleControlGuard(target,second).inspect(shot(400),3,true),'review');
  for(const patch of [{cycleId:'other'},{auth:'expired'},{blocker:'other'},{screenVerified:false},{readOnly:true}]){
    assert.equal(await battleControlGuard(tab(),options).inspect(shot(200,patch),1,true),'review');
  }
  assert.equal(await battleControlGuard(tab(),options).inspect(shot(200),1),'review');
  assert.deepEqual(target.clicks,[]);
});
async function run(target,shots,changes={}) {
  let tick=0;
  const result=await ensureBattleControls(target,{...scope,intervalMs:80,timeoutMs:6000,
    observe(){
      const row=shots.shift();
      if(!row)throw Error('no more frames');
      const [speed,auto,meta,variant=tick++]=row;
      return {jpeg:encode(speed,auto,variant),observation:{...scope,auth:'ready',blocker:'none',
        coordinateSpace:'tab-click',width:1920,height:990,capturedAt:Date.now(),...meta}};
    },...changes});
  return result;
}
const done=[['on','on'],['on','on']];
test('first enable speed, then auto, then require two confirmations in the same viewport',async()=>{
  const t=tab();
  const r=await run(t,[['locked','on'],['off','off'],['off','off'],['on','off'],['on','off'],...done]);
  assert.equal(r.mode,'done',JSON.stringify(r));
  assert.deepEqual(t.clicks,[[1604,44],[1696,44]]);
  assert.deepEqual(r.settings.actions,['speed','auto']);
  const s=await run(t,[['off','on']]);
  assert.equal(s.mode,'done');
  assert.equal(t.clicks.length,2);
});
test('read-only, blockers, auth, stale frames, duplicate captures and unknown order cannot issue an input',async()=>{
  for(const meta of [{readOnly:true},{blocker:'choice'},{auth:'expired'},{auth:'captcha'},
    {auth:'remoteLogin'},{cycleId:'other'},{capturedAt:1}]){
    const t=tab();
    const r=await run(t,[['off','on'],['off','on',meta]]);
    assert.equal(r.mode,meta.auth?'stop':'agent');
    assert.deepEqual(t.clicks,[]);
  }
  for(const rows of [done,[['off','on',{},1],['off','on',{},1],['locked','on'],...done],
    [['off','on'],[undefined,undefined],['off','on'],...done]]) {
    const t=tab();
    await run(t,[...rows]);
    assert.deepEqual(t.clicks,[]);
  }
  for(const changes of [{verifiedBattleEntry:false},{battleId:''}]) {
    const t=tab();await run(t,[['off','on'],['off','on']],changes);
    assert.deepEqual(t.clicks,[]);
  }
});
test('lost click acknowledgements are not retried after an observation restart',async()=>{
  const t=tab();
  t.click=function(point){this.clicks.push(point);throw Error('lost')};
  assert.equal((await run(t,[['off','on'],['off','on']])).reason,'lost');
  assert.equal((await run(t,[['off','on'],['off','on']])).mode,'agent');
  assert.deepEqual(t.clicks,[[1604,44]]);
});

test('a fresh reader cannot complete an old pair from a single frame',async()=>{
  const t=tab();
  assert.equal((await run(t,[['off','on']])).mode,'agent');
  const r=await run(t,[['off','on'],...done]);
  assert.equal(r.mode,'done');
  assert.deepEqual(t.clicks,[]);
});
