// Read only the enclosed loot tray of an explicitly closed Currency Wars
// store. Centres use 1280x720 content coordinates, not desktop coordinates.
const directions=Array.from({length:20},(_,i)=>[Math.cos(i*Math.PI/10),Math.sin(i*Math.PI/10)]);
const close=(a,b)=>a.tone===b.tone && Math.hypot(a.x-b.x,a.y-b.y)<8;
const tones=[['gold',29],['blue',22],['silver',13]];

export function readCurrencyDrops(image,page) {
  if(page?.kind!=='preparation' || page.family!=='currency' || page.shopOpen!==false) return;
  const {data,width,height}=image;
  const scale=Math.min(width/1280,height/720);
  if(scale<.67 || data.length!==width*height*4) return;
  const left=(width-1280*scale)/2,top=(height-720*scale)/2;
  const off=(x,y)=>(Math.floor(top+y*scale)*width+Math.floor(left+x*scale))*4;
  const green=(x,y)=>data[off(x,y)+1];
  const colour=(x,y,t)=>{
    const i=off(x,y),r=data[i],g=data[i+1],b=data[i+2];
    if(t==='gold')return r>163 && g>98 && r-b>64 && r>g-5;
    if(t==='blue')return b>200 && g>81 && b-r>51 && b-g>28;
    return r>102 && g>102 && b>120 && Math.abs(r-g)<36 && Math.abs(r-b)<63;
  };
  const peaks=[];
  for(const [tone,r] of tones) {
    for(let y=109;y<=286;y+=3)for(let x=860;x<=1073;x+=3){
      if(!colour(x,y,tone))continue;
      let fill=0,edge=0,contrast=0;
      for(const [dx,dy] of directions){
        if(colour(x+dx*r*.54,y+dy*r*.54,tone))fill++;
        const ring=Math.max(...[-2,0,2].map(d=>green(x+dx*(r+d),y+dy*(r+d))));
        const diff=ring-green(x+dx*(r+5),y+dy*(r+5));
        if(diff>43 && ring>128)edge++;
        contrast+=Math.max(-50,diff);
      }
      if(fill>=14 && edge>=13 && contrast>=1120)peaks.push({x,y,tone,r,score:edge*120+contrast+fill*30});
    }
  }
  const found=[];
  for(const hit of peaks.sort((a,b)=>b.score-a.score)){
    if(!found.some(p=>Math.hypot(p.x-hit.x,p.y-hit.y)<(hit.r+p.r)*.80))found.push(hit);
  }
  const drops=found.map(({x,y,tone})=>({x,y,tone})).sort((a,b)=>a.x-b.x||a.y-b.y);
  let unusual=0,plain=0;
  for(let y=110;y<290;y+=6)for(let x=856;x<1074;x+=6){
    if(found.some(p=>Math.hypot(p.x-x,p.y-y)<p.r+5))continue;
    const i=off(x,y),r=data[i],g=data[i+1],b=data[i+2];
    if(g>104 && (b>130 || r>150))unusual++;
    if(b-r>47 && b-g>54 && r>25 && r<120 && g>15 && g<115)plain++;
  }
  if(drops.length>12 || plain<360)return;
  return {readOnly:true,drops,clear:!drops.length && unusual<=9};
}

const sameDrops=(a,b)=>a.length===b.length && a.every(x=>b.some(y=>close(x,y)));
const sameBoard=(a,b)=>a?.slots?.front===b?.slots?.front && a?.slots?.back===b?.slots?.back &&
  a?.slots?.bench===b?.slots?.bench && a?.alternate===b?.alternate;
const currency=v=>v?.kind==='preparation' && v.family==='currency' && typeof v.shopOpen==='boolean' &&
  v.slots?.readOnly===true && /^[+.?]{9}$/.test(v.slots.bench);

