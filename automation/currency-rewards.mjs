import { fourthBlueInventoryTile, hasFifthPrivilege, hasFourthAhaWrench, hasFourthPrivilege, hasFourthToken, projectorSlot } from './currency-gear.mjs';
import { sameSkippedOffer } from './currency-placement.mjs';
// Read only the enclosed loot tray of an explicitly closed Currency Wars
// store. Centres use 1280x720 content coordinates, not desktop coordinates.
const directions=Array.from({length:20},(_,i)=>[Math.cos(i*Math.PI/10),Math.sin(i*Math.PI/10)]);
const close=(a,b)=>a.tone===b.tone && Math.hypot(a.x-b.x,a.y-b.y)<8;
const tones=[['gold',29],['blue',22],['silver',13]];

// A large prismatic orb has three distinct bands. Its upper rim is
// dark, so a bright centre or a silver-disc match alone is insufficient.
// Only examine a single unexplained patch well inside the closed tray.
function prismaticDrop(data){
  const p=(x,y)=>4*(y*1280+x);
  let best;
  for(let y=151;y<=247;y+=2)for(let x=897;x<=1031;x+=2){
    if(data[p(x,y+31)+1]<226 || data[p(x,y-30)+1]>93)continue;
    let bands=0;
    for(const dx of [-12,-6,0,6,12]){
      const a=p(x+dx,y-31),b=p(x+dx,y+7),c=p(x+dx,y+31);
      if(data[a]>=73 && data[a+1]<106 && data[a+2]>157 && data[a+2]-data[a+1]>87 &&
          data[b+1]>159 && data[b+2]>208 && data[b+2]-data[b]>53 &&
          data[c]>161 && data[c+1]>220 && data[c+2]>175)bands++;
    }
    if(bands<4)continue;
    let edge=0,contrast=0;
    for(const [dx,dy] of directions){
      const g=r=>data[p(x+Math.round(dx*r),y+Math.round(dy*r))+1];
      const diff=Math.max(g(36),g(38))-g(43);
      if(diff>56)edge++;
      contrast+=Math.max(-50,diff);
    }
    if(edge<13 || contrast<1500)continue;
    if(best && Math.hypot(x-best.x,y-best.y)>=8)return;
    if(!best || contrast>best.contrast)best={x,y,contrast};
  }
  if(best)return {x:best.x,y:best.y,tone:'prismatic'};
}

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
      if(fill>=14 && edge>=13 && contrast>=1120)
        peaks.push({x,y,tone,r,score:edge*120+contrast+fill*30,distinct:edge>=15 && contrast>=1500 && fill>=16});
    }
  }
  const wrench=page.language==='zh' && !page.alternate && !page.pendingChoice && hasFourthAhaWrench(image);
  const found=[];
  for(const hit of peaks.sort((a,b)=>b.score-a.score)){
    if(wrench && hit.tone==='silver' && hit.x>=1067 && Math.abs(hit.y-121)<=6)continue;
    // A small silver orb can peek out from behind a blue one. Suppressing
    // its independently visible rim makes the count stay flat on pickup.
    // Keep both only when each centre is outside the other disc by at
    // least one sampling step. Both still need the full checks above.
    if(!found.some(p=>{
      const pair=p.tone==='blue' && hit.tone==='silver' || p.tone==='silver' && hit.tone==='blue';
      // Two overlapping blue discs may be just ten 3px samples apart.
      // Require strong independent contours on BOTH before retaining
      // this closest pair. A weaker match keeps the wider suppression.
      if(p.tone==='blue' && hit.tone==='blue' && p.distinct && hit.distinct)
        return Math.hypot(p.x-hit.x,p.y-hit.y)<30;
      const min=pair ? Math.max(hit.r,p.r)+3 :
        (hit.r+p.r)*(p.tone==='blue' && hit.tone==='blue' ? .70 : .80);
      return Math.hypot(p.x-hit.x,p.y-hit.y)<min;
    }))found.push(hit);
  }
  const drops=found.map(({x,y,tone})=>({x,y,tone})).sort((a,b)=>a.x-b.x||a.y-b.y);
  let unusual=0,plain=0,corner=0,lowerCorner=0,fifth=0;
  for(let y=110;y<290;y+=6)for(let x=856;x<1074;x+=6){
    if(wrench && x>=1052 && y<=150)continue;
    if(found.some(p=>Math.hypot(p.x-x,p.y-y)<p.r+5))continue;
    const i=off(x,y),r=data[i],g=data[i+1],b=data[i+2];
    if(g>104 && (b>130 || r>150)){
      unusual++;
      if(x>=1052 && y<=134)corner++;
      if(x>=1052 && y<=150)lowerCorner++;
      if(x>=1002 && y<=150)fifth++;
    }
    if(b-r>47 && b-g>54 && r>25 && r<120 && g>15 && g<115)plain++;
  }
  if(drops.length>12 || plain<360)return;
  if(!drops.length && unusual>=85 && unusual<=165 && width===1280 && height===720 &&
      page.language==='zh' && !page.alternate && !page.pendingChoice){
    const orb=prismaticDrop(data);
    if(orb)drops.push(orb);
  }
  // The tracker shifts the inventory 16 px down on some boards. Exclude
  // only the overlap at the independently matched fourth tile. A genuine
  // orb always wins. The item-use workflow still verifies its own layout.
  if(!drops.length && unusual>9 && unusual-fifth<=9 && fifth>lowerCorner && hasFifthPrivilege(image))
    unusual-=fifth;
  else if(!drops.length && unusual>9 && unusual-lowerCorner<=9){
    const high=projectorSlot(image);
    if(high===4)unusual-=corner;
    else if(high===0 && (hasFourthToken(image) || hasFourthToken(image,'幻造·主角光环') ||
            hasFourthPrivilege(image) || fourthBlueInventoryTile(image) ||
        lowerCorner>corner && projectorSlot(image,undefined,125)===4))
      unusual-=lowerCorner;
  }
  return {readOnly:true,drops,clear:!drops.length && unusual<=9};
}

