import { shopLabels } from './battle-templates.mjs';
import { checkCurrencyPurchase, createCurrencyShopSearch, currencyBudget } from './currency-coins.mjs';
import { checkCurrencyPlacement } from './currency-roles.mjs';
import { checkCurrencySwap, sameBenchPortrait } from './currency-placement.mjs';
import { checkTrackedGear, knownCurrencyTracking } from './currency-gear.mjs';
import { createCurrencyGather } from './currency-rewards.mjs';

// One reviewed board, one finite plan. A purchase is never retried. Only an
// empty-slot move may be retried, with new evidence of the same portrait.
const integer=(n,min,max)=>Number.isSafeInteger(n) && n>=min && n<=max;
const marks=(s,n)=>typeof s==='string' && s.length===n && /^[+.]+$/.test(s);
const used=s=>s.split('+').length-1;
const set=(s,n,ch)=>s.slice(0,n-1)+ch+s.slice(n);
const rows=v=>v.slots.front+v.slots.back;
const inventory=s=>s && JSON.stringify([s.language,s.offers.map(o=>[o.id,o.name,o.cost]).sort(),
  [...s.soldOut].sort(),[...s.unresolved].sort()]);
const signature=v=>JSON.stringify([v.shopOpen, v.alternate, !!v.quickEquip, inventory(v.shop), v.shop?.coins, v.boardCoins, v.benchItems,
  v.level?.capacity, v.level?.cost, rows(v), v.slots.bench]);

// A node modifier can charge a separate coin without changing the XP button
// or the four experience points gained. Never infer a fee from a shortfall.
function xpDebit(plan) {
  const {xpSurcharge=0}=plan;
  if (xpSurcharge!==0 && !(xpSurcharge===1 && plan.version==='4.8' && plan.runMode==='standard'))
    throw new TypeError('本轮需先核对经验附加扣费。');
  return 4+xpSurcharge;
}

// A single recruit-and-field instruction. Resolve the current shop position
// and price, bench destination, target level and XP budget here, once.
export function resolveCurrencyOrder(plan) {
  if (plan.order===undefined) return plan;
  const {order,before,reserve}=plan;
  const {name,row,slot,levelTo,experienceLeft}=order??{};
  const matches=before?.shop?.offers?.filter(o=>o.name===name && (!order?.id || order.id===o.id));
  const current=before?.level?.capacity;
  if (!order || [plan.buy,plan.deploy,plan.levelTo,plan.maxXp,plan.xpBuys,plan.box,plan.search,plan.refresh].some(v=>v!==undefined) ||
      plan.sell?.length || !integer(current,3,10) || !before.shopOpen || !matches?.length ||
      !['front','back'].includes(row) || !integer(reserve,0,999)) {
    throw new TypeError('核对整备目标、商店、出战行与金币下限。');
  }
  const card=matches[0],at=slot??before.slots[row].indexOf('.')+1;
  const level=levelTo??Math.max(current,before.slots.deployed+1);
  const budget=before.shop.coins-card.cost-reserve;
  if (!integer(level,current,Math.min(10,current+1)) || !integer(budget,0,999) ||
      experienceLeft!==undefined && (level===current || !integer(experienceLeft,1,96))) {
    throw new TypeError('核对当前人口、升级目标与经验缺口。');
  }
  const cost=xpDebit(plan);
  const maxXp=level===current?0:experienceLeft===undefined?Math.min(24,Math.floor(budget/cost)):Math.ceil(experienceLeft/4);
  if (budget<maxXp*cost || level>current && !maxXp) throw new TypeError('当前预算无法完成整条指令。');
  const {order:resolved,...rest}=plan;
  return {...rest,buy:[{id:card.id,name,cost:card.cost}],levelTo:level,maxXp,
    deploy:[{from:card.id,name,row,slot:at}]};
}

