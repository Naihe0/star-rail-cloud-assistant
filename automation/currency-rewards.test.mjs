import test from 'node:test';
import assert from 'node:assert/strict';
import {readCurrencyDrops,createCurrencyGather} from './currency-rewards.mjs';
import {createCurrencyPreparation} from './currency-prep.mjs';

const drops=[{x:912,y:151,tone:'gold'},{x:977,y:205,tone:'blue'},{x:1037,y:158,tone:'silver'}];
function image(pad=0,orbs=drops){
  const width=1280+2*pad,height=720,data=new Uint8Array(width*height*4);
  const put=(x,y,rgb)=>data.set([...rgb,255],4*(y*width+pad+x));
  for(let y=78;y<327;y++)for(let x=820;x<1110;x++)put(x,y,[44,36,99]);
  for(const {x,y,tone} of orbs) {
    const [r,color]=({gold:[29,[246,200,32]],blue:[22,[31,141,239]],silver:[13,[173,174,184]]})[tone];
    for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++)
      if(Math.hypot(dx,dy)<=r)put(x+dx,y+dy,color);
  }
  return {width,height,data};
}
function board({open=false,orbs=[],bench='..+......',items=[],clear=!orbs.length}={}) {
  return {kind:'preparation',family:'currency',shopOpen:open,language:'zh',
    slots:{readOnly:true,front:'+++.',back:'++....',bench},benchItems:items,
    ...(open?{shop:{readOnly:true,language:'zh',coins:22}}:{boardCoins:22,rewards:{readOnly:true,drops:orbs,clear}})};
}
const plan={before:board({open:true}),version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',
  collect:true,reserve:10,finalNode:false,pendingChoice:false};
function play(before=plan.before) {
  const next=createCurrencyPreparation({...plan,before});
  let at=0;
  return (view,ms=150)=>{
    const a=next(view,at+=ms);
    return a.mode==='wait' && a.reason==='confirm'?next(view,at+=140):a;
  };
}

test('only a closed tray can supply actual orb positions in the content viewport',()=>{
  for(const pad of [0,90]) {
    const src=image(pad);
    const actual=readCurrencyDrops(src,board());
    assert.equal(actual.clear,false);
    assert.equal(actual.drops.length,3);
    for(const [i,d] of actual.drops.entries()){
      assert.equal(d.tone,drops[i].tone);
      assert.ok(Math.hypot(d.x-drops[i].x,d.y-drops[i].y)<5);
    }
    assert.equal(readCurrencyDrops(src,board({open:true})),undefined);
    assert.equal(readCurrencyDrops(src,{...board(),family:'other'}),undefined);
    assert.equal(readCurrencyDrops(image(pad,[]),board()).clear,true);
  }
});

test('one gather plan closes, collects each verified orb once and brings up the shop for a decision',()=>{
  const p=play();
  assert.equal(p(plan.before).kind,'hide');
  for(const [i,d] of drops.entries()){
    const seen=board({orbs:drops.slice(i)});
    const candidate=p(seen);
    assert.deepEqual(candidate.drop,d);
    assert.equal(candidate.kind,'drop');
    assert.equal(p(seen).mode,'wait');
  }
  const done=p(board());
  assert.equal(done.kind,'show');
  assert.equal(done.collected,3);
  const end=p(plan.before);
  assert.equal(end.reason,'plan-turn');
  assert.equal(end.count,5);
  assert.equal(end.spent,0);
  assert.equal(p(board()),end);
});

test('gather orbs before opening a box while the bench has room',()=>{
  const items=[{slot:3,kind:'equipment-box'}];
  const v=board({items,orbs:[drops[0]]});
  const next=play(v);
  assert.equal(next(v).kind,'drop');
  const r=next(board({items}));
  assert.deepEqual([r.kind,r.collected,r.source],['box',1,3]);
});

test('a full bench or an uncovered equipment choice cannot be skipped or implicitly sold',()=>{
  const full=board({bench:'+++++++++',orbs:drops});
  assert.equal(play(full)(full).reason,'free-bench');
  for(const kind of ['equipment-box','basic-weapon-box']){
    const box={...full,benchItems:[{slot:3,kind}]};
    const p=play(box);
    const step=p(box);
    assert.equal(step.kind,'box');
    assert.equal(step.source,3);
    const end=p({kind:'currencyBox',family:'currency',item:kind});
    assert.equal(end.reason,'choose-box-item');
    assert.equal(end.count,1);
    assert.equal(p(full),end);
  }
  assert.throws(()=>createCurrencyGather({...plan,startBattle:true}));
  for(const k of ['order','sell','buy','refresh','search','equip','lock','deploy','box'])
    assert.throws(()=>createCurrencyGather({...plan,[k]:{}}));
});

test('ambiguous, stale and rearranged drops never cause another click',()=>{
  const tray=board({orbs:drops});
  const p=play(tray);
  assert.equal(p(tray).kind,'drop');
  assert.equal(p(tray,5600).reason,'missing-receipt');
  const old=createCurrencyGather({...plan,before:tray});
  assert.equal(old(tray,100).mode,'wait');
  assert.equal(old(tray,100).reason,'old-frame');
  const shifted=play(tray);
  assert.equal(shifted(tray).kind,'drop');
  assert.equal(shifted(board({orbs:[{...drops[1],x:888}]})).reason,'check-drops');
  assert.equal(play(tray)(board({orbs:[{...drops[0],x:300}]})).reason,'check-drops');
  assert.equal(play(tray)(board({clear:false})).reason,'check-drops');
  assert.equal(play(tray)(board({bench:'+++......'})).reason,'different-board');
  assert.equal(play(tray)({...tray,pendingChoice:true}).reason,'check-screen');
});