const sameDrops=(a,b)=>a.length===b.length && a.every(x=>b.some(y=>close(x,y)));
const sameBoard=(a,b)=>a?.slots?.front===b?.slots?.front && a?.slots?.back===b?.slots?.back &&
  a?.slots?.bench===b?.slots?.bench && a?.alternate===b?.alternate;
const currency=v=>v?.kind==='preparation' && v.family==='currency' && typeof v.shopOpen==='boolean' &&
  v.slots?.readOnly===true && /^[+.?]{9}$/.test(v.slots.bench);

function trackedShelf(v){
  const s=v?.shop;
  return v?.shopOpen===true && v.quickEquip?.overShop===true &&
    s?.readOnly===true && s.language==='zh' && s.unresolved?.length===1 && s.unresolved[0]==='s5' &&
    Number.isSafeInteger(s.coins) && s.coins>=0 &&
    Array.isArray(s.offers) && Array.isArray(s.soldOut) &&
    [...s.offers.map(o=>o.id),...s.soldOut].sort().join(',')==='s1,s2,s3,s4';
}

export function dismissibleTracking(v) {
  return currency(v) && !v.alternate && !v.pendingChoice &&
    !v.placement?.warnings?.length && !v.assist && v.quickEquip?.readOnly===true &&
    !v.ui?.covered && v.quickEquip.canDismiss===true && v.level?.readOnly===true &&
    (v.quickEquip.rows===undefined || v.quickEquip.rows===2 && v.shopOpen===false) &&
    Number.isSafeInteger(v.level.capacity) && (trackedShelf(v) ||
      !v.shopOpen && !v.quickEquip.overShop && v.language==='zh' &&
      v.rewards?.readOnly===true && Number.isSafeInteger(v.boardCoins)) &&
    /^[+.]{4}$/.test(v.slots.front) && /^[+.]{6}$/.test(v.slots.back) && /^[+.]{9}$/.test(v.slots.bench);
}

