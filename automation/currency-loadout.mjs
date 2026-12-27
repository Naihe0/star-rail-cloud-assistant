// A reviewed Chinese equipment tray is compacted after every transfer.
// A number in the plan always refers to the ORIGINAL tray, never a click.
import { shopLabels } from './battle-templates.mjs';
import { identifyGearTile, isCopyModIcon, isFirewallIcon } from './currency-gear-ids.mjs';
import { ordinaryWrenchCount } from './currency-gear.mjs';
import { distinctiveFinalCopy, projectedUpgrade, repeatedBenchCopy, sameBenchCopy, sameBenchPortrait, sameFieldPortrait, singleObscuredFieldSlot } from './currency-placement.mjs';
import { hasRightComponent, readWornPair, hasLuckyDie, matchesRaisedRow, sameRaisedBadge, sameRaisedTriple, matchesWornIcon, readLooseGear, readProjector, knownGearTiles, gearTrayHints, tokenOnBoard, choiceConsumable,
  matchesFullRowNotice, recenteredPairReceipt, sameTrayTile, gearDifference as distance } from './currency-gear.mjs';

const basics=new Set(['量产型装甲','和平手枪','幸运星','以太钻头','折叠小刀','生命之花','轮滑鞋','光能电池']);
// Standard 4.8 two-component recipes. A finished item can occupy an
// empty slot, but cannot participate in a second combination.
const meal='红烧狮子头';
const mealIcon=Buffer.from('vzkUu3pEw6dur4FAtXxC43IZtJRiuJBqp2w8p2goj2RL0LmIuothz69QmU4enWM1q3Mds4Bcw5JjqUwbtHUlq18UrWgyp3xg2bmHnWUkzIM2slsoi5B00eXhwXAn3cGGzYtaupd2ptza0PH2','base64');
const elationPlus='欢愉卡带+';
const chip='破解芯片LV.3';
const firewalls=new Set(['病毒防火墙LV.1','病毒防火墙LV.2']);
const mods=new Set(['数据拷贝仪LV.1','数据拷贝仪LV.2','数据拷贝仪LV.3','炫酷墨镜LV.1','炫酷墨镜LV.2','炫酷墨镜LV.3','星核猎手卡带','星核猎手卡带+',chip,elationPlus,meal,...firewalls]);
const identifiedEmblems=new Set(['能量星徽','千星商会星徽','追击星徽','群攻星徽','连击星徽','守护星徽']);
const emblems=new Set(['奇兽花园星徽','仙舟舰队星徽','幻月游戏星徽','小小巨人星徽',...identifiedEmblems]);
const equipment=new Set([...basics,...mods,...emblems,'金垃圾袋',
  '火力风暴潮','碎星斩舰刀','武器大师','高周波电锯','追逐星辰','反卫星狙击枪',
  '随便骰子','电磁弹射器','反螺旋舞步','流星飞翼','光速螺旋桨','未唱名面具',
  '杀红眼','信心注入器','星航履','战场进化手册','蓄能帆','冷笑话引擎',
  '绝对热量','胜利之旗','斩首行动','闪光手榴弹','物质分解液','虫洞掘进钻头',
  '行星钻地弹','动能激发剑','热血沸腾拳','生命之环','痛觉阻断芯片','反重力皮靴',
  '永动机','掩体生成枪','幻造巨铠','很硬的甲','光能盾牌','天基轨道炮']);
const fields=new Set(['from','row','slot','name','item','combine','combineWith','verified','equipped','socketEmpty']);

// Only ordinary gear and passive sockets can preserve the read-only
// shelf evidence. Consumables, random grants and bond emblems cannot.
export function ordinaryWearReceipt(a,order){
  return a?.kind==='wear' && equipment.has(a.item) && !emblems.has(a.item) &&
    !['随便骰子','金垃圾袋',meal].includes(a.item) && order?.verified===true &&
    ['item','from','name','row','slot'].every(k=>a[k]!==undefined && a[k]===order[k]);
}
const empty=sample=>sample?.haloClear===true || sample?.contrast.every(n=>n<60);
const singlePiece=sample=>sample?.equipped===1 && sample.contrast[2]>110;
const secondRecipe=step=>step.equipped===1 && basics.has(step.item);
// An empty recipient can take a known finished piece before a two-part
// recipe. All three items must already be identifiable in the initial tray.
function finishedThenRecipe(list,items) {
  if(list.length!==3 || list.some(s=>!s?.item || items?.[s.from]!==s.item ||
      s.combineWith!==undefined || s.socketEmpty!==undefined))return false;
  const [first,a,b]=list;
  return !first.equipped && !first.combine && equipment.has(first.item) &&
    !mods.has(first.item) && !basics.has(first.item) && !emblems.has(first.item) &&
    !['随便骰子','金垃圾袋'].includes(first.item) &&
    !a.combine && b.combine===true && [a,b].every(s=>secondRecipe(s) &&
      s.row===first.row && s.slot===first.slot && s.name===first.name);
}
const finishedPiece=v=>singlePiece(v) && v.finishedRim && !v.pair;
const twoPieces=v=>v?.pair ?? (v?.equipped===2 && v.contrast[1]>110 && v.contrast[3]>110 ?
  [v.badges[1],v.badges[3]] : undefined);
// Keep the original item on the left. Only the component that was
// just added on the right may change during the second transfer.
function secondRecipeReceipt(before,after,{combine,source,item,row,slot},slots,original){
  const pair=twoPieces(after);
  if(!pair)return false;
  const material=before.column?.[source-2];
  if(!combine){
    if(!finishedPiece(before) || !material)return false;
    const retained=distance(before.badges[2],pair[0])<=25;
    if(retained && distance(material,pair[1])<=45)return true;
    return after.equipped===2 && (retained || distance(before.badges[2],after.badges[1])<=18) &&
      identifyGearTile(material,material)===item && hasRightComponent(slots,row,slot,item);
  }
  const old=twoPieces(before);
  if(!old || distance(old[1],pair[1])<=19)return false;
  const result=readWornPair(slots,row,slot);
  if(result && (basics.has(result.right) || mods.has(result.right) || emblems.has(result.right) ||
      original?.left && result.left && result.left!==original.left))return false;
  if(distance(old[0],pair[0])<=18)return true;
  // The row may rise between drags. Both heights must independently
  // identify the same left item and the right material must be replaced.
  if(!original?.left || after.equipped!==2 || !material ||
      identifyGearTile(material,material)!==item)return false;
  return result?.left===original.left && equipment.has(result.right);
}
const socketBadges=(v,n)=>n===1 ? !v?.pair && singlePiece(v) ? [v.badges[2]] : undefined :
  n===2 ? v?.pair : n===3 && v?.equipped===3 && [0,2,4].every(i=>v.contrast[i]>110) ?
    [v.badges[0],v.badges[2],v.badges[4]] : undefined;
const available=(sample,step)=>step.socketEmpty ? !!socketBadges(sample,step.equipped) :
  step.combineWith ? step.equipped===1 ? !!twoPieces(sample) : singlePiece(sample) :
  step.equipped ? sample?.pair ? step.equipped===2 : sample?.equipped===step.equipped : empty(sample);
