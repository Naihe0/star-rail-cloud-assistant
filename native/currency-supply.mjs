// The 4.8 standard supply stop offers one of five character/item bundles.
// A selection lights up the bottom half before the item is visible again.
// Only a stable, readable bundle can be used for the second click.
import { inspectBattleFrame } from '../automation/battle-vision.mjs';

const centers=[167,404,640,876,1112];
export const supplyCenter=index=>centers[index];
function fraction(d,x,y,w,h,min=192){
  let n=0;
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
    const p=4*(1280*j+i);
    if(Math.min(d[p],d[p+1],d[p+2])>min)n++;
  }
  return n/(w*h);
}

export function readSupplyChoice(image){
  if(image?.width!==1280 || image.height!==720 ||
      inspectBattleFrame(image)?.phase!=='supply')return;
  const d=image.data;
  let selected=-1,flash=false;
  for(const [index,x]of centers.entries()){
    const left=fraction(d,x-113,246,7,244),right=fraction(d,x+106,246,7,244);
    const rim=fraction(d,x-67,190,134,8),check=fraction(d,x-10,510,20,22);
    if(left<.05 && right<.05 && rim<.09 && check<.07)continue;
    if(selected!==-1 || left<.39 || right<.39 || rim<.27 || check<.58 || check>.94)return;
    selected=index;
    flash=fraction(d,x-60,402,120,14)>.10;
  }
  // The counter changes from 0/1 to 1/1. Its right edge shifts by one pixel.
  const used=fraction(d,1136,611,10,12,126),limit=fraction(d,1153,611,7,12,126);
  const stem=fraction(d,1156,614,2,8,126),button=fraction(d,1017,646,210,18);
  if(selected===-1){
    if(used<.24 || used>.36 || limit<.21 || limit>.31 || stem<.85 || button>.03)return;
  }else if(used<.07 || used>.17 || limit<.12 || limit>.23 || stem<.39 || stem>.65 ||
      button<.72 || button>.93 || fraction(d,1103,649,12,14)>.25)return;
  return {selected,flash};
}

// Compare structure as well as colour. The entrance eases all five bundles
// down together. The selected bundle alone can acquire a light tint.
function aligned(a,b,x,y,w,h,dy,min,light,colour){
  let sa=0,sb=0,aa=0,bb=0,ab=0,uv=0;
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
    const p=4*(1280*j+i),q=p+5120*dy;
    const l=(a[p]+2*a[p+1]+a[p+2])/4,r=(b[q]+2*b[q+1]+b[q+2])/4;
    sa+=l;sb+=r;aa+=l*l;bb+=r*r;ab+=l*r;
    const g=a[p+1]-b[q+1];
    uv+=Math.abs(a[p]-b[q]-g)+Math.abs(a[p+2]-b[q+2]-g);
  }
  const n=w*h,u=aa-sa*sa/n,v=bb-sb*sb/n;
  return u>144*n && v>144*n && v>.55*u && v<1.65*u &&
    Math.abs(sa-sb)<=light*n && uv<=2*colour*n && ab-sa*sb/n>=min*Math.sqrt(u*v);
}

// Only for the first unselected review. Require a common motion across
// the entire shelf, then compare the next frame to its settled twin.
export function arrivingSupplyChoices(reference,image){
  const a=reference.data,b=image.data;
  const pair=(x,y,w,h,...limits)=>[2,1].some(dy=>aligned(a,b,x,y,w,h,dy,...limits));
  return centers.every(x=>aligned(a,b,x-68,212,136,71,2,.95,5,12) &&
    pair(x-80,364,147,25,.82,5,9) && pair(x-92,444,46,44,.89,13,16));
}

export function sameSupplyChoices(reference,image,selected){
  const a=reference.data,b=image.data;
  // Selection brightens the label and item, while unselected items can
  // still sparkle. Check all five portraits, names and icons in place.
  return centers.every((x,i)=>i===selected
    ? aligned(a,b,x-68,212,136,71,0,.98,12,7) &&
      aligned(a,b,x-80,364,147,25,0,.92,36,18) &&
      aligned(a,b,x-92,444,46,44,0,.98,62,18)
    : aligned(a,b,x-68,212,136,71,0,.995,5,4) &&
      aligned(a,b,x-80,364,147,25,0,.99,5,7) &&
      aligned(a,b,x-92,444,46,44,0,.98,5,10));
}