// Opening the shop ends this plan. When every shelf slot, the exact
// balance and the unchanged field agree, hand the board to the reviewer.
// A subsequent purchase still needs its own fresh plan and fresh frames.
function completeShopReturn(pending,v,at) {
  if(pending?.kind!=='show' || !v.shopOpen || at-pending.at>1800 ||
      !v.shop?.readOnly || !v.shop.complete || v.shop.unresolved?.length ||
      v.placement?.warnings?.length || v.alternate || !sameBoard(pending.view,v) ||
      !Number.isSafeInteger(v.shop.coins) || v.shop.coins<0 || v.shop.coins!==pending.view.boardCoins ||
      !/^[+.]{9}$/.test(v.slots.bench) || !/^[+.]{4}$/.test(v.slots.front) ||
      !/^[+.]{6}$/.test(v.slots.back) ||
      JSON.stringify(v.benchItems)!==JSON.stringify(pending.view.benchItems))return false;
  const ids=[...(v.shop.offers??[]).map(o=>o.id),...(v.shop.soldOut??[])];
  return ids.length===5 && ids.sort().join(',')==='s1,s2,s3,s4,s5';
}

// A unit from an orb may arrive after Show. Require a full, stable shelf,
// the same balance and field, and exactly one newly occupied seat. The
// result goes to a new decision, never to an old shopping plan.
function deliveredSeat(pending,v,at) {
  const before=pending.view,old=before.slots.bench,next=v.slots.bench;
  if(pending.kind!=='show' || !v.shopOpen || !before.rewards?.clear ||
      !/^[+.]{9}$/.test(old) || !/^[+.]{9}$/.test(next) ||
      v.level?.capacity!==before.level?.capacity || v.quickEquip || v.assist || v.ui?.covered ||
      v.benchItems?.length || before.benchItems?.length)return;
  const i=old.indexOf('.');
  if(i<0 || next!==old.slice(0,i)+'+'+old.slice(i+1))return;
  if(completeShopReturn(pending,{...v,slots:{...v.slots,bench:old}},at))return i+1;
}

// A prismatic reward may fill both the tray corner and the bench. The
// newly delivered box proves pickup, never that the entire tray is clear.
function deliveredBox(pending,v){
  const a=pending.view,i=a.slots.bench.indexOf('.');
  return pending.drop.tone==='prismatic' && a.rewards.drops.length===1 &&
    i>=0 && /^[+.]{9}$/.test(a.slots.bench) && !a.benchItems?.length &&
    v.benchItems?.length===1 && v.benchItems[0].kind==='equipment-box' &&
    v.benchItems[0].slot===i+1 && v.slots.bench===a.slots.bench.replace('.','+') &&
    a.slots.front===v.slots.front && a.slots.back===v.slots.back &&
    Number.isInteger(a.boardCoins) && v.boardCoins===a.boardCoins &&
    a.level?.readOnly && v.level?.readOnly && a.level.capacity===v.level.capacity &&
    !v.alternate && !v.quickEquip && !v.assist && !v.ui?.covered && !v.placement?.warnings?.length;
}

// The sliding shelf can paint a portrait over a vacant position for
// consecutive frames. Only observe while the visible count is impossible
// or one of the previously verified rows is temporarily unreadable.
function shelfOccludesField(pending,v) {
  const base=pending.view,s=v.slots;
  if(!Number.isInteger(base.slots.deployed) || !Number.isInteger(base.level?.capacity) ||
      !base.level.readOnly || !v.shop?.readOnly || v.shop.coins!==base.boardCoins ||
      v.placement?.warnings?.length || s.bench!==base.slots.bench ||
      JSON.stringify(v.benchItems)!==JSON.stringify(base.benchItems))return false;
  if(!v.level && s.deployed>base.level.capacity)return true;
  return s.deployed===null && (s.front+s.back).includes('?') &&
    ['front','back'].every(row=>s[row]?.length===base.slots[row]?.length &&
      [...s[row]].every((c,i)=>c==='?' || c===base.slots[row][i]));
}