// Adding a finished piece re-centres all earlier badges, retaining their
// order. Verify every earlier item, even when the new piece is a duplicate.
function appended(before,after,n) {
  if(before.equipped!==n || after.equipped!==n+1 ||
      after.contrast[2+n]<=110 || distance(before.item,after.badges[2+n])>43)return false;
  for(let j=0;j<n;j++) {
    const i=3-n+2*j;
    if(distance(before.badges[i],after.badges[i-1])>21)return false;
  }
  return true;
}
const reviewedGear=(sample,step)=>firewalls.has(step.item) ?
  step.socketEmpty===true && step.name==='银狼LV.999' && sample?.ordinary &&
    isFirewallIcon(sample.column?.[step.source-2]) :
  step.item===chip ? step.socketEmpty===true && step.name==='银狼LV.999' &&
  sample?.ordinary && !!sample.column?.[step.source-2] &&
  identifyGearTile(sample.column[step.source-2],sample.column[step.source-2])===chip :
  step.item===elationPlus ? sample?.elationPlus===true && step.socketEmpty===true :
  sample?.elationPlus ? false : step.item==='炫酷墨镜LV.3' ? sample?.glasses===true && step.socketEmpty===true :
  sample?.glasses ? false : step.item===meal ?
  sample?.ordinary && !step.combine && !step.equipped && distance(sample.item,mealIcon)<=12 : sample?.ordinary ||
  (sample?.redBlade && step.item==='高周波电锯' && !step.combine) ||
  (sample?.armor && step.item==='幻造巨铠' && !step.combine) ||
  (sample?.manual && step.item==='战场进化手册' && !step.combine);
const sameBadge=(a,b)=>a.badges.every((badge,i)=>distance(badge,b.badges[i])<=12);
// Prove the exact one-element deletion even when the next item looks
// identical. This is only a source receipt: the intended recipient,
// destination icon and a second fresh frame are still mandatory.
function compacted(a,b,source) {
  const i=source-2;
  return !!a && !!b && i>=0 && i<a.length && b.length===a.length-1 &&
    b.every((badge,j)=>sameTrayTile(badge,a[j+(j>=i?1:0)]));
}
// The drag handle is near a tile's bottom. Removing the tile directly
// below it can change that sample even when the item never moved. Only
// use the centred samples if the entire original column, less exactly
// the confirmed transfers, is still present and in its original order.
function samePlannedGear(steps,count,current) {
  const {step,icon}=steps[count];
  if(!reviewedGear(current,step))return false;
  if(!step.framed)return distance(icon.item,current.item)<=12;
  if(!current.column || icon.lower!==current.lower)return false;
  const removed=new Set(steps.slice(0,count).map(({step})=>step.from));
  const remaining=icon.column.filter((_,i)=>!removed.has(i+2));
  if(!icon.column[step.from-2] || remaining[step.source-2]!==icon.column[step.from-2] ||
      current.column.length!==icon.column.length-count || remaining.length!==current.column.length ||
      !remaining.every((item,i)=>sameTrayTile(item,current.column[i])))return false;
  const delta=distance(icon.item,current.item);
  if(delta<=12 || removed.has(step.from+1))return true;
  // The handle of the last basic item now overlaps a different section
  // of the railing. Require both centred crops to identify the ordered
  // component, as well as the exact deletion and order checks above.
  if(step.source===step.from || !basics.has(step.item) || delta>18 ||
      step.source!==current.column.length+1)return false;
  const original=icon.column[step.from-2],now=current.column[step.source-2];
  return distance(original,now)<=7 && identifyGearTile(original,original)===step.item &&
    identifyGearTile(now,now)===step.item;
}
function lastSlotReplaced(a,b,source) {
  return !!a && !!b && a.length===b.length && a.length===source-1 &&
    a.every((old,i)=>i===a.length-1 ? distance(old,b[i])>32 : sameTrayTile(old,b[i]));
}
const socketScore=(v,item)=>Math.min(...v.corner.map(p=>distance(item,p)));
const sameSocket=(a,b)=>a.corner.every((p,i)=>distance(p,b.corner[i])<=12);
// A recipe can leave the hovered portrait exactly 8 px higher. Compare
// both crops of the inset plus the edge and corner at that same shift.
function sameLiftedSocket(a,b){
  if(a.corner.length!==8 || b.corner.length!==8)return false;
  const up=(x,y)=>[[1,0],[4,2],[5,3],[7,6]].every(([i,j])=>distance(x.corner[i],y.corner[j])<=12);
  return up(a,b) || up(b,a);
}
function installedMod(before,after,tray,step,slots) {
  const source=before.column?.[step.source-2];
  // A plain LV.999 can receive a copy mod before her first normal
  // item. The drag point sits below the actual crop in a short tray.
  // Require the framed emblem and an empty, unchanged normal row.
  const bareCopy=!step.equipped && step.name==='银狼LV.999' &&
    step.item.startsWith('数据拷贝仪LV.') && before.equipped===0 && after.equipped===0 &&
    source && isCopyModIcon(source) && compacted(before.column,after.column,step.source);
  const centred=(step.socketEmpty || bareCopy) && source;
  // In a small socket the icon can be cropped to its central glyph.
  // Both samples must come from this exact slot in the same review.
  const icon=centred && socketScore(after,centred)<socketScore(after,before.item) ? centred : before.item;
  const score=socketScore(after,icon);
  if(step.socketEmpty){
    const old=socketBadges(before,step.equipped),next=socketBadges(after,step.equipped);
    if(!centred || !old || !next)return false;
    const unchanged=old.every((badge,i)=>distance(badge,next[i])<=13 || step.equipped===2 &&
      distance(badge,next[i])<=35 && distance(badge.slice(54),next[i].slice(54))<=14);
    if(!unchanged && !(step.equipped===1 && sameRaisedBadge(slots,step.row,step.slot,before)) &&
        !(step.equipped===3 && sameRaisedTriple(slots,step.row,step.slot,before)))return false;
  }
  const copy=step.socketEmpty && step.name==='银狼LV.999' && step.item.startsWith('数据拷贝仪LV.') &&
    before.copyMod && isCopyModIcon(centred) && compacted(before.column,after.column,step.source) &&
    before.copyCorner?.every(t=>distance(t,centred)>35) &&
    after.copyCorner?.some(t=>isCopyModIcon(t) && distance(t,centred)<=23);
  return (copy || score<=35 && socketScore(before,icon)>=score+9) &&
    !(centred?[...before.column,...tray]:tray).some(item=>distance(item,icon)>16 && socketScore(after,item)+8<score) &&
    !sameSocket(before,after) && (step.socketEmpty || sameBadge(before,after) && empty(after));
}
const sample=(v,s)=>{
  const icon=readLooseGear(v?.slots,s.source,s.row,s.slot);
  if(!icon)return;
  if(s.item===meal)return {...icon,corner:icon.foodCorner};
  if(s.item===elationPlus || s.item===chip || firewalls.has(s.item) || s.item==='炫酷墨镜LV.3' ||
      s.item?.startsWith('数据拷贝仪LV.'))
    return {...icon,corner:[...icon.corner,...icon.foodCorner]};
  return icon;
};
const equalBoard=(a,b)=>a.boardCoins===b.boardCoins && a.level.capacity===b.level.capacity &&
  ['front','back','bench'].every(k=>a.slots[k]===b.slots[k]) &&
  JSON.stringify(a.benchItems)===JSON.stringify(b.benchItems);

