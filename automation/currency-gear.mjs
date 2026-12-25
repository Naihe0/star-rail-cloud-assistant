// Only equipment already tracked in-game is eligible for this shortcut.
// The check is bound to this observer. JSON, OCR and a copied recommendation
// cannot recreate the evidence. Sample the icons, never names or the UID.
const tracked=new WeakMap(), boards=new WeakMap();
function sample({data,stride,left,top,scale},x,y,width) {
  const rgb=[];
  for(let j=0;j<6;j++)for(let i=0;i<6;i++) {
    let r=0,g=0,b=0;
    for(const u of [.15,.5,.85])for(const v of [.15,.5,.85]) {
      const p=Math.floor(top+(y+((j+u)/6-.5)*width)*scale)*stride+
        4*Math.floor(left+(x+((i+v)/6-.5)*width)*scale);
      r+=data[p];g+=data[p+1];b+=data[p+2];
    }
    rgb.push(r/9,g/9,b/9);
  }
  return rgb;
}
const distance=(a,b)=>a.reduce((total,v,i)=>total+Math.abs(v-b[i]),0)/a.length;
function match(patch,canvas,x,y,s,d=2) {
  let score=Infinity;
  for(const u of [-d,0,d])for(const v of [-d,0,d]) {
    score=Math.min(score,distance(patch,sample(canvas,x+u,y+v,s)));
  }
  return score;
}

// Called only after the fixed Equipment Tracking title, first recommendation
// and active Cancel button have been independently recognized.
export function captureCurrencyTracking(canvas) {
  const handle=Object.freeze({readOnly:true,row:1});
  tracked.set(handle,{portrait:sample(canvas,285,206,26),
    items:[327,356,385].map(x=>sample(canvas,x,215,20))});
  return handle;
}

export function bindCurrencyGearBoard(slots,canvas) {
  // Keep the frame alive only as long as this observation is being inspected.
  boards.set(slots,{...canvas,data:new WeakRef(canvas.data)});
}

export const knownCurrencyTracking=handle=>tracked.has(handle);

export function checkTrackedGear(slots,step,offered) {
  const plan=tracked.get(step.tracking), frame=boards.get(slots);
  const data=frame?.data.deref();
  const item=plan?.items[step.item-1];
  if (!data || !item || slots[step.row]?.[step.slot-1]!=='+') return 'review';
  const board={...frame,data};
  const units=[];
  for(const row of ['front','back'])for(let i=0;i<slots[row].length;i++){
    if(slots[row][i]!=='+') continue;
    const x=(row==='front'?343.1:278.5)+64.6*i;
    const y=row==='front'?186:305;
    units.push({row,slot:i+1,x,y,score:match(plan.portrait,board,x,y,36)});
  }
  units.sort((a,b)=>a.score-b.score);
  const best=units[0];
  if (best.row!==step.row || best.slot!==step.slot || best.score>22 ||
      units[1] && units[1].score-best.score<4) return 'review';
  if (offered) {
    const target=match(plan.portrait,board,810,89,18,1);
    const incoming=sample(board,764,89,24);
    const cost=distance(item,incoming);
    if (target>22 || cost>22 || plan.items.some((other,i)=>i!==step.item-1 &&
        distance(other,incoming)<cost+8)) return 'review';
  }
  // One badge is centered, two are at +/- 10, three at +/- 20 and 0.
  // Review any pre-existing matching icon or unresolved replacement.
  const count=step.equipped+(offered?0:1);
  const baseX=440+(best.x-440)*1.02;
  const scores=Array.from({length:count},(_,i)=>{
    const x=baseX+20*(i-(count-1)/2);
    return Math.min(...[-4,-2,0,2].map(lift=>match(item,board,x,best.y+37+lift,13,1)));
  });
  if (offered) return scores.every(score=>score>30)?'offered':'review';
  return scores.filter(score=>score<=30).length===1?'equipped':'review';
}