// One decision for the node, not one decision per click. The caller supplies
// facts from the board AFTER collecting the drops and opening the local boxes.
// Never infer the interest cap from a previous season or a different mode.
export function reviewCurrencyTurn(plan,{spent=0,returned=0,rolls=0}={}) {
  const {review={},before,finalNode=false,runMode}=plan;
  const needs=[];
  const market=before?.shopOpen ? before.shop : review.shop;
  const coins=integer(market?.coins,0,999)?market.coins+returned-spent:null;
  const budget=review.terms && integer(coins,0,999) ?
    currencyBudget({...review.terms,coins,finalNode:finalNode || runMode==='overclock'}) : undefined;
  const cap=finalNode || runMode==='overclock' ? 0 : budget?.interestCap??review.interestCap;
  const terminal=finalNode || review.node==='boss';
  if(finalNode?review.node!=='final':!['ordinary','boss'].includes(review.node))needs.push('node');
  if(!['collected','none'].includes(review.drops))needs.push('drops');
  if(!['opened','none'].includes(review.boxes) || before?.benchItems?.some(o=>['basic-weapon-box','equipment-box'].includes(o.kind) ||
      !review.checkedItems?.includes(o.slot)))needs.push('boxes');
  if(review.bench!=='checked')needs.push('bench');
  if(review.equipment!=='checked' && !plan.equip)needs.push('equipment');
  if(market?.readOnly!==true || !['en','zh'].includes(market.language) || !integer(market.coins,0,999) ||
      !Array.isArray(market.soldOut) || !Array.isArray(market.unresolved) || !Array.isArray(market.offers) ||
      [...market.soldOut,...market.unresolved,...market.offers.map(x=>x?.id)].sort().join('|')!=='s1|s2|s3|s4|s5' ||
      market.unresolved.length && review.unknownOffersChecked!==true) needs.push('shop');
  if(!integer(cap,0,999) && terminal)needs.push('interest');
  const surplus=budget?.spendWithoutLoss??(integer(cap,0,999) && coins!==null ? Math.max(0,coins-cap) : null);
  const explicit=['no-upgrade','no-target','roll-limit','saving-for-level'].includes(review.hold);
  if(finalNode && review.hold==='saving-for-level')needs.push('final-budget');
  if(terminal && (surplus>=2 || market?.freeRefresh && !rolls) && !explicit &&
      !(plan.search && rolls>=plan.search.limit))needs.push('surplus');
  return {readOnly:true,needs,coins,interestCap:cap,surplus,budget};
}

function clearBoard(v,partial) {
  const s=v?.slots;
  const uncertain=partial && typeof s?.bench==='string' && /^[+.?]{9}$/.test(s.bench) &&
    s.bench.includes('?') && s.benchUsed===null;
  if (v?.kind!=='preparation' || v.family!=='currency' || typeof v.shopOpen!=='boolean' ||
      v.placement?.warnings?.length || v.pendingChoice || s?.readOnly!==true ||
      !marks(s.front,4) || !marks(s.back,6) ||
      !uncertain && (!marks(s.bench,9) || used(s.bench)!==s.benchUsed) || used(s.front+s.back)!==s.deployed ||
      v.level?.readOnly!==true || !integer(v.level.capacity,3,10) || s.deployed>v.level.capacity) return false;
  const t=v.shop;
  if (!v.shopOpen) return t===undefined;
  return ['en','zh'].includes(t?.language) && t.readOnly===true && integer(t.coins,0,999) &&
    Array.isArray(t.unresolved) && (partial || !t.unresolved.length) &&
    t.complete===(t.unresolved.length===0) && Array.isArray(t.soldOut) &&
    Array.isArray(t.offers) && t.offers.every(o=>typeof o?.name==='string' &&
      Object.hasOwn(shopLabels,o.name) && shopLabels[o.name][0]===o.cost) &&
    [...t.soldOut,...t.unresolved,...t.offers.map(o=>o.id)].sort().join('|')==='s1|s2|s3|s4|s5';
}