export function clearLoadoutBoard(v) {
  const s=v?.slots;
  return v?.kind==='preparation' && v.family==='currency' && v.language==='zh' &&
    v.shopOpen===false && !v.shop && !v.pendingChoice && !v.alternate && !v.quickEquip &&
    !v.placement?.warnings?.length && v.rewards?.readOnly===true && v.rewards.clear===true &&
    v.rewards.drops?.length===0 && v.level?.readOnly===true && Number.isInteger(v.level.capacity) &&
    v.level.capacity>=3 && v.level.capacity<=10 && Number.isInteger(v.boardCoins) &&
    v.boardCoins>=0 && v.boardCoins<=999 && s?.readOnly===true && /^[+.]{4}$/.test(s.front) &&
    /^[+.]{6}$/.test(s.back) && /^[+.]{9}$/.test(s.bench) &&
    s.deployed===(s.front+s.back).split('+').length-1 && s.deployed<=v.level.capacity &&
    s.benchUsed===s.bench.split('+').length-1;
}

// A whole-board highlight can briefly make even unused reserve squares
// unreadable. Reject every contradictory visible slot and any modal.
// A partial frame only permits another observation, never a receipt.
function transferHighlight(before,v,step) {
  const s=v?.slots;
  if(s?.readOnly!==true || s.deployed!==null ||
      s[step.row]?.[step.slot-1]!=='+' || !/^[+.?]{9}$/.test(s.bench) ||
      !/^[+.?]{4}$/.test(s.front) || !/^[+.?]{6}$/.test(s.back) ||
      s.benchUsed!==(s.bench.includes('?')?null:before.slots.benchUsed) ||
      [s.front,s.back,s.bench].filter(row=>row.includes('?')).length<2)return false;
  if(!['front','back','bench'].every(row=>[...s[row]].every((c,i)=>
      c===before.slots[row][i] || c==='?' && (row!=='bench' || before.slots[row][i]==='.'))))return false;
  const metadata={...v,slots:before.slots};
  return clearLoadoutBoard(metadata) && equalBoard(before,metadata);
}

// A long native drag may illuminate the entire bench on release. That
// first incomplete frame can even turn empty cells into apparent units.
// Discard it only while the verified tray, balance and level remain
// visible. A fresh, complete board must still settle twice before moving.
function releaseFlash(before,v,pending,at,first) {
  const s=v?.slots;
  // A frame stamped only a few milliseconds after a long release can
  // predate the completed drop. Discard at most one incomplete sample.
  // A legible contradiction, a new page or changed money still stops.
  if(first && pending.released-pending.issued>=650 && at-pending.released<=60 &&
      !v?.level && !v?.xpProgress && s?.readOnly && s.deployed===null &&
      s.extraBack===before.slots.extraBack && (s.benchUsed===null || s.benchUsed===before.slots.benchUsed) &&
      [s.front,s.back].some(r=>r?.includes('?')) &&
      ['front','back','bench'].every(k=>typeof s[k]==='string' && s[k].length===before.slots[k].length &&
        [...s[k]].every((c,i)=>c==='?' || c===before.slots[k][i]))){
    const meta={...v,slots:before.slots,level:before.level};
    return clearLoadoutBoard(meta) && equalBoard(before,meta);
  }
  // The item burst can obscure the recipient's row, including the
  // recipient itself. A spill across both rows can also light up an
  // empty seat. Discard only the very first frame after a confirmed
  // long drag. A fully readable changed row is never a flash.
  if(first && pending.released-pending.issued>=650 && at-pending.released<390 &&
      s?.readOnly===true && s.deployed===null && s.extraBack===before.slots.extraBack &&
      s.bench===before.slots.bench && s.benchUsed===before.slots.benchUsed &&
      /^[+.?]{4}$/.test(s.front) && /^[+.?]{6}$/.test(s.back)){
    const field=s.front+s.back,original=before.slots.front+before.slots.back;
    const spill=field.split('?').length>=5 && s.front.includes('?') && s.back.includes('?');
    const hidden=field.split('?').length>=3 || s[pending.step.row][pending.step.slot-1]==='?';
    const changed=[...field].filter((mark,i)=>mark!=='?' && mark!==original[i]);
    if(hidden && (!changed.length || spill && changed.length===1 && changed[0]==='+')){
      const meta={...v,slots:before.slots};
      return clearLoadoutBoard(meta) && equalBoard(before,meta);
    }
  }
  // A long transfer can hide the level, the first two bench cells and
  // one field square in the same release flash. Only discard the very
  // first incomplete frame, and only if every visible slot still agrees.
  if(first && pending.released-pending.issued>=650 && at-pending.released<390 &&
      !v?.level && !v?.xpProgress && s?.readOnly===true && s.deployed===null && s.benchUsed===null &&
      /^\?\?[+.]{7}$/.test(s.bench) &&
      s.bench.slice(2)===before.slots.bench.slice(2) &&
      s[pending.step.row]?.[pending.step.slot-1]==='+' && typeof s.front==='string' && typeof s.back==='string' &&
      (s.front+s.back).split('?').length===2 &&
      ['front','back'].every(k=>s[k].length===before.slots[k].length &&
        [...s[k]].every((c,i)=>c==='?' || c===before.slots[k][i]))){
    const metadata={...v,slots:before.slots,level:before.level};
    return clearLoadoutBoard(metadata) && equalBoard(before,metadata);
  }
  if(pending.released-pending.issued>=650 && at-pending.released<390 && !v?.level &&
      s?.readOnly===true && s.deployed===before.slots.deployed && s.benchUsed===null &&
      s.front===before.slots.front && s.back===before.slots.back &&
      /^[+.?]{9}$/.test(s.bench) && s.bench.split('?').length===2 &&
      s.bench.replace('?','.')===before.slots.bench){
    const metadata={...v,slots:before.slots,level:before.level};
    return clearLoadoutBoard(metadata) && equalBoard(before,metadata);
  }
  if(pending.released-pending.issued<650 || at-pending.released>=390 ||
      s?.readOnly!==true || s.deployed!==null ||
      !/^[+.?]{4}$/.test(s.front) || !/^[+.?]{6}$/.test(s.back) ||
      !/^[+.?]{9}$/.test(s.bench) || !(s.front+s.back).includes('?') ||
      s[pending.step.row][pending.step.slot-1]!=='+' ||
      !['front','back'].every(row=>[...s[row]].every((c,i)=>c==='?' || c===before.slots[row][i])))return false;
  const metadata={...v,slots:before.slots};
  return clearLoadoutBoard(metadata) && equalBoard(before,metadata);
}

// During a transfer the item flies over the formation. Wait without
// inferring a receipt or issuing another gesture.
function waitingForTransfer(before,v,step) {
  if(v?.shopOpen!==false || v.language!=='zh' || v.boardCoins!==before.boardCoins ||
      v.slots?.bench!==before.slots.bench || v.slots.benchUsed!==before.slots.benchUsed ||
      v.slots[step.row]?.[step.slot-1]!=='+' ||
      JSON.stringify(before.benchItems)!==JSON.stringify(v.benchItems))return false;
  if(!v.level)return clearLoadoutBoard({...v,level:before.level}) &&
    v.slots.front===before.slots.front && v.slots.back===before.slots.back;
  if(v.level.capacity!==before.level.capacity)return false;
  if(!singleObscuredFieldSlot(v)) {
    // A wide highlight may mask two adjacent EMPTY squares in one row.
    // The reconstructed row is only used to veto waiting, never to act.
    const s=v.slots;
    if(s.deployed!==null || s.readOnly!==true || ![s.front,s.back].some(r=>r?.includes('??')) ||
        (s.front+s.back).split('?').length!==3 ||
        !['front','back'].every(row=>s[row]?.replaceAll('?', '.')===before.slots[row]))return false;
    return clearLoadoutBoard({...v,slots:before.slots});
  }
  return ['front','back'].every(row=>[...v.slots[row]].every((ch,i)=>ch==='?' || ch===before.slots[row][i]));
}