// The other orbs were already present on the two frames that authorized
// the first pick. A precise one-orb subtraction acknowledges that pick.
// Don't wait for an unrelated coin counter to stop animating. No shortcut
// when space is tight, a box appeared, or before a non-orb gesture.
function nextOrb(pending,v,drops,at) {
  if(pending?.kind!=='drop' || v.shopOpen || !drops.length || at-pending.at>1800 ||
      v.placement?.warnings?.length || !sameBoard(pending.view,v) ||
      !/^[+.]{9}$/.test(v.slots.bench) || !/\..*\./.test(v.slots.bench) ||
      JSON.stringify(v.benchItems)!==JSON.stringify(pending.view.benchItems))return false;
  const original=pending.view.rewards.drops;
  if(drops.length!==original.length-1 || drops.some(d=>close(d,pending.drop)))return false;
  const rest=original.filter(d=>!close(d,pending.drop));
  return sameDrops(rest,drops) && sameDrops(drops,rest);
}

// On return the first board may still be covered by the payout, or the
// store may open and an investment may add a unit. Only the field that
// actually entered the preceding fight can anchor this free gather.
// A special card may occupy the fifth slot on a new board. Compare the
// two live crops directly, without resolving the offer, buying or rolling.
// Only closing the shelf to inspect the tray can follow this check.
function stableFifthSlot(plan,v,prior,at) {
  const s=v.shop;
  return plan.version==='4.8' && plan.runMode==='standard' && v.shopOpen===true &&
    !v.assist && !v.ui?.covered && !v.quickEquip && s?.language==='zh' && s.readOnly===true &&
    s.complete===false && Number.isSafeInteger(s.coins) && s.coins>=0 &&
    s.unresolved?.length===1 && s.unresolved[0]==='s5' && s.soldOut?.length===0 &&
    s.offers?.length===4 && s.offers.every((o,i)=>o?.id==='s'+(i+1)) &&
    prior && at-prior.at<=1800 && sameSkippedOffer(prior.slots,v.slots,'s5');
}

function returnedToField(formation,v,stableFifth) {
  const {slots:s,level:l}=formation;
  const t=v.slots;
  return !!s && s.readOnly && t.front===s.front && t.back===s.back &&
    /^[+.]{4}$/.test(t.front) && /^[+.]{6}$/.test(t.back) && /^[+.]{9}$/.test(t.bench) &&
    s.deployed===l?.capacity && s.deployed===t.deployed && !v.placement?.warnings?.length &&
    v.level?.readOnly===true && Number.isInteger(v.level.capacity) &&
    v.level.capacity>=l.capacity && v.level.capacity<=10 && !v.alternate &&
    [...s.bench].every((ch,i)=>ch==='.' || ch==='+' && t.bench[i]==='+') &&
    (!v.shopOpen || v.shop?.readOnly && v.shop.complete || stableFifth);
}