function compile(plan) {
  const xpCost=xpDebit(plan);
  const {before,buy=[],sell=[],reserve,deploy=[],levelTo=before?.level?.capacity,
    xpBuys,maxXp=xpBuys??0,startBattle=false}=plan;
  if (!['4.7','4.8'].includes(plan.version) || plan.season!=='Voyage Into the Canvas' ||
      !['standard','overclock'].includes(plan.runMode) || plan.pendingChoice!==false ||
      !Array.isArray(sell) || sell.length>8 ||
      !Array.isArray(buy) || buy.length>5 || !integer(reserve,0,999) || !clearBoard(before,!buy.length&&!sell.length) ||
      !Array.isArray(deploy) || deploy.length>9 || !integer(maxXp,0,24) ||
      xpBuys!==undefined && (!integer(xpBuys,1,24) || xpBuys!==maxXp) ||
      !integer(levelTo,before.level.capacity,10) || typeof startBattle!=='boolean' ||
      startBattle && (before.alternate || plan.formationReady!==true || plan.goalConditionsMet!==true)) {
    throw new TypeError('需要当前无待选项的整备图、版本、赛季、模式和完整计划。');
  }
  const steps=[], purchases=new Map(), supplied=new Set();
  if (plan.lock!==undefined) throw new TypeError('先核对本局锁店状态，保留其余决定。');
  if (plan.refresh!==undefined && (plan.search || plan.box!==undefined || startBattle ||
      deploy.length || plan.equip || plan.hide || !before.shopOpen ||
      ![0,2].includes(plan.refresh?.cost) || before.shop?.refreshCost!==plan.refresh.cost ||
      (before.shop.freeRefresh===true)!==(plan.refresh.cost===0))) {
    throw new TypeError('刷新后重新读取商店。先核实实际刷新报价和余额下限。');
  }
  let {front,back,bench}=before.slots;
  let coins=before.shop?.coins ?? before.boardCoins;
  if(plan.box!==undefined) {
    if (buy.length || sell.length || deploy.length || startBattle || plan.equip || plan.search || maxXp ||
        !before.benchItems?.some(o=>o.slot===plan.box && ['basic-weapon-box','equipment-box'].includes(o.kind))) {
      throw new TypeError('先确认基础武器箱的格号，开箱后再按实际选项整备。');
    }
    if(before.shopOpen)steps.push({kind:'hide'});
    steps.push({kind:'box',source:plan.box,item:before.benchItems.find(o=>o.slot===plan.box).kind});
  }
  const zh=(before.shop?.language??before.language)==='zh';
  // On the Chinese board a bench click closes the shop and opens the unit
  // panel in the same gesture. Account for the original shop balance once.
  if(sell.length && before.shopOpen && !zh)steps.push({kind:'hide',coins});
  for (const [index,spec] of sell.entries()) {
    const {from,name,verified,returnEquipment=0}=spec;
    const base=Object.hasOwn(shopLabels,name)?shopLabels[name][0]:undefined;
    const stars=spec.stars??(zh && base===1 && spec.refund===3?2:1);
    const refund=spec.refund===undefined && zh ? (stars===1?base:base===1?3:undefined) : spec.refund;
    const quote=zh ? integer(stars,1,2) && integer(refund,1,5) &&
      (stars===1?base===refund:base===1 && refund===3) && integer(returnEquipment,0,3) :
      stars===1 && returnEquipment===0 && [1,3,4].includes(refund) && base===refund;
    if(!integer(from,1,8) || bench[from-1]!=='+' || !integer(coins,0,999) ||
        verified!==true || !quote || coins+refund>999 || before.benchItems?.some(o=>o.slot===from) ||
        plan.keep?.includes(from) || deploy.some(m=>m.from===from)) {
      throw new TypeError('核对多余替补、保留名单、局内返还报价及占用格。');
    }
    bench=set(bench,from,'.');
    coins+=refund;
    steps.push({kind:'sell',source:from,name,refund,bench,coins,
      ...(zh?{stars,returnEquipment,fromShop:before.shopOpen && index===0}:{})});
  }
  const reopen=sell.length && before.shopOpen && (buy.length || maxXp || plan.search || plan.refresh);
  if (reopen) steps.push({kind:'show',inventory:inventory(before.shop),coins});
  for (const {id,name,cost,afterBench} of buy) {
    if (!before.shopOpen || purchases.has(id) || !bench.includes('.') ||
        !before.shop.offers.some(o=>o.id===id && o.name===name && o.cost===cost) ||
        (coins-=cost)<reserve) throw new TypeError('核对货位、角色、单价、备战席与保留金币。');
    const slot=bench.indexOf('.')+1;
    // Star-ups can remove reviewed copies. Never infer a new unit's identity
    // from a disappearing portrait or an arbitrary change of bench contents.
    const merge=afterBench!==undefined;
    if (merge && (!marks(afterBench,9) || [...afterBench].some((ch,i)=>ch==='+' && bench[i]!=='+'))) {
      throw new TypeError('升星后的备战席只可移除已核实的副本。');
    }
    bench=merge ? afterBench : set(bench,slot,'+');
    if (merge) for (const p of purchases.values()) if (bench[p.slot-1]!=='+') p.slot=null;
    purchases.set(id,{name,slot:merge?null:slot});
    steps.push({kind:'buy',id,name,cost,bench,...(merge?{merge:true}:{})});
  }
  if (levelTo>before.level.capacity || xpBuys) {
    if (!before.shopOpen && (!zh || !integer(coins,0,999)) || before.level.cost!==4 || !maxXp ||
        xpBuys && (levelTo>before.level.capacity+1 || before.level.capacity===10) ||
        coins-reserve<xpCost*(xpBuys??(levelTo-before.level.capacity))) throw new TypeError('核对经验报价、目标等级和次数上限。');
    steps.push({kind:'xp',cost:xpCost,levelTo,...(xpBuys?{quantity:xpBuys}:{})});
    if(xpBuys)coins-=xpCost*xpBuys;
  } else if (maxXp) throw new TypeError('当前已达到目标等级。');
  if (plan.search) {
    if (!before.shopOpen || before.shop.unresolved.length) throw new TypeError('刷新前核实完整货架。');
    const floor=plan.search.reserve??reserve;
    if (floor<reserve) throw new TypeError('搜索不能降低保留金币。');
    steps.push({kind:'search',check:createCurrencyShopSearch({...plan.search,reserve:floor})});
  }
  if (plan.refresh) {
    if(coins-plan.refresh.cost<reserve)throw new TypeError('刷新将突破当前余额下限。');
    steps.push({kind:'refresh',cost:plan.refresh.cost});
  }
  if (before.shopOpen && (!sell.length || reopen) &&
      (deploy.length || startBattle || plan.equip || plan.hide===true)) steps.push({kind:'hide'});
  if (plan.equip!==undefined) {
    const {name,row,slot,tracking,item,equipped,verified}=plan.equip;
    const allowed=checkCurrencyPlacement({version:plan.version,season:plan.season,runMode:plan.runMode,name,row});
    if (verified!==true || !knownCurrencyTracking(tracking) || allowed.status!=='compatible' ||
        !integer(item,1,3) || !integer(equipped,0,2) || !integer(slot,1,6) ||
        before.slots[row]?.[slot-1]!=='+' || deploy.some(m=>m.row===row && m.slot===slot)) {
      throw new TypeError('先确认追踪角色、当前站位、已有件数和所需装备。');
    }
    steps.push({kind:'equip',name,row,slot,tracking,item,equipped});
  }
  for (const move of deploy) {
    const {from,name,row,slot,replace}=move;
    const swap=replace!==undefined;
    const p=purchases.get(from);
    const source=p ? p.slot : from;
    const selected=row==='front'?front:back;
    const role=checkCurrencyPlacement({version:plan.version,season:plan.season,runMode:plan.runMode,
      name,row,detailVerified:move.detailVerified,currentPositions:move.currentPositions});
    if (role.status!=='compatible' || !integer(slot,1,selected.length) || selected[slot-1]!== (swap?'+':'.') ||
        swap && (typeof replace!=='string' || !replace.trim() || replace===name ||
          checkCurrencyPlacement({version:plan.version,season:plan.season,runMode:plan.runMode,
            name:replace,row}).status!=='compatible') ||
        steps.some(s=>s.row===row && s.slot===slot) ||
        !integer(source,1,9) || bench[source-1]!=='+' || supplied.has(source) ||
        (p ? p.name!==name : before.slots.bench[source-1]!=='+' ||
          steps.some(s=>s.kind==='buy' && s.bench[source-1]!=='+')) ||
        !swap && used(front+back)>=levelTo) throw new TypeError('核实备战席来源、可用行、目标位置和升级后人数。');
    supplied.add(source);
    if (swap) {
      steps.push({kind:'swap',name,row,slot,source,replace,bench,field:front+back});
      continue;
    }
    bench=set(bench,source,'.');
    if (row==='front') front=set(front,slot,'+');
    else back=set(back,slot,'+');
    steps.push({kind:'deploy',name,row,slot,source,bench,field:front+back});
  }
  if (startBattle && used(front+back)!==levelTo) throw new TypeError('按计划整备后人数未满。');
  if (!steps.length && !startBattle) throw new TypeError('没有计划中的整备操作。');
  return {steps,reserve,startBattle,maxXp,key:signature(before),partial:!buy.length&&!sell.length,initial:before.slots.bench};
}