export const isProjector=item=>item==='完美投影仪' || item==='员工投影仪';
// A token opens a selection. Submit a single drag, then return to the
// reviewer. No automatic reward selection or integer source is accepted.
function tokenPlan({before,loadout}){
  const spec=loadout[0],{item,row,slot,name}=spec;
  const tool=item==='拆装扳手';
  const card=item==='特权赋予卡';
  const lower=tool || tokenOnBoard(before.slots,item,true);
  const upper=!tool && tokenOnBoard(before.slots,item,false);
  const quantity=tool && ordinaryWrenchCount(before.slots);
  if(loadout.length!==1 || spec.verified!==true || !Object.hasOwn(shopLabels,name) ||
      !Object.keys(spec).every(k=>['item','name','row','slot','verified'].includes(k) ||
        card && k==='equipped' || tool && k==='remove') ||
      !['front','back'].includes(row) || !Number.isInteger(slot) ||
      card && (spec.equipped!==3 || readLooseGear(before.slots,2,row,slot)?.equipped!==3) ||
      tool && (!quantity || !soleFinishedGear(before,spec)) ||
      lower===upper || !sameCopyTarget(before,before,spec))
    throw TypeError(tool?'拆装需确认首格普通扳手和目标唯一成装，remove 填装备名。':
      '需单独核对第四格一枚指定消耗品和场上目标。拖动后核实新选项。');
  const step=Object.freeze({kind:'wear',item,row,slot,name,source:tool?1:4,lower,
    ...(card?{equipped:3}:{}),...(tool?{quantity,remove:spec.remove}:{})});
  let prior,last=-1,closed=false;
  return (v,at)=>{
    const result=(mode,reason,props)=>({readOnly:true,mode,reason,count:0,spent:0,xp:0,returned:0,rolls:0,retries:0,...props});
    if(closed)return result('review','token-check');
    closed=true;
    if(!Number.isSafeInteger(at) || at<=last || !sameLoadoutGesture(before,v,step) ||
        prior && (at-last>1600 || !sameLoadoutGesture(prior,v,step)))return result('review','token-changed');
    if(prior)return result('candidate','verified-token',step);
    prior=v;last=at;closed=false;
    return result('wait','confirm');
  };
}
function soleFinishedGear(v,{row,slot,remove}){
  if(!equipment.has(remove) || basics.has(remove) || emblems.has(remove) || mods.has(remove) ||
      v.benchItems?.length || v.slots?.[row]?.[slot-1]!=='+')return false;
  const icon=readLooseGear(v.slots,2,row,slot);
  return finishedPiece(icon) && identifyGearTile(icon.badges[2],icon.badges[2])===remove;
}
function eligibleProjection(item,name,quantity){
  const fee=Object.hasOwn(shopLabels,name)?shopLabels[name][0]:undefined;
  return item==='完美投影仪' || item==='员工投影仪' && [1,2,3].includes(fee) &&
    Number.isInteger(quantity) && quantity>0;
}
function sameCopyTarget(a,b,{row,slot}) {
  if(a?.slots?.[row]?.[slot-1]!=='+' || b?.slots?.[row]?.[slot-1]!=='+')return false;
  return row==='bench'?sameBenchPortrait(a.slots,b.slots,slot):sameFieldPortrait(a.slots,b.slots,row,slot);
}

// Aha first absorbs copies on the field, then generates ordinary bench
// copies. Only the exact decrement and identical recipient are evidence
// of consumption. Do not infer a star, a new price or a level from it.
function fieldCopyReceipt(before,after,step) {
  if(!sameCopyTarget(before,after,step))return;
  const {row,slot}=step;
  const a=before.slots,b=after.slots,added=[],lost=[];
  for(let n=1;n<=9;n++){
    if(a.bench[n-1]!==b.bench[n-1]){
      (a.bench[n-1]==='+'?lost:added).push(n);
    }else if(a.bench[n-1]==='+' && !sameBenchPortrait(a,b,n))return;
  }
  if(step.item==='员工投影仪' && step.quantity===1 && !added.length && lost.length===3 &&
     lost.filter(i=>before.benchUpgrades?.bySlot?.[i]===2).length===1 &&
     lost.every(i=>sameBenchCopy(b,a,row,slot,i)))return 'consolidated';
  if(added.length+lost.length>1)return;
  if(added.length)return sameBenchCopy(a,b,row,slot,added[0]) ||
    step.item==='员工投影仪' && repeatedBenchCopy(a,b,row,slot,added[0])?'added':undefined;
  if(lost.length)return sameBenchCopy(b,a,row,slot,lost[0])?'merged':undefined;
  if(step.name==='星神★阿哈')return 'absorbed';
}

// During a field upgrade the target itself can remain unreadable for a
// couple of seconds. Ignore only that one square. The copy may also have
// added or consumed one bench unit. This can only discard an observation.
function projectingOnField(before,v,step) {
  const {row,slot,quantity}=step;
  if(!quantity || row==='bench' || !singleObscuredFieldSlot(v) ||
     v.slots[row][slot-1]!=='?' || v.benchItems?.length ||
     v.boardCoins!==before.boardCoins || v.level.capacity!==before.level.capacity)return false;
  const a=before.slots,b=v.slots;
  if(!['front','back'].every(k=>b[k].replace('?','+')===a[k]) ||
     [...a.bench].filter((c,i)=>c!==b.bench[i]).length>1)return false;
  return clearLoadoutBoard({...v,slots:{...b,[row]:a[row],deployed:a.deployed}});
}

