import {test} from 'node:test';
import assert from 'node:assert/strict';
import {measureBlueMarker,blueContinuity} from '../native/lumine/blue-marker.mjs';
import {mapScroll,mapTexture,motionEvidence} from '../native/lumine/map-motion.mjs';
import {createSegmentMemory,sameTarget,phaseFor} from '../native/lumine/segment-state.mjs';
import {segmentContext} from '../native/lumine/client.mjs';
import {settledPreview} from '../native/route-settle.mjs';
import {compressViewport} from '../automation/tab-observer.mjs';

const scene=()=>({width:1280,height:720,data:new Uint8Array(1280*720*4).fill(20)});
function diamond(cx=1098,cy=356,arrow=true){
  const image=scene();
  const put=(x,y,color)=>image.data.set([...color,255],4*((cy+y)*1280+cx+x));
  for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++){
    const d=Math.abs(y)+Math.abs(x);
    if (d<=2 || (d>=6&&d<=8))put(x,y,[88,200,226]);
  }
  if(arrow)for(let y=-2;y<=2;y++)for(let x=16;x<=19;x++)put(x,y,[245,216,125]);
  const c=cx/1280,r=cy/720;
  return {image,mark:{box:[c-.01,r-.01,c+.01,r+.01],score:.4,meters:null},x:c,y:r};
}

test('blue rim rescue binds only a single measured direction and cannot be used as a walking target',()=>{
  const {image,mark,x,y}=diamond();
  assert.equal(measureBlueMarker(image,{x,y}).arrow,true);
  const r=blueContinuity(image,[mark]);
  assert.equal(r.bearingOnly,true);
  assert.equal(phaseFor(r,true),'orient');
  assert.equal(r.meters,undefined);
  assert.equal(r.allowStride,false);
  for(const marks of [[],[mark,mark],[{...mark,score:.1}],[{...mark,box:[0,1,2,3]}]])
    assert.equal(blueContinuity(image,marks),undefined);
  assert.equal(blueContinuity(image,[mark],{lock:{x:.4,y:.4,dx:.05,dy:.05}}),undefined);
  assert.equal(blueContinuity(image,[mark],{weakHeader:true}),undefined);
  assert.equal(blueContinuity(diamond(1098,356,false).image,[mark]),undefined);
  assert.equal(measureBlueMarker(scene(),{x,y}),undefined);
});
test('a centred obscured target requires a recent distant measurement, and only permits a camera probe',()=>{
  const {image,mark,x,y}=diamond(644,263,false);
  const probe=meters=>blueContinuity(image,[mark],{prior:{x,y,meters}});
  assert.equal(probe(2),undefined);
  const a=probe(12);
  assert.equal(phaseFor(a,false),'search');
  assert.equal(sameTarget(a,a),true);
  assert.equal(sameTarget(a,{searchable:true}),false);
  assert.equal(sameTarget(a,{...a,probePoint:[.8,.4]}),false);
  assert.equal(blueContinuity(image,[mark]),undefined);
});
function texture(dx=0,dy=0){
  const im=scene();
  for(let y=32;y<168;y++)for(let x=23;x<164;x++){
    const value=((x*517+y*373+x*y*13)>>>2)%193;
    im.data.set([value,value,value,255],4*((y+dy)*1280+x+dx));
  }
  return mapTexture(im);
}
test('minimap estimates translation only on a distinctive texture and respects heading',()=>{
  const a=texture(),b=texture(-3,2);
  const shifted=mapScroll(a,b);
  assert.deepEqual(shifted,{x:3,y:-2,score:1});
  assert.equal(motionEvidence(shifted,'W',330),'moving');
  assert.equal(motionEvidence(shifted,'W',90),undefined);
  assert.equal(motionEvidence(shifted,'W',undefined),undefined);
  assert.equal(motionEvidence(mapScroll(a,a),'W',undefined),'still');
  assert.equal(mapScroll(a,mapTexture(scene())),undefined);
  assert.equal(mapScroll(a,null),undefined);
});
test('verified no-motion can trigger a local detour, but cannot extend the idle budget',()=>{
  const v={score:.92,x:.5,y:.37,map:{heading:0},meters:22,tone:'blue'};
  const key={kind:'walk',key:'W',ms:165};
  const m=createSegmentMemory(0,10000,{terrainAware:true,inputMode:'continuous'});
  m.plan(v,0);
  for(const t of [700,1400])m.feedback(v,key,v,9,t,{x:0,y:0,score:.96});
  assert.equal(m.plan(v,1550).context.blocked,'W');
  m.reject(undefined,'outside-menu');
  assert.equal(m.plan(v,1650).history.length,0);
  m.reject(undefined,'uncertain-choice');
  assert.equal(m.plan(v,1800).context.terrain,'obstacle');
  m.feedback(v,{...key,key:'A'},v,5,2200,{x:0,y:-3,score:.93});
  const r=segmentContext(m.plan(v,2300).context);
  assert.equal(r.terrain,'left-open');
  assert.equal(m.idleDeadline,10000);
  assert.throws(()=>segmentContext({...r,terrain:'custom'}));
  assert.throws(()=>segmentContext({...r,phase:'follow',blocked:undefined}));
  assert.throws(()=>segmentContext({...r,inputMode:'native'}));
});
test('stable preview uses only capture mode, rejects changed bindings and leaves non-field frames read-only',async()=>{
  const screenshot=await compressViewport(scene());
  const read=async args=>{
    assert.deepEqual(args,{preferredWidth:1280,captureOnly:true});
    return {state:{capturedAt:100,replay:false},screenshot};
  };
  const opts={read,verify:()=>true,now:()=>120};
  assert.equal((await settledPreview(opts)).stable,false);
  await assert.rejects(settledPreview({...opts,verify:()=>false}),/unverified/);
  await assert.rejects(settledPreview({...opts,now:()=>900}),/unverified/);
});