function receipt(step,a,b,exchange,gear) {
  if (step.kind==='equip') {
    if (signature(a)===signature(b)) return 'unchanged';
    if (b.quickEquip || gear!=='equipped' || signature({...a,quickEquip:undefined})!==signature(b)) {
      return 'check-equipment';
    }
    return 'ok';
  }
  if (step.kind==='swap') {
    if (signature(a)!==signature(b)) return 'unexpected-swap';
    return exchange==='swapped' ? 'ok' : exchange==='unchanged' ? 'unchanged' : 'check-portraits';
  }
  if (signature(a)===signature(b)) return 'unchanged';
  const sameField=rows(a)===rows(b), sameBench=a.slots.bench===b.slots.bench;
  const sameLevel=a.level.capacity===b.level.capacity;
  switch (step.kind) {
    case 'buy':
      return sameField && sameLevel && step.bench===b.slots.bench &&
        checkCurrencyPurchase(a,b,step.id).status==='debited' ? 'ok':'unexpected-purchase';
    case 'xp':
      return sameField && sameBench && a.shopOpen===b.shopOpen && inventory(a.shop)===inventory(b.shop) &&
        (a.shop?.coins??a.boardCoins)-(b.shop?.coins??b.boardCoins)===step.cost &&
        (sameLevel || b.level.capacity===a.level.capacity+1) ?
        'ok':'unexpected-xp';
    case 'refresh':
      return sameField && sameBench && sameLevel && b.shopOpen &&
        a.shop.coins-b.shop.coins===step.cost && !b.shop.soldOut.length &&
        inventory(a.shop)!==inventory(b.shop) ? 'ok':'unexpected-refresh';
    case 'hide':
      return !b.shopOpen && sameLevel && sameField && sameBench &&
        (b.boardCoins===undefined || b.boardCoins===a.shop.coins) &&
        (step.coins===undefined || step.coins===b.boardCoins) ? 'ok':'unexpected-close';
    case 'sell':
      return !b.shopOpen && sameLevel && sameField && b.slots.bench===step.bench &&
        b.boardCoins===step.coins && b.boardCoins-(step.fromShop?a.shop.coins:a.boardCoins)===step.refund ?
        'ok':'unexpected-sale';
    case 'show':
      return b.shopOpen && sameLevel && sameField && sameBench && b.shop.coins===step.coins &&
        inventory(b.shop)===step.inventory ? 'ok':'unexpected-store';
    case 'deploy':
      return !b.shopOpen && sameLevel && rows(b)===step.field && b.slots.bench===step.bench ?
        'ok':'unexpected-deployment';
  }
}

