// Both altitude buttons must still show their respective mouse highlight.
// Deliberately sample the glyph interiors, not the translucent surroundings.
import { edgeMatch, matchingTaskText } from './route-hud.mjs';

const valid = im => im?.width===1280 && im.height===720 && im.data?.length===1280*720*4;
function controls(image) {
  const a = image.data;
  for (const [x,side] of [[1031,1],[1112,-1]]) {
    let lit=0, dark=0;
    for(let y=601;y<=604;y++) for(let i=3;i<=5;i++) {
      const left = 4*(y*1280+x+i), right = left+16;
      const hi = side===1 ? left : right, lo = side===1 ? right : left;
      if(a[hi]>=171 && a[hi+1]>=146 && a[hi]-a[hi+2]>20) lit++;
      if(a[lo]<85 && a[lo+1]<85 && a[lo+2]<85) dark++;
    }
    if(lit<6 || dark<7) return false;
  }
  return true;
}
export function flightHudMatches(image,reference) {
  if (!valid(image)||!valid(reference)||!controls(image)||!controls(reference)) return false;
  const parts=[[992,620,35,32],[1074,620,35,32],[1000,666,21,13],[1081,666,22,13],
    [1031,599,12,18],[1112,599,13,18]];
  return parts.every((box,i)=>edgeMatch(image,reference,...box)>=(i<2 ? .90 : .80));
}

// Check this independently of the edge scores: a loading overlay preserves
// edge correlation, but it darkens the solid white centre of the arrow.
export function flightSceneMatches(image, reference) {
  if (!valid(image) || !valid(reference)) return false;
  let white = 0;
  for (let y=617;y<655;y++) for (let x=989;x<1033;x++) {
    const i = 4*(1280*y+x);
    if (Math.min(image.data[i],image.data[i+1],image.data[i+2])>195) white++;
  }
  return white >= 134 && edgeMatch(image,reference,20,695,81,13)>=.82 &&
    edgeMatch(image,reference,9,32,32,33)>=.72;
}

export function flightObjectiveMatches(image, reference) {
  const task = edgeMatch(image,reference,51,212,151,20);
  return edgeMatch(image,reference,52,185,113,20)>=.79 &&
    (task>.75 || (task>.69 && matchingTaskText(image,reference)));
}

// Optional one-shot interaction. The independently reviewed sample must show
// this exact free pickup, the same account and the same objective.
export function flightPickupMatches(image, pickup) {
  return flightSceneMatches(image,pickup) && flightHudMatches(image,pickup) &&
    [[52,185,113,20,.79],[51,212,154,20,.77],[727,402,14,17,.94],
      [765,393,40,29,.93],[808,392,185,30,.94],[809,397,34,22,.95],
      [20,695,81,13,.85]].every(([x,y,w,h,t])=>edgeMatch(image,pickup,x,y,w,h)>t);
}