function createProjection({before,loadout}) {
  const spec=loadout[0],{row,slot,name,copies=1,item}=spec;
  const {slot:source,quantity,lower}=readProjector(before.slots,item)??{};
  if(loadout.length!==1 || spec.verified!==true || !Object.hasOwn(shopLabels,name) ||
      !Object.keys(spec).every(k=>['item','row','slot','name','verified','copies'].includes(k)) ||
      !eligibleProjection(item,name,quantity) || !Number.isInteger(copies) || copies<1 || copies>4 ||
      copies>1 && (!quantity || quantity<copies || row==='bench') ||
      !['front','back','bench'].includes(row) || !Number.isInteger(slot) ||
      slot<1 || slot>before.slots[row].length || !source || before.slots.benchUsed>=9 ||
      before.benchItems?.length || !sameCopyTarget(before,before,spec))
    throw TypeError('投影仪需核实唯一图标、适用角色和备战席空位。员工投影仪限一至三费并需读清数量。');
  const gesture=count=>({kind:'wear',item,row,slot,name,source,...(lower?{lower:true}:{}),
    ...(quantity?{quantity:quantity-count}:{})});
  const original=before;
  let prior,issued,stop,last=-1,release,count=0,step=gesture(0);
  const out=(mode,reason,more={})=>({mode,reason,readOnly:true,count,spent:0,xp:0,returned:0,rolls:0,retries:0,...more});
  const review=(reason,more)=>stop=out('review',reason,more);
  return (v,t,lastInput)=>{
    if(stop)return stop;
    if(!Number.isSafeInteger(t) || t<=last)return review('old-frame');
    last=t;
    if(issued===undefined){
      if(!sameLoadoutGesture(before,v,step))return review('projector-changed');
      if(!prior){prior=v;return out('wait','confirm');}
      if(!sameLoadoutGesture(prior,v,step))return review('projector-changed');
      prior=undefined;
      issued=t;
      return out('candidate','verified-projector',step);
    }
    // No retry. Another gesture needs a separate receipt for this one.
    release??=Number.isSafeInteger(lastInput) && lastInput>=issued && lastInput<t?lastInput:issued;
    if(t-release>4000 || t-issued>9500)return review('projector-check-copy');
    if(!clearLoadoutBoard(v)){
      // A two-stage merge can obscure several seats for a moment. This
      // branch can only wait, and only after the final projector vanished.
      if(item==='员工投影仪' && step.quantity===1 && row!=='bench' && t-release<3200 &&
          v?.slots?.benchUsed===null && /^[+?.]{9}$/.test(v.slots.bench) &&
          v.slots.front===before.slots.front && v.slots.back===before.slots.back &&
          v.boardCoins===before.boardCoins && v.level?.capacity===before.level.capacity &&
          !v.benchItems?.length && clearLoadoutBoard({...v,slots:before.slots}) &&
          readProjector(v.slots,item)?.slot===0){
        prior=undefined;return out('wait','projecting');
      }
      if(t-release<3200 && projectingOnField(before,v,step)){
        prior=undefined;return out('wait','projecting');
      }
      // A merge flash may obscure the newly created seat plus one
      // consumed copy. No input on this partial board, even if it lasts.
      if(t-release<3400 && v?.slots?.benchUsed===null && /^[+.?]{9}$/.test(v.slots.bench) &&
          [1,2].includes(v.slots.bench.split('?').length-1) && v.slots.readOnly &&
          v.slots.front===before.slots.front && v.slots.back===before.slots.back &&
          v.boardCoins===before.boardCoins && v.level?.capacity===before.level.capacity &&
          !v.benchItems?.length && clearLoadoutBoard({...v,slots:before.slots}) &&
          readProjector(v.slots,item)?.slot===0){
        prior=undefined;return out('wait','projecting');
      }
      if(t-release<950 && v?.kind==='preparation' && !v.shopOpen && !v.pendingChoice &&
          !v.alternate && !v.quickEquip && !v.placement?.warnings?.length){
        prior=undefined;return out('wait','projecting');
      }
      return review('projector-board-changed');
    }
    if(v.boardCoins!==before.boardCoins || v.level.capacity!==before.level.capacity ||
        v.slots.front!==before.slots.front || v.slots.back!==before.slots.back ||
        v.benchItems?.length)return review('projector-board-changed');
    const remaining=quantity ? quantity-count-1 : 0;
    const {slot:current,quantity:seen,lower:shift}=readProjector(v.slots,item)??{};
    if(quantity && seen!==undefined && (seen>remaining+1 || seen<remaining))
      return review('projector-quantity-changed');
    if(current!==(remaining?source:0) || remaining && (seen!==remaining || shift!==lower)){
      prior=undefined;return out('wait','projecting');
    }
    if(!prior || !equalBoard(prior,v)){prior=v;return out('wait','confirm');}
    if(quantity && row!=='bench'){
      const receipt=fieldCopyReceipt(before,v,step);
      if(receipt && fieldCopyReceipt(before,prior,step)===receipt && sameCopyTarget(prior,v,step) &&
          sameCopyTarget(original,prior,step) && sameCopyTarget(original,v,step)){
        count++;
        if(count===copies || v.slots.benchUsed===9)
          return review('new-bench',{report:{settled:item,name,remaining,receipt}});
        step=gesture(count);
        if(!sameLoadoutGesture(prior,v,step))return review('projector-changed');
        before=v;
        prior=undefined;
        release=undefined;
        issued=t;
        return out('candidate','verified-projector',step);
      }
      if(copies>1){
        if(t-release>=3200)return review('projector-check-copy');
        prior=v;return out('wait','projecting');
      }
    }
    const bench=before.slots.bench;
    const added=[...bench].flatMap((ch,i)=>ch==='.' && v.slots.bench[i]==='+'?[i+1]:[]);
    if(added.length===1 && v.slots.benchUsed===before.slots.benchUsed+1 &&
        [prior,v].every(b=>sameCopyTarget(before,b,step) &&
          (sameBenchCopy(before.slots,b.slots,row,slot,added[0]) ||
           item==='员工投影仪' && copies===1 && quantity===1 &&
             distinctiveFinalCopy(before.slots,b.slots,row,slot,added[0])) &&
          [...bench].every((ch,i)=>ch==='.' || sameBenchPortrait(before.slots,b.slots,i+1))))
      return review('new-bench',{count:1,report:{settled:item,extra:added[0],name}});
    const up=projectedUpgrade(before,v,step);
    if(up && up===projectedUpgrade(before,prior,step))
      return review('new-bench',{count:1,report:{settled:item,upgraded:up,name}});
    if(t-release<3200){prior=v;return out('wait','projecting');}
    return review('projector-check-copy');
  };
}

// The Windows adapter calls this again on a separate, fresh ticket.
export function sameLoadoutGesture(a,b,s) {
  if(s?.kind!=='wear' || !clearLoadoutBoard(a) || !clearLoadoutBoard(b) || !equalBoard(a,b))return false;
  if(choiceConsumable(s.item)){
    if(s.item==='拆装扳手')return s.source===1 && s.lower===true && Number.isInteger(s.quantity) &&
      ['front','back'].includes(s.row) && Number.isInteger(s.slot) && sameCopyTarget(a,b,s) &&
      [a,b].every(v=>ordinaryWrenchCount(v.slots)===s.quantity && soleFinishedGear(v,s));
    const card=s.item==='特权赋予卡';
    if(s.source!==4 || typeof s.lower!=='boolean' || !['front','back'].includes(s.row) || !Number.isInteger(s.slot) ||
        ![a,b].every(v=>tokenOnBoard(v.slots,s.item,s.lower) && !tokenOnBoard(v.slots,s.item,!s.lower)) ||
        !sameCopyTarget(a,b,s))return false;
    if(!card)return true;
    const x=readLooseGear(a.slots,2,s.row,s.slot),y=readLooseGear(b.slots,2,s.row,s.slot);
    return s.equipped===3 && x?.equipped===3 && y?.equipped===3 &&
      [0,2,4].every(i=>x.contrast[i]>110 && y.contrast[i]>110 && distance(x.badges[i],y.badges[i])<=19);
  }
  if(isProjector(s.item))return Number.isInteger(s.source) && s.source>0 && s.source<=7 &&
    eligibleProjection(s.item,s.name,s.quantity) &&
    a.slots.benchUsed<9 && !a.benchItems?.length && sameCopyTarget(a,b,s) &&
    [a,b].every(board=>{
      const tile=readProjector(board.slots,s.item);
      return tile?.slot===s.source && tile.lower===!!s.lower &&
        (s.quantity===undefined || tile.quantity===s.quantity);
    });
  if(!sameFieldPortrait(a.slots,b.slots,s.row,s.slot))return false;
  if(s.combineWith && secondRecipe(s) && ![a,b].every(v=>
    hasRightComponent(v.slots,s.row,s.slot,s.combineWith)))return false;
  const x=sample(a,s),y=sample(b,s);
  if(s.framed && (!x?.column?.[s.source-2] || !!s.lower!==x.lower || x.lower!==y?.lower ||
      y?.column?.length!==x.column.length ||
      !x.column.every((item,i)=>sameTrayTile(item,y.column[i]))))return false;
  return !!(reviewedGear(x,s) && reviewedGear(y,s) && distance(x.item,y.item)<=12 && sameBadge(x,y) &&
    (!mods.has(s.item) || sameSocket(x,y) && socketScore(x,x.item)>35 && socketScore(y,y.item)>35) &&
    (secondRecipe(s) ? s.combine ? !!twoPieces(x) && !!twoPieces(y) : finishedPiece(x) && finishedPiece(y) :
      s.combine && !s.combineWith ? x.contrast[2]>110 && y.contrast[2]>110 : available(x,s) && available(y,s)));
}

