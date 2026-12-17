import { readChineseCaption } from './marker-distance-cn.mjs';

// Tiny white distance captions under a world marker. Blank, obscured or
// ambiguous captions stay unknown. Test the Latin suffix before Chinese.
// Stroke patterns are hand-drawn on a 5 x 7 grid with a separate suffix.
const ink = [
  ['01110','11011','11011','11011','11011','11011','01110'],
  ['00110','01110','00110','00110','00110','00110','00110'],
  ['01110','11011','00011','00110','01100','11000','11111'],
  ['01110','11011','00011','00110','00011','11011','01110'],
  ['00011','00111','01111','11011','11111','00011','00011'],
  ['11111','11000','11110','11011','00011','11011','01110'],
  ['01110','11000','11000','11110','11011','11011','01110'],
  ['11111','00011','00011','00110','00110','01100','01100'],
  ['01110','11011','11011','01110','11011','11011','01110'],
  ['01110','11011','11011','01111','00011','00011','01110'],
  ['0000000','0000000','1111110','1011101','1001001','1001001','1001001'],
];
const patterns = ink.map(lines => {
  const width = lines[0].length;
  const samples = [];
  for (let y=-1;y<=7;y++) {
    for (let x=-1;x<=width;x++) {
      let v=0;
      for (let j=-1;j<=1;j++) for (let i=-1;i<=1;i++) {
        if (lines[y+j]?.[x+i] === '1') v += (i ? 1 : 4)*(j ? 1 : 4);
      }
      samples.push(v/36);
    }
  }
  const mean=samples.reduce((a,b)=>a+b)/samples.length;
  const length=Math.sqrt(samples.reduce((s,v)=>s+(v-mean)**2,0));
  return samples.map(v=>(v-mean)/length);
});

function whiteness(image,x,y) {
  const {data,width,height}=image;
  const i=Math.floor(x), j=Math.floor(y);
  if (i<0 || j<0 || i+1>=width || j+1>=height) return 0;
  const at = k => Math.min(data[k], data[k+1], data[k+2]);
  const p=4*(j*width+i), q=p+width*4, u=x-i, v=y-j;
  return (1-v)*((1-u)*at(p)+u*at(p+4)) + v*((1-u)*at(q)+u*at(q+4));
}

function glyph(image,x,y,dx,dy,suffix) {
  const width=suffix ? 7 : 5;
  const values=[];
  let sum=0, sq=0, peak=0;
  for (let j=-1;j<=7;j++) for (let i=-1;i<=width;i++) {
    const v=whiteness(image,x+(i+.5)*dx,y+(j+.5)*dy);
    sum+=v; sq+=v*v;
    peak=Math.max(peak,v);
    values.push(v);
  }
  const energy=Math.sqrt(Math.max(0,sq-sum*sum/values.length));
  if (energy < 21*Math.sqrt(values.length) || peak < 122) return;
  const scores=[];
  for (let id=suffix ? 10 : 0;id<=(suffix ? 10 : 9);id++) {
    const p=patterns[id];
    let dot=0;
    for (let i=0;i<p.length;i++) dot+=p[i]*values[i];
    scores.push({id,score:dot/energy});
  }
  scores.sort((a,b)=>b.score-a.score);
  return scores;
}

export function distanceCaption(image,cx,cy,scale) {
  if (![cx,cy,scale].every(Number.isFinite) || scale < .85 || scale > 5 || cy+22*scale >= image.height) return;
  const labels=new Map();
  for (let count=1;count<=3;count++) for (const spacing of [4.7,5.1]) {
    const w=count*spacing+6.4;
    for (let dx=-1.5;dx<=1.5;dx+=.5) for (let dy=-1.5;dy<=1.5;dy+=.5) {
      const top=cy+(11.5+dy)*scale-.5, left=cx+(-w/2+dx)*scale-.5;
      const suffix=glyph(image,left+count*spacing*scale,top,.92*scale,.93*scale,true)?.[0];
      if (!suffix || suffix.score < .51) continue;
      let text='',total=suffix.score, floor=1,margin=1;
      for (let i=0;i<count;i++) {
        const scores=glyph(image,left+spacing*scale*i,top,.8*scale,.93*scale,false);
        if (!scores || scores[0].score<.43 || (count>1 && i===0 && !scores[0].id)) break;
        text+=String(scores[0].id);
        total+=scores[0].score;
        floor=Math.min(floor,scores[0].score);
        margin=Math.min(margin,scores[0].score-scores[1].score);
      }
      if (text.length!==count) continue;
      const score=total/(count+1);
      if (score>(labels.get(text)?.score ?? 0)) labels.set(text,{meters:Number(text),score,margin,floor,suffix:suffix.score});
    }
  }
  const [best,next]=[...labels.values()].sort((a,b)=>b.score-a.score);
  if (!best || best.score < .82 || best.margin < .04 || best.floor < .78 ||
      best.suffix < .74 || best.score-(next?.score ?? 0) < .012) return readChineseCaption(image,cx,cy,scale);
  return {meters:best.meters, score:Math.round(best.score*1000)/1000};
}