// Gather before the decision. A full bench, new choices and changed controls
// always stop this stage. There is no default sale or implicit box selection.
export function createCurrencyGather(plan) {
  const {before}=plan;
  if(!currency(before) || !['4.7','4.8'].includes(plan.version) ||
     plan.season!=='Voyage Into the Canvas' || !['standard','overclock'].includes(plan.runMode) ||
     plan.collect!==true || plan.startBattle || plan.pendingChoice!==false ||
     ['order','buy','sell','search','deploy','box','equip','levelTo','maxXp','xpBuys','refresh','lock'].some(k=>plan[k]!==undefined))
    throw new TypeError('先确认掉落页，收取奖励与购买计划分开。');
  let pending,prior,last=-1,stopped,count=0,collected=0,initial=true;
  return function check(v,at) {
    if(stopped)return stopped;
    const result=(mode,reason,extra)=>({mode,reason,readOnly:true,count,collected,spent:0,xp:0,rolls:0,retries:0,...extra});
    const end=reason=>stopped=result('review',reason);
    const wait=reason=>result('wait',reason);
    const emit=(kind,more={})=>{
      prior=undefined;
      pending={kind,at,view:v,...more};
      return result('candidate','gather',{kind,...more});
    };
    if(!Number.isSafeInteger(at)||at<=last)return end('old-frame');
    last=at;
    if(pending && at-pending.at>5500)return end('missing-receipt');
    if(v?.family==='currency' && v.kind==='currencyBox' && pending?.kind==='box'){
      count++;
      return end('choose-box-item');
    }
    if(!currency(v) || v.alternate!==before.alternate || v.pendingChoice || v.quickEquip)return end('check-screen');
    const tray=v.rewards;
    if(!v.shopOpen && (!tray?.readOnly || !Array.isArray(tray.drops)))return end('check-drops');
    const drops=tray?.drops??[];
    if(drops.some(d=>!Number.isInteger(d.x)||!Number.isInteger(d.y)||d.x<860||d.x>1073||d.y<109||d.y>286 ||
        !tones.some(([k])=>k===d.tone)))return end('check-drops');
    const key=JSON.stringify([v.shopOpen,v.shop?.coins??v.boardCoins,v.slots,v.benchItems,tray?.clear,
      v.shop?.offers,v.shop?.unresolved,v.shop?.soldOut]);
    const stable=prior && at-prior.at<=1800 && prior.key===key && sameDrops(prior.drops,drops);
    prior={key,drops,at};
    if(!stable)return wait('confirm');
    if(initial && (!sameBoard(before,v)||before.shopOpen!==v.shopOpen))return end('different-board');
    initial=false;
    if(pending) {
      if(pending.kind==='box')return wait('box');
      if(pending.kind==='drop'){
        if(v.shopOpen)return end('check-store');
        if(drops.some(d=>close(d,pending.drop)))return wait('drop');
        if(drops.length>=pending.view.rewards.drops.length || !drops.length && !tray.clear)return wait('changing');
        if(!drops.every(d=>pending.view.rewards.drops.some(old=>close(old,d))))return end('check-drops');
        collected++;
      } else {
        if(v.shopOpen!==(pending.kind==='show'))return wait('store');
        if(!sameBoard(pending.view,v))return end('changed-board');
        if(pending.kind==='show'){count++;return end('plan-turn');}
      }
      count++;
      pending=undefined;
    }
    if(v.shopOpen)return emit('hide');
    const box=v.benchItems?.find(x=>['basic-weapon-box','equipment-box'].includes(x.kind));
    // Leave all purchasing decisions until the whole tray is clear. When
    // full, a known box can make room without sacrificing a character.
    if(drops.length && v.slots.bench.includes('.')) {
      if(collected>=12)return end('check-drops');
      return emit('drop',{drop:drops[0]});
    }
    if(box)return emit('box',{source:box.slot});
    if(drops.length)return end('free-bench');
    if(!tray.clear)return end('check-drops');
    if(v.alternate)return end('pending-choice');
    return emit('show');
  };
}
