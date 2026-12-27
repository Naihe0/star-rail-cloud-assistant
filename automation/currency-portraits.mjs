// Read-only portrait hints. A hint cannot select a target, supply a missing
// price or confirm a drag. Keep the calibrated reference set local.
import { Buffer } from 'node:buffer';
import { shopLabels } from './battle-templates.mjs';
import { inspectBattleFrame } from './battle-vision.mjs';
import { checkCurrencyPlacement } from './currency-roles.mjs';

const scope={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
const matchesScope=r=>Object.entries(scope).every(([k,v])=>r?.[k]===v);
const layout={front:[4,343.1,64.6,184],back:[6,278.5,64.6,302],bench:[9,201,57.2,415]};
const openLayout={front:[4,362.75,51.5,222],back:[6,311.25,51.5,318],bench:layout.bench};
const format='portrait-hints-1';
const unitNames=Object.keys(shopLabels);
const grid=[];
for(let r=-3;r<=3;r++)for(let c=-5;c<=5;c++){
  if(Math.abs(c)>3 && r===-3)continue;
  grid.push([c*8.9,r*8]);
}
const featureSize=grid.length*3;
// Unaffordable offers can be darkened even on a perfectly legible shelf.
const lit=v=>{
  const mean=v.reduce((a,b)=>a+b,0)/v.length;
  return mean>75 && mean<232 && Math.max(...v)-Math.min(...v)>=42;
};
const shifts=[];
for(const dy of [-5,-2,1,4])for(const dx of [-4,-1,2,5])shifts.push([dx,dy]);
// Some drawings are offset inside the shop tile relative to the smaller card.
shifts.push([8,4],[8,7],[8,10],[11,10]);

function boardOk(image,board) {
  const {slots,shop,shopOpen}=board??{};
  return image?.width===1280 && image.height===720 && image.data?.length===1280*720*4 &&
    ArrayBuffer.isView(image.data) && image.data.BYTES_PER_ELEMENT===1 &&
    board?.family==='currency' && board.kind==='preparation' && typeof shopOpen==='boolean' &&
    (shopOpen?shop?.language:board.language)==='zh' && !board.entering &&
    (!board.alternate || board.alternate==='protagonist') &&
    !board.pendingChoice && !board.quickEquip && slots?.readOnly===true &&
    Object.entries(layout).every(([k,[n]])=>typeof slots[k]==='string' &&
      slots[k].length===n && /^[+.?]+$/.test(slots[k]));
}

function sample({data,width},x,y,scale,output){
  let k=0;
  for(const [u,v] of grid){
    const cx=x+u*scale,cy=y+v*scale;
    let r=0,g=0,b=0;
    for(let dy=-3;dy<=3;dy+=2){
      const line=width*Math.floor(cy+dy*scale);
      for(let dx=-3;dx<=3;dx+=2){
        const i=4*(line+Math.floor(cx+dx*scale));
        r+=data[i];g+=data[i+1];b+=data[i+2];
      }
    }
    output[k++]=r>>4;
    output[k++]=g>>4;
    output[k++]=b>>4;
  }
  return output;
}

// Offline, explicitly reviewed shop examples only. Discard all pixels, IDs,
// observed times, slot locations and per-run counts when aggregating.
export function createCurrencyPortraitBuilder(config) {
  if(!matchesScope(config))throw Error('unsupported-portrait-season');
  const byName=new Map(unitNames.map(name=>[name,[]]));
  return {
    add(image,labels) {
      if(!Array.isArray(labels)||!labels.length||labels.length>5||
          new Set(labels.map(x=>x?.id)).size!==labels.length)throw Error('invalid-shop-labels');
      const board=inspectBattleFrame(image);
      if(!boardOk(image,board)||!board.shopOpen||board.alternate)throw Error('unverified-portrait-shop');
      const samples=labels.map(({id,name})=>{
        if(!/^s[1-5]$/.test(id)||!byName.has(name)||
            !board.shop.offers.some(o=>o.id===id&&o.name===name))throw Error('different-portrait-label');
        const x=(225+123.1*(Number(id[1])-1))*1280/880;
        return [name,sample(image,x,74*1280/880-14,1,new Uint8Array(featureSize))];
      });
      const added=[];
      for(const [name,vector] of samples){
        const refs=byName.get(name);
        if(refs.length<100 && lit(vector)){refs.push(vector);added.push(name)}
      }
      return added;
    },
    finish() {
      const missing=unitNames.filter(name=>!byName.get(name).length);
      if(missing.length)return {missing};
      const entries={};
      for(const [name,vectors] of byName){
        const median=vectors[0].map((_,i)=>vectors.map(a=>a[i]).sort((a,b)=>a-b)[vectors.length>>1]);
        entries[name]=Buffer.from(median).toString('base64');
      }
      return {missing,model:{format,...scope,entries}};
    },
  };
}

function decode(model) {
  if(!matchesScope(model)||model.format!==format||Object.keys(model.entries??{}).length!==unitNames.length)return;
  const refs=[],seen=new Set();
  for(const name of unitNames){
    const text=model.entries[name];
    if(typeof text!=='string'||text.length!==Math.ceil(featureSize/3)*4||seen.has(text))return;
    const a=Buffer.from(text,'base64');
    if(a.length!==featureSize||a.toString('base64')!==text||!lit(a))return;
    refs.push(a);
    seen.add(text);
  }
  return refs;
}

function identify(image,refs,open,row,slot,extra){
  const [,left,pitch,y]=(open?openLayout:layout)[row];
  const x=(left+pitch*(slot-(row==='back' && extra ? 0.5 : 0)))*1280/880;
  const bench=row==='bench',front=row==='front';
  const top=y*1280/880+(bench?-1:open?(front?0:-7):(front?-3:-4));
  const scale=bench ? .68 : open ? .575 : .72;
  const scores=new Float64Array(refs.length).fill(Infinity);
  const locations=new Uint8Array(refs.length);
  const values=new Uint8Array(featureSize);
  for(const [at,[dx,dy]] of shifts.entries()){
    sample(image,x+dx,top+dy,scale,values);
    for(let n=0;n<refs.length;n++){
      const ref=refs[n];
      let diff=0;
      for(let i=0;i<featureSize;i++){
        diff+=Math.min(Math.abs(ref[i]-values[i]),56);
        if(i%54===53 && diff>=scores[n])break;
      }
      if(diff<scores[n]){scores[n]=diff;locations[n]=at}
    }
  }
  // If the coarse sampling grid straddles a feature, align every plausible
  // competitor at pixel precision. Never tune just the current winner.
  const low=Math.min(...scores);
  if(low>=25*featureSize)return null;
  if(low>=13*featureSize || scores.filter(x=>x<low+7*featureSize).length>1){
    for(let n=0;n<scores.length;n++){
      if(scores[n]>low+9*featureSize)continue;
      const [dx,dy]=shifts[locations[n]];
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
        if(!i&&!j)continue;
        sample(image,x+dx+i,top+dy+j,scale,values);
        let diff=0;
        for(let p=0;p<values.length;p++)diff+=Math.min(Math.abs(refs[n][p]-values[p]),56);
        if(diff<scores[n])scores[n]=diff;
      }
    }
  }
  let best=Infinity,next=Infinity,idx;
  for(let i=0;i<scores.length;i++){
    if(scores[i]<best){next=best;best=scores[i];idx=i}
    else if(scores[i]<next)next=scores[i];
  }
  // Require either a clear six-level margin, or a particularly close match
  // separated from its runner-up by at least one third of its distance.
  if(best>=25*featureSize || next-best<6*featureSize &&
     (best>=16*featureSize || next-best<Math.max(4.5*featureSize,best/3)))return null;
  return unitNames[idx];
}

