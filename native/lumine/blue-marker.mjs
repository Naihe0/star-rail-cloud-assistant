// Second, local measurement at a detector proposal. The Simplified Chinese
// blue diamond has four light wings, a dark inner ring and a cyan centre.
// No scan of unrelated scenery, no learned coordinates and no stored artwork.
import { hasChineseDistanceLabel, readChineseCaption } from '../../automation/marker-distance-cn.mjs';

const offsets = (points) => points.map(([x,y]) => (y*1280+x)*4);
const rotate = (x,y) => [[x,y],[-y,x],[-x,-y],[y,-x]];
const core = offsets([[0,0],...rotate(1,0)]);
const wings = rotate(1,0).map(([x,y])=>offsets([[6*x,6*y],[7*x,7*y],[6*x+y,6*y+x],
  [6*x-y,6*y-x],[4*x+3*y,4*y+3*x],[4*x-3*y,4*y-3*x]]));
const inside = offsets([...rotate(4,0),...rotate(3,0),...rotate(2,2),...rotate(3,1),...rotate(1,3)]);
const outside = offsets([...rotate(10,0),...rotate(6,6),...rotate(5,6),...rotate(6,5)]);
const light = (a,k) => (a[k]+2*a[k+1]+a[k+2])/4;
const mean = (a,k,points) => {
  let t=0;
  for(const d of points)t+=light(a,k+d);
  return t/points.length;
};
function shape(a,x,y) {
  const k=(1280*y+x)*4;
  const centre=mean(a,k,core);
  if(centre<106)return;
  const dark=mean(a,k,inside);
  if(centre-dark<36)return;
  let cyan=0, total=0;
  for(const points of wings){
    const peak=mean(a,k,points);
    if(peak-dark<22)return;
    total+=peak;
    for(const d of points) {
      const i=k+d;
      if(a[i+1]>103 && a[i+1]-a[i]>=14 && a[i+2]-a[i]>=21)cyan++;
    }
  }
  if(cyan<15)return;
  const rim=total/4;
  const gap=rim-mean(a,k,outside);
  // Against the sky the background just outside the outline can be
  // brighter than the wings. Require a stronger interior in that case.
  const contrast=Math.min(centre,rim)-dark;
  if(gap<15 && (contrast<62 || cyan<19))return;
  return Math.round(contrast+Math.max(0,gap)*.25+cyan);
}
function rimArrow(image,x,y) {
  const side=x<256?-1:x>1024?1:0;
  if(!side)return false;
  const a=image.data;
  let light=0, tip=0;
  for(let j=-20;j<=20;j++)for(let i=12;i<=22;i++){
    if(i*i+j*j>23*23 || i*i+j*j<14*14) continue;
    const k=((y+j)*1280+x+i*side)*4;
    if(a[k]>=191 && a[k+1]>=148 && a[k]-a[k+2]>=32 && a[k+1]-a[k+2]>=15){
      light++;
      if(i*i+j*j>=17*17)tip++;
    }
  }
  return light>=10 && light<85 && tip>=3;
}

export function measureBlueMarker(image,point) {
  if (image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4 ||
      !Number.isFinite(point?.x) || !Number.isFinite(point.y) || point.x<.126 || point.x>.874 ||
      point.y<.088 || point.y>.912 || (point.x<.205 && point.y<.25)) return;
  const cx=Math.round(1280*point.x), cy=Math.round(720*point.y);
  let best;
  for(let y=cy-4;y<=cy+4;y++)for(let x=cx-4;x<=cx+4;x++){
    const strength=shape(image.data,x,y);
    if(strength>=72 && (!best||strength>best.strength))best={x,y,strength};
  }
  if(!best)return;
  const {x,y,strength}=best;
  const scale=1280/880;
  const meters=readChineseCaption(image,x,y,scale)?.meters;
  const label=meters!==undefined || hasChineseDistanceLabel(image,x,y,scale);
  return {x:x/1280,y:y/720,strength,meters,label,arrow:!label&&rimArrow(image,x,y)};
}

// A second measurement can salvage a weak box, never select between rivals.
// Only an independently legible distance may authorize a short walking step.
// Without digits, an arrow or offset label can only steer the camera.
export function blueContinuity(image, marks, {lock, prior, weakHeader=false, verifiedText=false}={}) {
  if (marks.length!==1) return;
  const [{box,score,meters:detected}]=marks;
  if (!Array.isArray(box) || box.length!==4 || !box.every(Number.isFinite) ||
      !Number.isFinite(score) || score<.15 || score>1) return;
  const x=(box[0]+box[2])/2, y=(box[1]+box[3])/2;
  const seed=lock??prior;
  if (seed && !(Math.abs(seed.x-x)<Math.min(seed.dx??.11,.11) &&
      Math.abs(seed.y-y)<Math.min(seed.dy??.085,.11))) return;
  if (weakHeader && !verifiedText && (!seed || score<.8)) return;
  const hit=measureBlueMarker(image,{x,y});
  if (!hit || hit.strength<104 || (Number.isInteger(detected) && Number.isInteger(hit.meters) &&
      hit.meters!==detected)) return;
  const distance=hit.meters??(hit.label && Number.isInteger(detected)?detected:undefined);
  if (Number.isInteger(seed?.meters) && Math.abs(distance-seed.meters)>4) return;
  const base={x:hit.x,y:hit.y,source:lock?'selected':'blue-shape',corroborated:true,
    score:Math.min(.69,hit.strength/180),searchable:false,allowStride:false};
  // The detector may miss the HUD text against a bright sky. Only a
  // separately verified task, unique diamond and matching distance at
  // the measured centre may recover it. Confirmation is still required.
  if (weakHeader && verifiedText && Number.isInteger(detected) && detected===hit.meters &&
      hit.strength>=115 && score>=(seed?.meters>=8 ? .35 : .72))
    return {...base,meters:distance,blueEvidence:'rebound'};
  if (!weakHeader && Number.isInteger(distance) && (seed||score>=.35))
    return {...base,meters:distance,blueEvidence:'caption'};
  if (Math.abs(hit.x-.5)>.07 && (hit.arrow || (hit.label && !weakHeader && (seed||score>=.35))))
    return {...base,bearingOnly:true,blueEvidence:'bearing'};
  // If hair hides a known distant caption, a small camera sweep may
  // separate it from the avatar. Require the same shape on confirmation.
  const verifiedOcclusion = !weakHeader || (verifiedText && hit.strength>=115 && score>=.35);
  if (verifiedOcclusion && seed?.meters>=8 && Math.abs(hit.x-.5)<.065 &&
      Math.abs(hit.x-seed.x)<.035 && Math.abs(hit.y-seed.y)<.04 &&
      hit.y>.24 && hit.y<.58 && !hit.arrow && score>=.22)
    return {searchable:true,blueEvidence:'occluded',probePoint:[hit.x,hit.y],allowStride:false};
}