// Consecutive purchases with distinct, known slots and enough empty seats.
// The runner still binds every input to a new in-game frame. A card in
// flight can cover its price and its destination. Never use such a card
// as the source of another action. Settle the entire group before moving on.
function inspectPurchases(batch,view) {
  const {before,cards,sent}=batch;
  if(!view.shopOpen || view.quickEquip)return 'changed';
  if(!clearBoard(view,true))return 'wait';
  const a=before.shop,b=view.shop;
  const requested=cards.slice(0,sent);
  const ids=new Set(requested.map(c=>c.id));
  const final=cards.at(-1);
  const totals=[0];
  for(const card of requested)totals.push(totals.at(-1)+card.cost);
  if(!totals.includes(a.coins-b.coins) || before.level.capacity!==view.level.capacity ||
      b.soldOut.some(id=>!a.soldOut.includes(id) && !ids.has(id)) ||
      b.offers.some(o=>!a.offers.some(p=>o.id===p.id && o.name===p.name && o.cost===p.cost)))return 'changed';
  if(rows(before)!==rows(view) || b.unresolved.some(id=>!ids.has(id)) ||
      !a.soldOut.every(id=>b.soldOut.includes(id)))return 'wait';
  const previous=before.slots.bench,bench=view.slots.bench;
  for(let i=0;i<previous.length;i++){
    if(previous[i]===bench[i])continue;
    if(previous[i]==='+' || requested.at(-1).bench[i]!=='+')return 'wait';
  }
  if(sent<cards.length) {
    const target=cards[sent];
    return b.offers.some(o=>o.id===target.id && o.name===target.name && o.cost===target.cost)?'next':'wait';
  }
  return b.complete && requested.every(c=>b.soldOut.includes(c.id)) &&
    a.coins-b.coins===totals.at(-1) && bench===final.bench ? 'settled':'wait';
}

// A fixed number of identical XP purchases is distinct from a spending
// ceiling. Repeated levels and trailing balance updates are expected.
// A changed level stops further clicks even if some were budgeted.
function inspectXpGroup(pending,step,view) {
  const {before:a,sent}=pending;
  if(a.shopOpen!==view.shopOpen || view.quickEquip || !view.shopOpen &&
      (!view.rewards?.clear || view.rewards.drops?.length))return 'changed';
  if(inventory(a.shop)!==inventory(view.shop) || rows(a)!==rows(view) ||
      a.slots.bench!==view.slots.bench)return 'changed';
  const coins=view.shop?.coins??view.boardCoins;
  if(!integer(coins,0,999))return 'wait';
  const debit=(a.shop?.coins??a.boardCoins)-coins;
  if(debit<0 || debit>sent*step.cost)return 'changed';
  // With a known separate debit, wait for the full receipt before continuing.
  if(step.cost===5 && debit===sent*5-1)return 'wait';
  if(debit%step.cost)return 'changed';
  if(sent<step.quantity) {
    if(view.level.capacity!==a.level.capacity || view.level.cost!==4)return 'changed';
    if(step.cost===5 && debit!==sent*5)return 'wait';
    return 'next';
  }
  // The new level animation can cover the next price. The group is
  // finished, so no new purchase can use that price as authorization.
  if(debit!==sent*step.cost)return 'wait';
  if(view.level.capacity!==step.levelTo) {
    return view.level.capacity===a.level.capacity?'wait':'changed';
  }
  return 'settled';
}

