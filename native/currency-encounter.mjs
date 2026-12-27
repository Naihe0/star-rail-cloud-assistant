// The two Chinese 4.8 encounter cards. An encounter tier is a count of
// separated chevrons, not a color and not a prediction about the enemy.
import { inspectBattleFrame } from '../automation/battle-vision.mjs';

const centers=[444,835];
function tier(data,cx){
  const marks=[];
  for(let dx=-91;dx<=91;dx++){
    let count=0;
    for(let y=305;y<=340;y++){
      const p=4*(1280*y+cx+dx),r=data[p],g=data[p+1],b=data[p+2];
      if(b-r>42 && b-g>20 && b>130 || r-g>64 && r>140 && r-b>27)count++;
    }
    if(count<5)continue;
    const last=marks.at(-1);
    if(last && last[1]>=dx-2)last[1]=dx;
    else marks.push([dx,dx]);
  }
  if(marks.length<1 || marks.length>4 || marks.some(([l,r],i)=>r-l<26 || r-l>33 ||
      Math.abs((l+r)/2-(i-(marks.length-1)/2)*41.5)>2.5))return;
  return marks.length;
}
function bright(d,x,y,w,h){
  let n=0;
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
    const p=4*(1280*j+i);
    if(Math.min(d[p],d[p+1],d[p+2])>=202)n++;
  }
  return n/(w*h);
}
// Both rewards include a small quantity. The selected route gets a light
// overlay. Compare the pattern independently of that brightness change.
function reward(d,cx){
  const icon=[],amount=[];
  for(let y=402;y<459;y+=3)for(let x=cx-91;x<cx+82;x+=3){
    let t=0;
    for(let u=0;u<3;u++)for(let v=0;v<3;v++){
      const i=4*(1280*(y+u)+x+v);
      t+=d[i]+2*d[i+1]+d[i+2];
    }
    icon.push(t/36);
  }
  // The whole pair can slide down one pixel on entry. Preserve the
  // adjacent rows for a shared offset, never align the rewards separately.
  for(let y=440;y<454;y++)for(let x=cx-47;x<cx-40;x++){
    const p=4*(1280*y+x);
    amount.push(Math.min(d[p],d[p+1],d[p+2]));
  }
  return {icon,amount:[0,7,14].map(start=>amount.slice(start,start+84))};
}
function correlated(a,b,minimum,contrast){
  const avg=a.reduce((n,v)=>n+v,0)/a.length,mean=b.reduce((n,v)=>n+v,0)/b.length;
  let m=0,n=0,dot=0;
  for(let i=0;i<a.length;i++){
    const u=a[i]-avg,v=b[i]-mean;
    m+=u*u;n+=v*v;dot+=u*v;
  }
  return Math.min(m,n)>=contrast**2*a.length && dot>=minimum*Math.sqrt(m*n);
}

export function readEncounterRoutes(image){
  if(image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4)return;
  const view=inspectBattleFrame(image);
  if(view?.kind!=='currencyNotice' || view.phase!=='encounter')return;
  const {data:d}=image,tiers=[],rewards=[];
  let selected=-1;
  for(const [i,x] of centers.entries()){
    const n=tier(d,x);
    if(!n || bright(d,x-35,248,70,24)<.10)return;
    tiers.push(n);
    rewards.push(reward(d,x));
    const a=bright(d,x-132,248,8,201),b=bright(d,x+124,248,8,201);
    if(Math.max(a,b)<.055)continue;
    if(selected!==-1 || Math.min(a,b)<.33)return;
    selected=i;
  }
  const button=bright(d,616,591,204,18),ink=bright(d,705,595,34,10);
  if(selected===-1 ? button>.04 : button<.78 || button>.96 || ink<.23 || ink>.58)return;
  const page={selected,tiers,rewards};
  if(sameEncounterRoutes(page,page))return page;
}

export function sameEncounterRoutes(a,b){
  return !!a && !!b && a.tiers.every((v,i)=>v===b.tiers[i] &&
    correlated(a.rewards[i].icon,b.rewards[i].icon,.905,29)) &&
    [1,0,2].some(offset=>a.rewards.every((r,i)=>
      correlated(r.amount[1],b.rewards[i].amount[offset],offset===1 ? .88 : .92,55)));
}