// An ordinary material can occupy an empty slot only when all existing
// equipment is positively identified as finished. Never infer a recipe.
function spareComponent(slots,order,closingOnly=false){
  if(!slots || ![1,2].includes(order?.equipped) || !basics.has(order.item) || order.combine ||
      order.combineWith || !['front','back'].includes(order.row) ||
      !Number.isInteger(order.slot) || slots[order.row]?.[order.slot-1]!=='+' ||
      !Number.isInteger(order.from) || order.from<2 || order.from>7)return false;
  const {row,slot,from,item}=order;
  const finished=name=>equipment.has(name) && !basics.has(name) && !mods.has(name) && !emblems.has(name);
  // With the store covering the badges the only permissible prefix is
  // closing it. createCurrencyLoadout rechecks the whole unobscured board.
  if(closingOnly && order.equipped===1)return knownGearTiles(slots)?.[from]===item;
  const icon=readLooseGear(slots,from,row,slot),tile=icon?.column?.[from-2];
  if(!tile || !icon.ordinary || icon.equipped!==order.equipped || identifyGearTile(tile,tile)!==item)return false;
  if(order.equipped===1)
    return finishedPiece(icon) && finished(identifyGearTile(icon.badges[2],icon.badges[2]));
  const pieces=readWornPair(slots,row,slot);
  return !!pieces && finished(pieces.left) && finished(pieces.right);
}

// Report all limits together before a shop transition or any spend.
// The caller can then re-plan from the same untouched board once.
export function loadoutLimits(loadout,slots) {
  if(!Array.isArray(loadout) || !loadout.length || loadout.length>6)return [];
  const hints=gearTrayHints(slots),issues=[];
  if(loadout.some(o=>o?.from>7))
    issues.push('第二列只读，普通穿装仅支持首列第 2 至 7 格');
  if(hints?.tagged.some(n=>loadout.some(o=>o?.from===n)))
    issues.push('红标第 '+hints.tagged.join('、')+' 格不能普通穿装');
  if(loadout.some(o=>o?.equipped>=2 && basics.has(o.item)) &&
      !(loadout.length===1 && spareComponent(slots,loadout[0])))
    issues.push('已有两件时，单件基础装备补第三格需先识别两件成装，不能用两件基础装备合成第三件');
  if(hints && !hints.wholeColumn && loadout.some(o=>o?.equipped===1 && basics.has(o.item)))
    issues.push('整列未读全，不能合成第二件，可优先给空身角色普通穿装');
  if(loadout.length===1 && loadout[0]?.equipped===1 && !loadout[0].combineWith && loadout[0].combine && basics.has(loadout[0].item))
    issues.push('续合时用 combine:true 和 combineWith 填已穿的基础件名称。只有基础件时省略 equipped，左侧另有一件成装时保留 equipped:1');
  return issues;
}

// A copy mod uses the corner socket, a finished piece uses the normal
// row. With both empty, install the mod first so its receipt proves the
// normal row is still empty. Keep original tray numbers in both orders.
function bareSocketPair(list) {
  if(list.length!==2 || list.some(s=>s?.name!=='银狼LV.999' || s.verified!==true ||
      s.combine || s.combineWith!==undefined || s.socketEmpty!==undefined || s.equipped))return;
  const [a,b]=list;
  if(a.slot!==b.slot || a.row!==b.row)return;
  const [mod,gear]=mods.has(a.item)?[a,b]:[b,a];
  if(mods.has(mod.item) && mod.item.startsWith('数据拷贝仪LV.') &&
      equipment.has(gear.item) && !basics.has(gear.item) && !mods.has(gear.item) &&
      !emblems.has(gear.item) && gear.item!=='金垃圾袋')return [mod,gear];
}

// A recipe in the normal row and a mod in the corner are separate
// destinations. Finish the right-hand recipe before moving the mod.
function socketAfterRecipe(list) {
  if(![2,3].includes(list.length))return false;
  const mod=list.at(-1),last=list.at(-2);
  if(mod?.name!=='银狼LV.999' || !mods.has(mod.item) || mod.socketEmpty!==true ||
      mod.equipped!==2 || mod.combine || mod.combineWith!==undefined ||
      !last?.combine || list.slice(0,-1).some(s=>s?.row!==mod.row || s.slot!==mod.slot ||
        s.name!==mod.name || !basics.has(s.item) || s.equipped!==1))return false;
  return list.length===2 ? basics.has(last.combineWith) :
    !list[0].combine && list[0].combineWith===undefined && last.combineWith===undefined;
}

