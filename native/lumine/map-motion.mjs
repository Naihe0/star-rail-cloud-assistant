// Relative scroll of the minimap, not a world coordinate or a path.
// Sample distributed gradients in an annulus, excluding the player arrow,
// the rotating outer ring, HUD labels and the edge of the viewport.
const w=128, centre=64, points=[];
for(let y=-42;y<=42;y+=3)for(let x=-42;x<=42;x+=3){
  const d=x*x+y*y;
  if(d<22**2 || d>42**2)continue;
  points.push((centre+y)*w+centre+x);
}
const clipped=n=>Math.max(-42,Math.min(42,n));
export function mapTexture(image){
  if(image?.width!==1280||image.height!==720||image.data?.length!==1280*720*4)return;
  const a=image.data, patch=new Int8Array(2*w*w);
  for(let y=9;y<119;y++)for(let x=9;x<119;x++){
    const k=((y+101-centre)*1280+x+93-centre)*4;
    patch[y*w+x]=clipped(a[k+4]-a[k-4]);
    patch[y*w+x+w*w]=clipped(a[k+5120]-a[k-5120]);
  }
  return patch;
}

export function mapScroll(a,b){
  if(!(a instanceof Int8Array) || !(b instanceof Int8Array) ||
      a.length!==2*w*w || b.length!==a.length)return;
  let energy=0,rich=0;
  for(const i of points){
    const p=a[i]**2+a[i+w*w]**2;
    if(p>225)rich++;
    energy+=p;
  }
  if(rich<32 || energy<32000)return;
  const scores=[];
  let top;
  for(let y=-8;y<=8;y++)for(let x=-8;x<=8;x++){
    const d=x+y*w;
    let dot=0,norm=0;
    for(const i of points){
      const j=i+d, u=b[j],v=b[j+w*w];
      dot+=a[i]*u+a[i+w*w]*v;
      norm+=u*u+v*v;
    }
    if(norm<32000)continue;
    // The map shifts opposite to the player.
    const item={x:-x||0,y:-y||0,score:dot/Math.sqrt(energy*norm)};
    scores.push(item);
    if(!top||top.score<item.score)top=item;
  }
  if(!top||top.score<.66 || scores.some(t=>t.score>top.score-.08 &&
    Math.hypot(t.x-top.x,t.y-top.y)>2))return;
  return {...top,score:+top.score.toFixed(3)};
}

// A rotating camera or a translated background is not proof of movement
// towards the objective. This evidence never changes the best distance.
export function motionEvidence(shift, key, heading){
  if(!shift || !Number.isFinite(shift.score) || shift.score<.66 || shift.score>1 ||
      !Number.isInteger(shift.x) || !Number.isInteger(shift.y) ||
      Math.max(Math.abs(shift.x),Math.abs(shift.y))>8 || !['A','D','W','S'].includes(key))return;
  const n=Math.hypot(shift.x,shift.y);
  if(n===0 && shift.score>=.86)return 'still';
  if(!Number.isFinite(heading)||n<1.8)return;
  const angle=(heading+({A:-90,D:90,S:180,W:0})[key])*Math.PI/180;
  const along=shift.x*Math.cos(angle)+shift.y*Math.sin(angle);
  if(along/n>.78)return 'moving';
}