// Gather before the decision. A full bench, new choices and changed controls
// always stop this stage. There is no default sale or implicit box selection.
export function createCurrencyGather(plan,formation) {
  const {before}=plan;
  if(!currency(before) || before.alternate==='tea-break' || !['4.7','4.8'].includes(plan.version) ||
     plan.season!=='Voyage Into the Canvas' || !['standard','overclock'].includes(plan.runMode) ||
     plan.collect!==true || plan.startBattle || plan.pendingChoice!==false ||
     ['order','buy','sell','search','deploy','box','equip','levelTo','maxXp','xpBuys','refresh','lock'].some(k=>plan[k]!==undefined))
    throw new TypeError('先确认掉落页，收取奖励与购买计划分开。');
  let pending,prior,last=-1,stopped,count=0,collected=0,initial=true,returnAt,exposedAt,shelfPrompt,closedPrompt=false;
  let incomplete;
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
    if(!currency(v) || v.alternate!==before.alternate || v.pendingChoice)return end('check-screen');
    // The recommendation can appear as the store reopens, after the
    // last orb has already been verified. Cancel only this overlay, once.
    // In this layout Cancel also folds the store. Re-read the whole tray
    // from a closed board before showing the offers for a new decision.
    if(pending?.kind==='dismiss-tracking'){
      if(v.quickEquip || v.shopOpen)
        return at-pending.at<1600 ? wait('tracking-closing') : end('check-tracking');
      if(!sameBoard(pending.view,v) || v.boardCoins!==pending.view.shop.coins ||
          v.level?.capacity!==pending.view.level.capacity || !v.rewards?.readOnly ||
          v.placement?.warnings?.length || v.assist || v.ui?.covered ||
          JSON.stringify(v.benchItems)!==JSON.stringify(pending.view.benchItems))return end('check-tracking');
      pending.kind='hide';
    }
    if(v.quickEquip?.overShop===true && v.shopOpen){
      const returned=pending?.kind==='show';
      const base=returned?pending.view:before;
      if(closedPrompt || plan.version!=='4.8' || plan.runMode!=='standard' ||
          !dismissibleTracking(v) || !sameBoard(base,v) || v.level.capacity!==base.level?.capacity ||
          JSON.stringify(v.benchItems)!==JSON.stringify(base.benchItems) ||
          !(returned ? v.shop.coins===base.boardCoins :
            initial && !formation && !pending && dismissibleTracking(base) &&
              JSON.stringify(base.shop)===JSON.stringify(v.shop)))return end('check-tracking');
      const key=JSON.stringify(v.shop);
      const lastPrompt=shelfPrompt;
      shelfPrompt={key,at};
      if(!lastPrompt || lastPrompt.key!==key || at-lastPrompt.at>900)return wait('tracking-prompt');
      if(returned)count++;
      initial=false;
      closedPrompt=true;
      return emit('dismiss-tracking');
    }
    shelfPrompt=undefined;
    // A component can open a recommendation over the next drop. Only
    // dismiss the popup. Verify the original tray before counting either
    // input, without resetting the drop deadline or taking a craft action.
    if(v.quickEquip) {
      if(pending?.kind!=='drop' || plan.version!=='4.8' || plan.runMode!=='standard' ||
          !dismissibleTracking(v) || !sameBoard(pending.view,v) ||
          v.level.capacity!==pending.view.level?.capacity ||
          JSON.stringify(v.benchItems)!==JSON.stringify(pending.view.benchItems))
        return end('check-screen');
      if(pending.cancelAt!==undefined)
        return at-pending.cancelAt<1500 ? wait('tracking-closing') : end('check-tracking');
      const badge=pending.prompt;
      const rows=v.quickEquip.rows;
      pending.prompt={at,coins:v.boardCoins,rows};
      prior=undefined;
      if(!badge || at-badge.at>900 || badge.coins!==v.boardCoins || badge.rows!==rows)return wait('tracking-prompt');
      pending.cancelAt=at;
      return result('candidate','gather',{kind:'dismiss-tracking',...(rows===2?{rows}: {})});
    }
    if(pending?.prompt && pending.cancelAt===undefined)pending.prompt=undefined;
    if(pending?.cancelAt!==undefined && (!sameBoard(pending.view,v) ||
        v.boardCoins!==pending.prompt.coins || v.level?.capacity!==pending.view.level.capacity ||
        JSON.stringify(v.benchItems)!==JSON.stringify(pending.view.benchItems)))return end('check-tracking');
    const tray=v.rewards;
    // The caller supplies this binding only after an ordinary win and its
    // verified Continue. Manual collection must still match the review.
    const returning=initial && formation && plan.finalNode===false;
    if(returning) {
      returnAt??=at;
      const stableFifth=stableFifthSlot(plan,v,incomplete,at);
      incomplete=v.shopOpen && v.shop?.complete===false ? {slots:v.slots,at}:undefined;
      if(!returnedToField(formation,v,stableFifth) || !v.shopOpen && !tray?.readOnly){
        prior=undefined;
        return at-returnAt<3200 ? wait('returning') : end('different-board');
      }
    }
    // The shop can uncover the Close control a few frames before the
    // board finishes zooming out. Don't treat a missing tray as empty.
    if(pending?.kind==='hide' && !v.shopOpen && at-pending.at<1800 &&
        (!tray?.readOnly || !Array.isArray(tray.drops) ||
         v.slots.front?.includes('?') || v.slots.back?.includes('?'))){
      prior=undefined;
      return wait('uncovering');
    }
    if(pending?.kind==='show' && v.shopOpen && at-pending.at<1800 &&
        shelfOccludesField(pending,v)){
      prior=undefined;
      return wait('opening');
    }
    if(!v.shopOpen && (!tray?.readOnly || !Array.isArray(tray.drops)))return end('check-drops');
    const drops=tray?.drops??[];
    if(drops.some(d=>!Number.isInteger(d.x)||!Number.isInteger(d.y)||d.x<860||d.x>1073||d.y<109||d.y>286 ||
        !(d.tone==='prismatic' && v.language==='zh' && drops.length===1 &&
          plan.version==='4.8' && plan.runMode==='standard' ||
          tones.some(([k])=>k===d.tone))))return end('check-drops');
    const key=JSON.stringify([v.shopOpen,v.shop?.coins??v.boardCoins,v.slots,v.benchItems,tray?.clear,
      v.shop?.offers,v.shop?.unresolved,v.shop?.soldOut]);
    const stable=prior && at-prior.at<=1800 && prior.key===key && sameDrops(prior.drops,drops);
    prior={key,drops,at};
    // Immediately after a win the tray can be visible for two captures
    // before the game opens the shop over it. Observe that transition before
    // the first pick. The shelf, an empty tray and ordinary manual collection
    // can all proceed immediately. Never retry an unacknowledged drop.
    if(returning && plan.version==='4.8' && plan.runMode==='standard' &&
        !v.shopOpen && drops.length && v.slots.bench.includes('.')){
      exposedAt??=at;
      if(at-exposedAt<760)return wait('returning-tray');
    }
    if(!stable && (pending?.cancelAt!==undefined || !nextOrb(pending,v,drops,at) &&
        !completeShopReturn(pending,v,at)))return wait('confirm');
    if(initial && !returning && (!sameBoard(before,v)||before.shopOpen!==v.shopOpen))return end('different-board');
    initial=false;
    if(pending) {
      if(pending.kind==='box')return wait('box');
      if(pending.kind==='drop'){
        if(v.shopOpen)return end('check-store');
        if(drops.some(d=>close(d,pending.drop)))return wait('drop');
        if(drops.length>=pending.view.rewards.drops.length ||
            !drops.length && !tray.clear && !(stable && deliveredBox(pending,v)))return wait('changing');
        if(!drops.every(d=>pending.view.rewards.drops.some(old=>close(old,d))))return end('check-drops');
        if(pending.cancelAt!==undefined && !sameDrops(drops,pending.view.rewards.drops.filter(d=>!close(d,pending.drop))))
          return end('check-tracking');
        if(pending.cancelAt!==undefined)count++;
        collected++;
      } else {
        if(v.shopOpen!==(pending.kind==='show'))return wait('store');
        if(!sameBoard(pending.view,v)){
          const extra=stable && collected && plan.version==='4.8' && plan.runMode==='standard' &&
            deliveredSeat(pending,v,at);
          if(!extra)return end('changed-board');
          count++;
          return stopped=result('review','plan-turn',{report:{extra,reason:'reward-seat'}});
        }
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