// The live runner can receive a shopping plan while the store hides loot.
// Look under the store once. Reuse the original plan only when the tray
// was empty and the complete board and shelf still match after reopening.
export function prepareCurrencyTurn(plan) {
  const shopping=plan.order || plan.buy?.length || plan.search || plan.refresh || plan.xpBuys ||
    plan.levelTo>plan.before?.level?.capacity;
  const tray=plan.before?.rewards;
  const checked=['collected','none'].includes(plan.review?.drops);
  const visibleClear=!plan.before?.shopOpen && tray?.readOnly && tray.clear && !tray.drops?.length;
  if (plan.collect || !shopping || visibleClear || checked && !tray) {
    return createCurrencyPreparation(plan,{groupBuys:true});
  }
  const {before,version,season,runMode,pendingChoice}=plan;
  const trade=createCurrencyPreparation({...plan,review:{...plan.review,drops:'none'}},{groupBuys:true});
  let gather=createCurrencyGather({before,version,season,runMode,pendingChoice,collect:true});
  let prefix=0;
  return (view,at)=>{
    if(gather){
      const out=gather(view,at);
      if(out.reason!=='plan-turn' || out.collected>0)return out;
      prefix=out.count;
      gather=undefined;
    }
    const next=trade(view,at);
    return {...next,count:prefix+next.count,collected:0};
  };
}