const eligibility=new Map();
function position(name){
  if(!eligibility.has(name)){
    const check=checkCurrencyPlacement({...scope,name,row:'front'});
    eligibility.set(name,check.positions?.length===1?check.positions[0]:null);
  }
  return eligibility.get(name);
}

export function createCurrencyPortraitReader(config,model) {
  if(!matchesScope(config))return;
  const refs=decode(model);
  if(!refs)return;
  return (image,board=inspectBattleFrame(image))=>{
    if(!boardOk(image,board))return;
    const result={readOnly:true};
    for(const row of Object.keys(layout)){
      result[row]=Array.from(board.slots[row],(ch,i)=>{
        if(ch!=='+')return null;
        const name=identify(image,refs,board.shopOpen,row,i,board.slots.extraBack==='peppy');
        if(!name)return null;
        const only=position(name);
        return {name,...(only?{only}:{})};
      });
    }
    return result;
  };
}

// Names are advisory. In particular, a cross-check must never modify the plan.
export function currencyNameConflicts(hints,plan) {
  if(hints?.readOnly!==true)return [];
  const conflicts=[];
  function test(kind,row,slot,name){
    if(!Object.hasOwn(layout,row)||!Number.isSafeInteger(slot)||slot<1||slot>layout[row][0]||
       typeof name!=='string')return;
    const visible=hints[row]?.[slot-1]?.name;
    if(visible==='开拓者'&&!Object.hasOwn(shopLabels,name))return;
    if(visible && name!==visible)conflicts.push({kind,row,slot,name,visible});
  }
  for(const e of plan.sell??[])test('sell','bench',e.from,e.name);
  for(const e of plan.benchMoves??[])test('reserve-move','bench',e.from,e.name);
  let previous;
  for(const e of plan.deploy??[]){
    // References to the current shop, new purchases and intermediate swaps
    // do not describe a character already in this bench square.
    if(typeof e.from==='number' && !plan.sell?.some(s=>s.from===e.from)){
      if(previous?.replace===e.name && typeof e.name==='string' &&
          (previous.from===e.from || !hints.bench?.[e.from-1]?.name &&
            Array.isArray(plan.buy) && plan.buy.some(b=>b?.id===previous.from && !b?.afterBench)))
        test('displaced',previous.row,previous.slot,e.name);
      else test('deploy','bench',e.from,e.name);
    }
    previous=e;
  }
  for(const e of plan.loadout??[]){
    if(!plan.deploy?.some(u=>u.row===e.row&&u.slot===e.slot)&&!plan.order)
      test('loadout',e.row,e.slot,e.name);
  }
  return conflicts;
}