// Validate every original source and target before spending any coins.
// The physical checks run again on the real closed board after deployment.
export function checkLoadoutOrders(loadout,occupied,slots,closingOnly=false) {
  if(!Array.isArray(loadout) || !loadout.length || loadout.length>6)
    throw TypeError('一次穿装需核对一至六件装备。');
  const taken=new Set(),targets=new Map();
  const issues=loadoutLimits(loadout,slots);
  if(issues.length)throw TypeError(issues.join('。')+'。请一次调整所有不支持的步骤。');
  const items=knownGearTiles(slots);
  const conflicts=loadout.filter(o=>Number.isInteger(o?.from) && items?.[o.from] && items[o.from]!==o.item);
  if(conflicts.length)throw TypeError('右侧装备与计划不符，扳手占第 1 格。首图识别到'+
    Object.entries(items).map(([i,n])=>'第 '+i+' 格'+n).join('、')+'。请按原格号一次修正，脚本会计算移位。');
  const pair=bareSocketPair(loadout);
  const triple=finishedThenRecipe(loadout,items);
  const socket=socketAfterRecipe(loadout);
  for(const [i,entry] of (pair??loadout).entries()){
    const {from,row,slot,name,item,combine=false,combineWith,verified,equipped=0,socketEmpty}=entry??{};
    const key=row+'/'+slot,prior=pair || triple && i===1 || socket && i===loadout.length-1 ?
      undefined : targets.get(key);
    // Re-enter a two-piece recipe only after a new review of the sole
    // badge already on the character. Never replay the earlier transfer.
    const resume=combineWith!==undefined;
    const resumeSecond=resume && equipped===1 && (loadout.length===1 || socket && i===0) && items?.[from]===item &&
      hasRightComponent(slots,row,slot,combineWith);
    const adjacent=loadout[combine?i-1:i+1];
    const second=resumeSecond || equipped===1 && basics.has(item) && !resume && adjacent?.equipped===1 &&
      adjacent.name===name && adjacent.row===row && adjacent.slot===slot && basics.has(adjacent.item) &&
      (adjacent.combine??false)===!combine;
    if(verified!==true || Object.keys(entry).some(k=>!fields.has(k)) ||
        !Number.isInteger(from) || from<2 || from>7 || taken.has(from) ||
        !['front','back'].includes(row) || !Number.isInteger(slot) || slot<1 ||
        slot>(row==='front'?4:6) || !occupied(row,slot,name) || typeof name!=='string' || !Object.hasOwn(shopLabels,name) ||
        !equipment.has(item) || (item==='金垃圾袋' || identifiedEmblems.has(item)) && items?.[from]!==item ||
        ![0,1,2].includes(equipped) && !(socketEmpty && equipped===3) ||
        equipped && !second && (combine || basics.has(item) && !(loadout.length===1 && spareComponent(slots,entry,closingOnly))) ||
        socketEmpty!==undefined && (socketEmpty!==true || !mods.has(item) || name!=='银狼LV.999' || ![1,2,3].includes(equipped)) ||
        mods.has(item) && equipped && !socketEmpty || resume && (prior || equipped && !resumeSecond || !basics.has(combineWith) || !basics.has(item)) ||
        combine!==(!!prior || resume) || prior &&
        (prior.equipped && !second || prior.combine || prior.name!==name || !basics.has(prior.item) || !basics.has(item)))
      throw TypeError('逐件核实首图格号、普通装备、角色和合成意图。');
    taken.add(from);
    targets.set(key,entry);
  }
  return pair;
}