export function createCurrencyPreparation(input,{groupBuys=false}={}) {
  if(input?.collect===true)return createCurrencyGather(input);
  const resolved=resolveCurrencyOrder(input);
  const plan=groupBuys && input.order?.experienceLeft ?
    {...resolved,xpBuys:resolved.maxXp}:resolved;
  const {steps,reserve,startBattle,maxXp,key,partial,initial}=compile(plan);
  const decision=structuredClone(plan);
  const reference=plan.before.slots;
  const locale=plan.before.shop?.language??plan.before.language??'en';
  const verifiedGap=integer(input.order?.experienceLeft,1,96);
  let last=-1, prior, pending, stopped, index=0, count=0, spent=0, xp=0,rolls=0,searchSpent=0;
  let verified=false,searchBoard,returned=0,retries=0;
  return function check(view,capturedAt) {
    if (stopped) return stopped;
    const result=(mode,reason,extra={})=>({readOnly:true,mode,reason,count,spent,returned,xp,rolls,retries,...extra});
    const stop=(reason,extra)=>stopped=result('review',reason,extra);
    if (!Number.isSafeInteger(capturedAt) || capturedAt<=last) return stop('old-frame');
    last=capturedAt;
    if (pending && capturedAt-pending.at>6500) return stop('missing-receipt');
    const current=steps[index];
    if (pending && current?.kind==='box' && view?.family==='currency' && view.kind==='currencyBox' &&
        view.item===current.item) {
      count++;
      return stop('choose-box-item');
    }
    if (pending && current?.kind==='sell' && view?.family==='currency' && view.kind==='currencyUnit') {
      if (pending.selected) return result('wait','selling');
      const sale=view.sale;
      if ((view.language??'en')!==locale || !sale || sale.slot!==current.source || current.refund!==sale.refund ||
          (locale==='zh' && (sale.stars!==current.stars || sale.equipped!==current.returnEquipment)) ||
          (current.returnEquipment? sale.emptyEquipment!==false : !sale.emptyEquipment) ||
          !sameBenchPortrait(pending.observed,sale,current.source)) return stop('check-sale');
      const twice=prior?.sale && capturedAt-prior.at<=1800;
      prior={sale:true,at:capturedAt};
      if (!twice) return result('wait','confirm-sale');
      count++;
      pending.selected=true;
      pending.at=capturedAt;
      prior=undefined;
      return result('candidate','verified-sale',{...current});
    }
    if (view?.kind!=='preparation' || view.family!=='currency' || view.pendingChoice ||
        view.placement?.warnings?.length) return stop('check-screen');
    if (view.alternate!==decision.before.alternate) return stop('changed-control');
    if ((view.shop?.language??view.language??'en')!==locale &&
        (view.shop?.language || view.shopOpen===false)) return stop('changed-language');
    if (pending?.cards) {
      const status=inspectPurchases(pending,view);
      if(status==='changed')return stop('unexpected-purchase');
      if(status==='next'){
        const next=pending.cards[pending.sent++];
        pending.at=capturedAt;
        prior=undefined;
        return result('candidate','group-purchase',{...next,groupSize:pending.cards.length});
      }
      if(status!=='settled'){
        prior=undefined;
        return result('wait','purchasing');
      }
    }
    // An animation can mask the bottom of the level digit. Use the
    // independent upper stroke reading only inside a funded group, after
    // the first debit, and never to confirm a level or finish the batch.
    if(!view.level && pending && current?.kind==='xp' && pending.sent<current.quantity &&
        view.xpProgress?.interim && view.xpProgress.cost===4 &&
        view.xpProgress.capacity===pending.before.level.capacity &&
        (view.shop?.coins??view.boardCoins)<(pending.before.shop?.coins??pending.before.boardCoins)){
      view={...view,level:view.xpProgress};
    }
    if (!clearBoard(view,partial)) {
      prior=undefined;
      return pending ? result('wait','transition') : stop('unclear-board');
    }
    const observed=view.slots;
    // An unidentified non-source bench tile may contain a consumable. It
    // cannot take part in a purchase, a move, a sale or a star-up.
    if (partial && initial.includes('?')) {
      const bench=[...initial].map((v,i)=>v==='?' ? '?' : view.slots.bench[i]).join('');
      view={...view,slots:{...view.slots,bench}};
    }
    if(pending && current?.kind==='xp' && current.quantity){
      const status=inspectXpGroup(pending,current,view);
      if(status==='changed')return stop('unexpected-xp');
      if(status==='next'){
        pending.sent++;
        pending.at=capturedAt;
        prior=undefined;
        return result('candidate','group-xp',{...current,groupSize:current.quantity});
      }
      if(status!=='settled'){
        prior=undefined;
        return result('wait','purchasing');
      }
    }
    const exchange=pending && steps[index].kind==='swap' ?
      checkCurrencySwap(pending.observed,observed,steps[index]) : undefined;
    const gear=steps[index]?.kind==='equip' ? checkTrackedGear(observed,steps[index],!!view.quickEquip) : undefined;
    const state=signature(view)+(exchange??'')+(gear??'');
    const stable=prior?.state===state && capturedAt-prior.at<=1800;
    prior={state,at:capturedAt};
    // Exact receipt for an interior XP increment. The one permitted change
    // is the expected debit, with a readable price and the same level. Always
    // confirm a new level, all other actions and the last purchase twice.
    const linked=verifiedGap && pending && current?.kind==='xp' &&
      xp+1<maxXp && view.shopOpen &&
      view.level.cost===4 && view.level.capacity===pending.before.level.capacity &&
      view.shop.coins===pending.before.shop.coins-current.cost &&
      signature({...view,shop:{...view.shop,coins:pending.before.shop.coins}})===signature(pending.before);
    if (!stable && !linked) return result('wait','confirm');
    if(pending && current?.kind==='xp' && current.quantity) {
      count+=pending.sent;
      xp+=pending.sent;
      spent+=pending.sent*current.cost;
      index++;
      pending=undefined;
    } else if(pending?.cards){
      count+=pending.sent;
      spent+=pending.cards.reduce((sum,c)=>sum+c.cost,0);
      index+=pending.sent;
      pending=undefined;
    } else if (pending && steps[index].kind!=='search') {
      const step=steps[index];
      const status=receipt(step,pending.before,view,exchange,gear);
      // During the landing animation the exact bench tile disappears
      // before the destination fills. Do not resend a drag in this gap.
      if (step.kind==='deploy' && status==='unexpected-deployment' && !view.shopOpen &&
          !view.quickEquip && !view.alternate && rows(view)===rows(pending.before) &&
          view.slots.bench===step.bench && view.level.capacity===pending.before.level.capacity &&
          view.boardCoins===pending.before.boardCoins && capturedAt-pending.at<3600) {
        pending.landing=true;
        return result('wait','landing');
      }
      if (status==='unchanged') {
        if (pending.landing) return stop('unexpected-deployment');
        if (step.kind==='deploy' && !pending.retry && capturedAt-pending.at>=1800 &&
            !view.shopOpen && !view.quickEquip && !view.alternate &&
            view.slots[step.row][step.slot-1]==='.' && view.slots.bench[step.source-1]==='+' &&
            sameBenchPortrait(pending.observed,observed,step.source)) {
          pending.retry=true;
          pending.at=capturedAt;
          retries++;
          prior=undefined;
          return result('candidate','retry-empty-slot',{...step,retry:true});
        }
        return result('wait','unchanged');
      }
      if (status!=='ok') return stop(status);
      if (step.kind==='sell') {
        if (!pending.selected) return stop('unverified-sale');
        returned+=step.refund;
      }
      count++;
      spent+=step.cost??0;
      if (step.kind==='refresh') {
        rolls++;
        return stop('new-shop');
      }
      if (step.kind==='xp') xp++;
      if (step.kind!=='xp' || view.level.capacity===step.levelTo) index++;
      pending=undefined;
    } else if (!verified && signature(view)!==key) return stop('different-board');
    if (!verified && startBattle) {
      const report=reviewCurrencyTurn(decision);
      const needs=report.needs.filter(n=>n!=='surplus');
      if (needs.length) return stop('check-before-battle',{report});
    }
    verified=true;
    if (steps[index]?.kind==='search') {
      if (!view.shopOpen || view.quickEquip) return stop('check-store');
      const position=JSON.stringify([rows(view),view.slots.bench,view.level.capacity,view.alternate]);
      searchBoard??=position;
      if (position!==searchBoard) return stop('board-changed');
      const search=steps[index].check(view,capturedAt);
      count+=search.count-rolls;
      spent+=search.spent-searchSpent;
      rolls=search.count;
      searchSpent=search.spent;
      if (search.mode==='candidate') {
        pending={at:capturedAt};
        prior=undefined;
        return result('candidate','search',{kind:'refresh',cost:search.cost});
      }
      if (search.mode==='wait') return result('wait',search.reason);
      if (search.mode==='found') return stop('target-found',{hits:search.hits});
      if (search.mode!=='done') return stop(search.reason);
      pending=undefined;
      index++;
    }
    if (index===steps.length) {
      if (startBattle && (view.shopOpen || view.alternate || view.quickEquip ||
          view.slots.deployed!==view.level.capacity)) return stop('check-lineup');
      if (startBattle) {
        const report=reviewCurrencyTurn(decision,{spent,rolls,returned});
        if (view.rewards?.drops?.length) report.needs.push('drops');
        if (view.benchItems?.some(x=>['basic-weapon-box','equipment-box'].includes(x.kind) ||
            !decision.review?.checkedItems?.includes(x.slot))) report.needs.push('boxes');
        if (report.needs.length) return stop('check-before-battle',{report});
      }
      return stopped=result(startBattle?'ready':'done','plan-complete');
    }
    const step=steps[index];
    // Selling can reveal drops that were hidden by the shop. Do not
    // reopen it and execute an obsolete purchase list over visible loot.
    if (step.kind==='show' && view.rewards && (!view.rewards.clear || view.rewards.drops?.length)) {
      return stop('collect-first');
    }
    if (step.kind==='hide' && startBattle && step.coins===undefined) {
      const report=reviewCurrencyTurn(decision,{spent,rolls,returned});
      if (report.needs.length) return stop('check-before-battle',{report});
    }
    if (step.kind==='equip') {
      if (!view.quickEquip || checkTrackedGear(observed,step,true)!=='offered') return stop('check-equipment');
    } else if (view.quickEquip) return stop('unexpected-equipment');
    if (step.kind==='swap' && checkCurrencySwap(observed,observed,step)!=='unchanged') return stop('check-portraits');
    if (step.kind==='box' && !view.benchItems?.some(o=>o.slot===step.source && o.kind===step.item)) {
      return stop('check-box');
    }
    if (['deploy','swap','sell'].includes(step.kind) &&
        view.benchItems?.some(o=>o.slot===step.source)) return stop('bench-item');
    if (step.kind==='sell' && (view.shopOpen!==!!step.fromShop ||
        (view.shopOpen?view.shop.coins:view.boardCoins)!==step.coins-step.refund ||
        !sameBenchPortrait(reference,observed,step.source))) return stop('check-sale');
    if (step.kind==='xp') {
      if(!view.shopOpen && (!view.rewards?.clear || view.rewards.drops?.length))return stop('collect-first');
      if(view.level.cost!==4 || xp>=maxXp)return stop('check-xp');
    }
    if (step.kind==='refresh' && (!view.shopOpen || view.shop.refreshCost!==step.cost ||
        (view.shop.freeRefresh===true)!==(step.cost===0)))return stop('check-refresh');
    if (step.cost) {
      const balance=view.shopOpen?view.shop.coins:step.kind==='xp'?view.boardCoins:undefined;
      if(!integer(balance,0,999) || balance-step.cost*(step.quantity??1)<reserve)return stop('reserve');
    }
    pending={before:structuredClone(view),observed,at:capturedAt};
    prior=undefined;
    if(step.kind==='xp' && step.quantity){
      pending.sent=1;
      return result('candidate','group-xp',{...step,groupSize:step.quantity});
    }
    if(groupBuys && step.kind==='buy' && !step.merge){
      const cards=[];
      for(let i=index;steps[i]?.kind==='buy' && !steps[i].merge;i++)cards.push(steps[i]);
      if(cards.length>1){
        pending.cards=cards;
        pending.sent=1;
        return result('candidate','group-purchase',{...step,groupSize:cards.length});
      }
    }
    return result('candidate','verified-step',{...step,kind:step.kind==='sell'?'inspect-sale':step.kind});
  };
}