export function createCurrencyLoadout(plan) {
  const {before,loadout}=plan;
  if(before?.alternate==='protagonist')
    throw TypeError('当前有主角选择待处理。先核实适配角色与主角槽，回到普通整备后再穿装。');
  if(plan.version!=='4.8' || plan.season!=='Voyage Into the Canvas' || plan.runMode!=='standard' ||
      plan.pendingChoice!==false || !['collected','none'].includes(plan.review?.drops) ||
      !clearLoadoutBoard(before) || !Array.isArray(loadout) || !loadout.length || loadout.length>6 ||
      plan.startBattle || ['order','search','refresh','xpBuys','levelTo','maxXp','buy','sell','deploy',
        'equip','box','collect','lock','hide','afterBattle'].some(k=>plan[k]!==undefined))
    throw TypeError('穿装需要简中整备页、已清空的奖励和已收起的商店。');
  if(isProjector(loadout[0]?.item))return createProjection(plan);
  if(choiceConsumable(loadout[0]?.item))return tokenPlan(plan);
  const pair=checkLoadoutOrders(loadout,(row,slot)=>before.slots[row][slot-1]==='+',before.slots);
  const triple=loadout.length===3 && finishedThenRecipe(loadout,knownGearTiles(before.slots));
  const socket=socketAfterRecipe(loadout);
  const taken=new Set();
  const steps=Array.from(pair??loadout,entry=>{
    const {from,row,slot,name,item,combine=false,combineWith,equipped=0,socketEmpty}=entry;
    const resume=combineWith!==undefined;
    const icon=sample(before,{source:from,row,slot,item});
    if(triple){
      const tile=icon?.column?.[from-2];
      if(!tile || icon.equipped!==0 || !empty(icon) || identifyGearTile(tile,tile)!==item)
        throw TypeError('先穿成装再合第二件，需要空装备栏和三件已识别的首列装备。');
    }
    if(pair){
      const tile=icon?.column?.[from-2];
      if(!tile || icon.equipped!==0 || !(entry===pair[0] ?
        isCopyModIcon(tile) && socketScore(icon,tile)>35 : identifyGearTile(tile,tile)===item))
        throw TypeError('合并穿装需核实银狼的空装备栏、空改件槽与两件物品。');
    }
    if(secondRecipe(entry) && icon?.equipped===1 && !finishedPiece(icon))
      throw TypeError('未确认'+name+'已有装备的成装边框，不能连续合成第二件。请保留材料或换用已核实的空装备栏。');
    const afterRecipe=socket && entry===loadout.at(-1);
    if(!reviewedGear(icon,{...entry,source:from}) || icon.column?.length && !icon.column[from-2] ||
        secondRecipe(entry) && (!resume && !triple && !finishedPiece(icon) || !icon.column?.[from-2]) ||
        !triple && !afterRecipe && !available(icon,entry) || mods.has(item) && socketScore(icon,icon.item)<=35 ||
        socketEmpty && (!icon.column?.[from-2] || socketScore(icon,icon.column[from-2])<=35) ||
        !sameFieldPortrait(before.slots,before.slots,row,slot))
      throw TypeError('需要原图中清晰的物品、已核实的装备数量和空装备位。');
    const source=from-[...taken].filter(n=>n<from).length;
    taken.add(from);
    const step={kind:'wear',from,source,row,slot,name,item,combine,...(icon.column?.[from-2]?{framed:true}:{}),
      ...(icon.lower?{lower:true}:{}),
      ...(resume?{combineWith}:{}),
      ...(equipped?{equipped}:{}),...(socketEmpty?{socketEmpty:true}:{})};
    return {step,icon};
  });
  const {row,slot}=steps[0].step;
  const tray=Array.from({length:6},(_,i)=>readLooseGear(before.slots,i+2,row,slot))
    .filter(icon=>icon?.ordinary || icon?.redBlade || icon?.manual || icon?.armor).map(icon=>icon.item);
  let count=0,last=-1,prior,pending,stopped;
  const worn=new Map();
  const dice=[];
  const result=(mode,reason,more)=>({readOnly:true,mode,reason,count,spent:0,xp:0,returned:0,rolls:0,retries:0,...more});
  const stop=reason=>stopped=result('review',reason);
  return (view,at,lastInput)=>{
    if(stopped)return stopped;
    if(!Number.isSafeInteger(at) || at<=last)return stop('old-frame');
    last=at;
    if(pending){
      const {step,issued}=pending;
      const first=pending.released===undefined;
      // Start the icon animation window at the first acknowledged release.
      // Pin it once. Neither another observation nor a caller-supplied
      // timestamp may keep a pending transfer alive indefinitely.
      pending.released??=Number.isSafeInteger(lastInput) && lastInput>=issued && lastInput<at ? lastInput : issued;
      pending.acknowledged??=pending.released>issued;
      if(at-pending.released>3500 || at-issued>7500)return stop('loadout-missing-receipt');
      // The very first capture may arrive late or lack its icon samples.
      // Discard only that frame, and only if every visible slot agrees.
      // Never extrapolate a receipt, extend either deadline or retry a drag.
      if(first && pending.acknowledged && at-pending.released<2300 &&
          ((!view?.level && !view?.xpProgress && waitingForTransfer(before,view,step)) ||
           (at-pending.released<650 && clearLoadoutBoard(view) &&
            equalBoard(before,view) && !sample(view,step))))
        return result('wait','loadout-animating');
      if(at-pending.released<1200 && (!view?.level || view.slots?.deployed===null) &&
          (releaseFlash(before,view,pending,at,first) || waitingForTransfer(before,view,step) ||
           pending.acknowledged && at-pending.released<650 && transferHighlight(before,view,step))){
        pending.seen=undefined;
        return result('wait','loadout-animating');
      }
      // A faction banner can temporarily occupy the loot area. It never
      // proves an equip, a clear board or permission to send the next input.
      if(pending.acknowledged && emblems.has(step.item) && at-pending.released<2750 &&
          view?.rewards?.clear===false && view.rewards.readOnly && view.rewards.drops?.length===0 &&
          clearLoadoutBoard({...view,rewards:before.rewards}) && equalBoard(before,view)){
        pending.seen=undefined;
        return result('wait','loadout-emblem-banner');
      }
    }
    if(!clearLoadoutBoard(view) || !equalBoard(before,view)){
      if(!pending)return stop('loadout-board-changed');
      // Identify the first conflicting region without retaining player
      // images. A changed board never authorizes a retry.
      const fields=[];
      if(view?.kind!=='preparation' || view.family!=='currency' || view.language!=='zh' ||
          view.shopOpen!==false || view.shop)fields.push('page');
      if(view?.pendingChoice || view?.alternate || view?.quickEquip || view?.placement?.warnings?.length)
        fields.push('overlay');
      if(!view?.rewards?.clear || view.rewards.drops?.length!==0)fields.push('drops');
      if(view?.boardCoins!==before.boardCoins)fields.push('coins');
      if(view?.level?.capacity!==before.level.capacity)fields.push('level');
      for(const k of ['front','back','bench','deployed','benchUsed'])
        if(view?.slots?.[k]!==before.slots[k])fields.push(k);
      if(JSON.stringify(view?.benchItems)!==JSON.stringify(before.benchItems))fields.push('items');
      return stopped=result('review','loadout-board-changed',{report:{mismatch:fields,
        sinceReleaseMs:at-pending.released,source:pending.step.source}});
    }
    if(pending){
      const {step,icon}=pending;
      const next=sample(view,step);
      if(!next)return stop('loadout-target-changed');
      if(!sameFieldPortrait(before.slots,view.slots,step.row,step.slot)){
        if(pending.acknowledged && at-pending.released<650){
          pending.seen=undefined;
          return result('wait','loadout-animating');
        }
        return stop('loadout-target-changed');
      }
      // Both ends must change. A disappearing item alone could be a tooltip
      // or a different recipient. Never resend a missing transfer.
      const mod=mods.has(step.item);
      if(triple && count===0 && !finishedPiece(next)){
        pending.seen=undefined;
        return result('wait','loadout-receipt');
      }
      const priorItem=steps[count-1]?.step;
      const diceRoll=step.combine && !step.equipped && step.item==='幸运星' &&
        (step.combineWith==='幸运星' || !step.combineWith && priorItem?.item==='幸运星' &&
          priorItem.row===step.row && priorItem.slot===step.slot);
      const rolled=diceRoll && singlePiece(icon) && next.equipped===3 &&
        [0,2,4].every(i=>next.contrast[i]>110) && hasLuckyDie(view.slots,step.row,step.slot);
      const accepted=diceRoll && next.equipped===3 ? rolled : mod ? installedMod(icon,next,tray,step,view.slots) :
        secondRecipe(step) ? secondRecipeReceipt(icon,next,step,view.slots,pending.original) :
        step.equipped ? appended(icon,next,step.equipped) || recenteredPairReceipt(view.slots,step,icon,next) :
        step.combineWith ? singlePiece(next) && distance(icon.badges[2],next.badges[2])>19 :
        next.contrast[2]>110 && distance(icon.badges[2],next.badges[2])>19;
      const removed=icon.column?.length>=step.source-1 ?
        (!next.column?.length || icon.lower===next.lower) &&
        compacted(icon.column,next.column,step.source) : distance(icon.item,next.item)>24;
      // A bond reward can fill the vacant last cell immediately. Return
      // the new item to the caller. No battle or further drag on this plan.
      const replacement=accepted && mod && step.socketEmpty &&
        lastSlotReplaced(icon.column,next.column,step.source);
      const raised=!mod && !step.combine && !accepted && removed && step.equipped && (next.equipped===undefined ||
        next.equipped===step.equipped+1) && matchesRaisedRow(view.slots,step.row,step.slot,icon,step.equipped,step.source,step.item);
      const component=step.equipped===2 && basics.has(step.item);
      const notice=!accepted && !raised && removed && !step.combine && (component || emblems.has(step.item)) &&
        matchesFullRowNotice(view.slots,step,icon,next,component);
      if(!removed && !replacement || !accepted && !raised && !notice) {
        pending.seen=undefined;
        return result('wait','loadout-receipt');
      }
      if(!mod && !step.combine && !matchesWornIcon(view.slots,step.row,step.slot,icon.item,tray,step.equipped)) {
        pending.seen=undefined;
        return result('wait','loadout-icon');
      }
      if(!pending.seen || !sameBadge(pending.seen,next) || mod && !sameSocket(pending.seen,next) ||
          replacement && (!lastSlotReplaced(icon.column,pending.seen.column,step.source) ||
            distance(pending.seen.column.at(-1),next.column.at(-1))>12) ||
          distance(pending.seen.item,next.item)>12){
        pending.seen=next;
        return result('wait','confirm');
      }
      worn.set(step.row+'/'+step.slot,next);
      if(rolled)dice.push({name:step.name,row:step.row,slot:step.slot});
      pending=undefined;
      count++;
      if(replacement)return stopped=result('review','new-gear',{report:{settled:step.item,source:step.source}});
      if(count===steps.length){
        // The random items cannot affect a separate, previously bound
        // wearer. Finish those orders together, then pause before battle.
        if(dice.length)return stopped=result('review','new-gear',{report:{settled:'随便骰子',dice}});
        return stopped=result('done','loadout-complete');
      }
    }
    const {step,icon}=steps[count];
    const current=sample(view,step),target=worn.get(step.row+'/'+step.slot);
    if(!samePlannedGear(steps,count,current))return stop('loadout-source-changed');
    const finishingSocket=socket && count===steps.length-1;
    if(finishingSocket && (!available(current,step) || !current.pair ||
        !current.column?.[step.source-2] || socketScore(current,current.column[step.source-2])<=35))
      return stop('loadout-target-changed');
    if(!sameFieldPortrait(before.slots,view.slots,step.row,step.slot) ||
        mods.has(step.item) && !sameSocket(icon,current) && !(finishingSocket && sameLiftedSocket(icon,current)) ||
        !(target?sameBadge(target,current):available(current,step) &&
          (!(step.equipped || step.combineWith) || sameBadge(icon,current))))return stop('loadout-target-changed');
    if(!count && !prior){prior=view;return result('wait','confirm');}
    if(!count && !sameLoadoutGesture(prior,view,step))return stop('loadout-entry-changed');
    pending={step,icon:current,issued:at};
    if(secondRecipe(step) && step.combine && current.equipped===2){
      const original=readWornPair(view.slots,step.row,step.slot);
      if(original?.right===(step.combineWith??steps[count-1]?.step.item))pending.original=original;
    }
    return result('candidate','verified-loadout',step);
  };
}
