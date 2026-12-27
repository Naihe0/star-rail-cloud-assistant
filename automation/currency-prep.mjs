import { shopLabels } from './battle-templates.mjs';
import { standardGearOptions } from './currency-standard.mjs';
import { checkCurrencyPurchase, createCurrencyShopSearch, currencyBudget, currencyFunding, readXpFraction, verifiedCurrencyOffer } from './currency-coins.mjs';
import { checkCurrencyPlacement } from './currency-roles.mjs';
import { checkCurrencySwap, matchedLanding, retainedPair, relocatedBenchPair, sameBenchPortrait, sameFieldPortrait, sameMergedPortrait, sameSkippedOffer, singleObscuredFieldSlot } from './currency-placement.mjs';
import { benchGearHints, bindTrayComparison, checkTrackedGear, knownCurrencyTracking, knownGearTiles, gearTrayHints, choiceConsumable, tokenOnBoard } from './currency-gear.mjs';
import { createCurrencyGather } from './currency-rewards.mjs';
import { witnessedRedShelf } from './currency-shelf.mjs';
import { createCurrencyLoadout, clearLoadoutBoard, checkLoadoutOrders, isProjector, loadoutLimits } from './currency-loadout.mjs';
import { bindFieldRecipient, sameBenchCopy, stableBenchTwins } from './currency-placement.mjs';

// One reviewed board, one finite plan. A purchase is never retried. Only an
// empty-slot move may be retried, with new evidence of the same portrait.
const integer=(n,min,max)=>Number.isSafeInteger(n) && n>=min && n<=max;
const marks=(s,n)=>typeof s==='string' && s.length===n && /^[+.]+$/.test(s);
const used=s=>s.split('+').length-1;
const set=(s,n,ch)=>s.slice(0,n-1)+ch+s.slice(n);
const rows=v=>v.slots.front+v.slots.back;
// Generate decision notes once on a returned board, never on an animation
// or mid-batch. No plan fields or input coordinates are inferred here.
export function currencyBoardNotes(v,scope) {
  if(v?.kind!=='preparation' || v.family!=='currency' || !v.slots?.readOnly ||
      (v.shopOpen?v.shop?.language:v.language)!=='zh' || v.pendingChoice || v.quickEquip ||
      v.placement?.warnings?.length || v.assist || v.ui?.covered)return;
  if(v.alternate)return v.shopOpen && v.redShelf?.readOnly ?
    {readOnly:true,specials:v.redShelf.cards} : undefined;
  const items=knownGearTiles(v.slots);
  const notes={};
  if(v.benchUpgrades?.readOnly && Object.keys(v.benchUpgrades.bySlot??{}).length)
    notes.benchStars={...v.benchUpgrades.bySlot};
  const coins=v.shopOpen?v.shop?.coins:v.boardCoins;
  if(scope?.version==='4.8' && scope.runMode==='standard' && scope.season==='Voyage Into the Canvas' &&
      !v.entering && v.level?.cost===4 && integer(coins,0,999) && [0,1].includes(scope.xpSurcharge??0)){
    const xp=readXpFraction(v.slots,v.level.capacity);
    if(xp){
      const {current,target}=xp,experienceLeft=target-current;
      const {xpBuys,xpCost,shortfall}=currencyFunding({coins,experienceLeft,xpSurcharge:scope.xpSurcharge??0});
      notes.levelBudget={readOnly:true,current,target,experienceLeft,xpBuys,xpCost,coins,shortfall,
        xpSurcharge:scope.xpSurcharge??0};
    }
  }
  if(v.shopOpen===false && v.rewards?.readOnly && v.rewards.clear && !v.rewards.drops?.length){
    const choices=['幻造·主角光环','特权赋予卡','好运令牌'].filter(item=>
      tokenOnBoard(v.slots,item,true)!==tokenOnBoard(v.slots,item,false));
    if(choices.length===1){
      notes.choiceItem=choices[0];
      notes.choiceReminder='第 4 格可单独用 loadout，确认受益角色后填写 item、name、row、slot、verified，不传 from。'+
        (choices[0]==='特权赋予卡'?'核实目标三件装备并加 equipped:3。':'')+'使用后查看新选择。';
    }
  }
  const benchGear=benchGearHints(v.slots);
  if(benchGear){
    notes.benchGear=benchGear;
    notes.saleReminder='备战席可能带装备。出售前核实格号和件数，sell 对应项填整数 returnEquipment，返还后重新核对背包。';
  }
  const tray=gearTrayHints(v.slots);
  if(tray)notes.tray=tray;
  if(tray?.tagged.length && scope?.version==='4.8' && scope.runMode==='standard')
    notes.taggedRecipe='红标配方不全时，点左侧阿哈头像，查「推荐」中的合成按钮。';
  if(items && Object.keys(items).length){
    notes.gear=items;
    if(v.shopOpen && !bindTrayComparison(v.slots,[]))notes.recheckAfterClose=true;
    if(!notes.recheckAfterClose && (!tray || tray.wholeColumn)){
      const options=standardGearOptions(scope,items,tray?.tagged);
      if(options)notes.gearOptions=options;
    }
  }
  if(v.shopOpen && v.shop?.readOnly){
    if(v.redShelf?.readOnly)notes.specials=v.redShelf.cards;
    if(v.mergeOffers?.readOnly && v.mergeOffers.ids?.length)notes.checkAfterBench=v.mergeOffers.ids;
    if(v.mergeOffers?.readOnly && v.mergeOffers.crescent?.length)
      notes.copyReminder=v.mergeOffers.crescent.join('、')+' 星神★阿哈有月牙标记。核实场上本体，若直接叠加，afterBench 保留购买前九格。';
    const missing=v.shop.unresolved;
    if(missing?.length)notes.checkSlots=missing;
    if(v.shop.refreshCost===0 && v.shop.freeRefresh===true)notes.freeRefresh=true;
  }
  if(Object.keys(notes).length)return {readOnly:true,...notes};
}

const inventory=s=>s && JSON.stringify([s.language,s.offers.map(o=>[o.id,o.name,o.cost]).sort(),
  [...s.soldOut].sort(),[...s.unresolved].sort()]);
// An exact last XP debit can turn all remaining prices red. Newly unreadable
// prices are tolerable only for unaffordable cards, never as proof of a buy.
function sameXpShelf(a,b) {
  if(inventory(a)===inventory(b))return true;
  if(!a || !b || a.language!=='zh' || b.language!=='zh' || !b.refreshDisabled ||
      !integer(b.coins,0,1) || a.coins<=b.coins || b.refreshCost!==undefined)return false;
  return a.soldOut.length===b.soldOut.length && a.soldOut.every(id=>b.soldOut.includes(id)) &&
    a.unresolved.every(id=>b.unresolved.includes(id)) &&
    a.offers.every(o=>b.offers.some(t=>t.id===o.id && t.name===o.name && t.cost===o.cost) ||
      o.cost>b.coins && b.unresolved.includes(o.id));
}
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
export function reviewCurrencyTurn(plan,{spent=0,returned=0}={}) {
  const {review={},before,finalNode=false,runMode}=plan;
  const needs=[];
  const market=before?.shopOpen ? before.shop : review.shop;
  const coins=integer(market?.coins,0,999)?market.coins+returned-spent:null;
  const budget=review.terms && integer(coins,0,999) ?
    currencyBudget({...review.terms,coins,finalNode:finalNode || runMode==='overclock'}) : undefined;
  const cap=finalNode || runMode==='overclock' ? 0 : budget?.interestCap??review.interestCap;
  // After the difficulty choice, an encounter has a regular shop and
  // battle. A choice screen or the final battle must never use this path.
  const encounter=review.node==='encounter' && plan.version==='4.8' && runMode==='standard' &&
    plan.pendingChoice===false && before?.family==='currency' && before.kind==='preparation' && !before.pendingChoice;
  if(finalNode?review.node!=='final':!encounter && !['ordinary','boss'].includes(review.node))needs.push('node');
  if(!['collected','none'].includes(review.drops))needs.push('drops');
  if(!['opened','none'].includes(review.boxes) || before?.benchItems?.some(o=>['basic-weapon-box','equipment-box'].includes(o.kind) ||
      !review.checkedItems?.includes(o.slot)))needs.push('boxes');
  if(review.bench!=='checked')needs.push('bench');
  if(review.equipment!=='checked' && !plan.equip)needs.push('equipment');
  if(market?.readOnly!==true || !['en','zh'].includes(market.language) || !integer(market.coins,0,999) ||
      !Array.isArray(market.soldOut) || !Array.isArray(market.unresolved) || !Array.isArray(market.offers) ||
      [...market.soldOut,...market.unresolved,...market.offers.map(x=>x?.id)].sort().join('|')!=='s1|s2|s3|s4|s5' ||
      market.unresolved.length && review.unknownOffersChecked!==true) needs.push('shop');
  // Budget facts are optional. The caller decides whether to spend more.
  const surplus=budget?.spendWithoutLoss??(integer(cap,0,999) && coins!==null ? Math.max(0,coins-cap) : null);
  return {readOnly:true,needs,coins,interestCap:cap,surplus,budget};
}

function clearBoard(v,partial,allowUnknownOffers=partial) {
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
    Array.isArray(t.unresolved) && (allowUnknownOffers || !t.unresolved.length) &&
    t.complete===(t.unresolved.length===0) && Array.isArray(t.soldOut) &&
    Array.isArray(t.offers) && t.offers.every(o=>verifiedCurrencyOffer(o,t.language)) &&
    [...t.soldOut,...t.unresolved,...t.offers.map(o=>o.id)].sort().join('|')==='s1|s2|s3|s4|s5';
}

// Hover effects can cover one price between a reviewed complete shelf and
// the first live frame. Only wait for that exact shelf to become readable.
function obscuredOffer(before,v) {
  const a=before?.shop,b=v?.shop;
  if(!a?.complete || !v?.shopOpen || !clearBoard(v,true) || b.unresolved.length!==1 ||
      b.language!==a.language || b.coins!==a.coins ||
      b.freeRefresh!==a.freeRefresh || b.refreshCost!==a.refreshCost)return false;
  const hidden=a.offers.find(o=>o.id===b.unresolved[0]);
  if(!hidden)return false;
  return signature(before)===signature({...v,shop:{...b,unresolved:[],offers:[...b.offers,hidden]}});
}

function obscuredField(before,v) {
  if(!singleObscuredFieldSlot(v) || !v.shopOpen || !before?.shopOpen || !before.shop?.complete ||
      before.shop.coins!==v.shop.coins || before.shop.locked!==v.shop.locked ||
      before.shop.refreshCost!==v.shop.refreshCost || before.shop.freeRefresh!==v.shop.freeRefresh ||
      before.level?.capacity!==v.level.capacity || before.level?.cost!==v.level.cost ||
      before.slots.bench!==v.slots.bench || inventory(before.shop)!==inventory(v.shop) ||
      JSON.stringify(before.benchItems)!==JSON.stringify(v.benchItems))return false;
  return [...rows(v)].every((ch,i)=>ch==='?' || ch===rows(before)[i]);
}

// A refresh can show a special card or grey out unaffordable units. Two
// stable reads with a changed shelf and exact charge verify the refresh
// only. Stop before any automatic reroll, including a free one.
function changedPartialShelf({before:a,cost},v,reviewedOpening=false,redReceipt=false) {
  const s=v.shop;
  return a?.shopOpen && (a.shop.complete || reviewedOpening && (cost===0 || redReceipt && cost===2)) &&
    s?.language==='zh' && a.shop.language===s.language &&
    !v.quickEquip && s.unresolved?.length && clearBoard(v,false,true) && !s.soldOut.length &&
    a.shop.coins-s.coins===cost && rows(a)===rows(v) && a.slots.bench===v.slots.bench &&
    a.level.capacity===v.level.capacity && (reviewedOpening ? replacedOffers(a.shop,s)>=2 :
      s.offers.filter(o=>!a.shop.offers.some(old=>old.id===o.id && old.name===o.name)).length>=2);
}

// A named red card is not a recruit. For one paid reroll require the
// label and price bound by this frame's detector, plus four verified
// recruits. Never infer an unknown card's identity from a JSON report.
function paidRedOpening(v,floor) {
  const s=v?.shop,red=witnessedRedShelf(s);
  if(!v.shopOpen || !red || red!==v.redShelf || red.cards.length!==1 ||
      s?.language!=='zh' || s.complete!==false || s.readOnly!==true ||
      s.unresolved?.length!==1 || s.unresolved[0]!=='s5' || s.soldOut?.length!==0 ||
      s.refreshCost!==2 || s.freeRefresh!==false || s.locked!==false ||
      !integer(s.coins,2,999) || s.coins-2<floor || s.offers?.length!==4 ||
      !s.offers.every((o,i)=>o.id==='s'+(i+1) && verifiedCurrencyOffer(o,'zh')))return;
  const card=red.cards[0];
  if(card.id==='s5' && card.name && integer(card.quote,1,99))return [card.name,card.quote].join('/');
}

// A formerly hidden label coming into focus does not prove a reroll.
function replacedOffers(a,b) {
  return a.offers.filter(old=>b.offers.some(o=>o.id===old.id && o.name!==old.name)).length;
}

// A purchase may turn unrelated, now unaffordable prices red. Only
// acknowledge the original transaction. Never reconstruct those offers
// or authorize any follow-up input from an incomplete shelf.
function paidWithDimmedPrices(a,b,step) {
  const x=a.shop,y=b.shop;
  return x?.language==='zh' && y?.language==='zh' && x.complete && b.shopOpen &&
    !b.quickEquip && clearBoard(b,false,true) && !y.complete && y.unresolved.length>0 &&
    x.coins-y.coins===step.cost && rows(a)===rows(b) && b.slots.bench===step.bench &&
    a.level.capacity===b.level.capacity && y.soldOut.includes(step.id) &&
    y.soldOut.length===x.soldOut.length+1 && x.soldOut.every(id=>y.soldOut.includes(id)) &&
    y.unresolved.every(id=>x.offers.some(o=>o.id===id && !o.variablePrice &&
      o.cost>y.coins && o.cost<=x.coins)) &&
    y.offers.every(o=>x.offers.some(p=>p.id===o.id && p.name===o.name && p.cost===o.cost));
}

const purchaseReport=(step,a,b)=>({id:step.id,quoted:step.cost,
  debit:a.shop.coins-b.shop.coins,benchMatched:step.bench===b.slots.bench,
  visible:b.shop.offers.find(o=>o.id===step.id) ?? null,
  ...(b.shop.unresolved.length?{unresolved:[...b.shop.unresolved]}:{})});

// A single reviewed red offer may remain visible while the only shop
// action is closing it. Never use this exception to buy, level or roll.
function inertRedOffer(plan) {
  const {before,review}=plan,shop=before?.shop,red=before?.redShelf;
  const id=shop?.unresolved?.[0];
  return plan.version==='4.8' && plan.runMode==='standard' && before?.shopOpen &&
    shop?.language==='zh' && shop.complete===false && shop.unresolved?.length===1 &&
    red?.readOnly===true && red.kind==='shop-effect' && red.cards?.length===1 && red.cards[0]?.id===id &&
    review?.unknownOffersChecked===true && ['none','collected'].includes(review.drops) &&
    !plan.buy?.length && !plan.sell?.length && !plan.order && !plan.xpBuys && !plan.maxXp &&
    (plan.levelTo===undefined || plan.levelTo===before.level?.capacity) && !plan.search && !plan.refresh &&
    sameSkippedOffer(before.slots,before.slots,id);
}

function compile(plan) {
  const xpCost=xpDebit(plan);
  const {before,buy=[],sell=[],reserve,deploy=[],levelTo=before?.level?.capacity,
    xpBuys,maxXp=xpBuys??0,startBattle=false}=plan;
  // An investment can credit the shop on a level change. Only accept the
  // named, reviewed effect for a fixed batch ending exactly one level up.
  const xpCredit=plan.xpLevelBonus==='奇美成长记'?6:0;
  if(plan.xpLevelBonus!==undefined && (!xpCredit || plan.version!=='4.8' ||
      plan.runMode!=='standard' || !xpBuys || levelTo!==before?.level?.capacity+1))
    throw new TypeError('升级返金需要已确认的奇美成长记、准确购买次数和下一级目标。');
  // Opening a Chinese unit detail closes the shelf. A reviewed special
  // offer cannot be a target or change the sale quote. Keep the entire
  // bench mandatory and require the original shelf signature on entry.
  const partial=!buy?.length&&!sell?.length;
  const saleOnlyShelf=!!(sell?.length && !buy?.length && !plan.refresh && !plan.search &&
    !maxXp && before?.shopOpen && before.shop?.language==='zh' && before.shop.unresolved?.length &&
    plan.review?.unknownOffersChecked===true && ['none','collected'].includes(plan.review.drops));
  const ignored=before?.shop?.unresolved?.[0];
  // A single explicitly ignored offer may accompany a fixed XP purchase
  // or an ordinary sale. Reopening must prove the same shelf and balance
  // before any buy. No estimate, refresh or returned equipment here.
  const skipped=plan.hide===true && inertRedOffer(plan) ? ignored :
    buy?.length && Array.isArray(sell) && !sell.some(s=>s?.returnEquipment) &&
    (!maxXp || xpBuys>0) && !plan.search && !plan.refresh &&
    plan.version==='4.8' && plan.runMode==='standard' && before?.shop?.language==='zh' &&
    before.shop.unresolved?.length===1 && plan.review?.unknownOffersChecked===true &&
    ['none','collected'].includes(plan.review.drops) &&
    sameSkippedOffer(before.slots,before.slots,ignored) ? ignored : undefined;
  if(before?.shopOpen && before.shop?.language==='zh' && before.shop.unresolved?.length &&
      Array.isArray(buy) && buy.length && !skipped){
    const conflicts=[];
    if(Array.isArray(sell) && sell.some(s=>s?.returnEquipment))
      conflicts.push('出售会退回装备，先单独提交已核实的卖出计划，再按新棋盘购买');
    if(plan.refresh || plan.search)conflicts.push('先结束本批，再核实新货架');
    if(maxXp && !xpBuys)conflicts.push('升级需核准笔数 xpBuys');
    if(before.shop.unresolved.length>1)conflicts.push('多个特殊或未识别货位不能跳过购买');
    else if(plan.review?.unknownOffersChecked!==true)
      conflicts.push('确认该格和掉落情况后，将 review.unknownOffersChecked 设为 true，仅买其余角色');
    if(conflicts.length)throw TypeError('待核货位 '+before.shop.unresolved.join('、')+'。'+conflicts.join('。')+'。');
  }
  const allowUnknown=partial||saleOnlyShelf||!!skipped;
  if (!['4.7','4.8'].includes(plan.version) || plan.season!=='Voyage Into the Canvas' ||
      !['standard','overclock'].includes(plan.runMode) || plan.pendingChoice!==false ||
      !Array.isArray(sell) || sell.length>8 ||
      !Array.isArray(buy) || buy.length>5 || !integer(reserve,0,999) || !clearBoard(before,partial,allowUnknown) ||
      !Array.isArray(deploy) || deploy.length>9 || !integer(maxXp,0,24) ||
      xpBuys!==undefined && (!integer(xpBuys,1,24) || xpBuys!==maxXp) ||
      !integer(levelTo,before.level.capacity,10) || typeof startBattle!=='boolean' ||
      startBattle && (before.alternate || plan.formationReady!==true || plan.goalConditionsMet!==true)) {
    if(before?.kind==='preparation' && !before.level)
      throw new TypeError('当前画面未读到等级。等升级动画结束后复核棋盘，本批尚未执行。');
    if(!allowUnknown && sell?.length && !buy?.length && before?.shop?.unresolved?.length &&
        (plan.search || plan.refresh) && clearBoard(before,partial,true))
      throw new TypeError('待核货位 '+before.shop.unresolved.join('、')+'。本批尚未执行，核实掉落和货架后单独出售，再按新余额搜牌。');
    throw new TypeError('需要当前无待选项的整备图、版本、赛季、模式和完整计划。');
  }
  const steps=[], purchases=new Map(), supplied=new Set();
  // A numeric source normally names a reserve from the initial frame.
  // Track first assignments separately so a vacated or recycled square
  // can never silently identify a different purchase.
  const arrivals=new Map();
  const moves=plan.benchMoves??[];
  if(plan.benchMoves!==undefined && (!Array.isArray(moves) || !integer(moves.length,1,3) ||
      plan.version!=='4.8' || plan.runMode!=='standard' || (before.shop?.language??before.language)!=='zh' ||
      plan.box!==undefined || plan.refresh || plan.search || plan.equip || plan.loadout || plan.order ||
      plan.collect || before.alternate || before.benchItems?.length || before.quickEquip ||
      !['none','collected'].includes(plan.review?.drops)))
    throw TypeError('备战席保留位需要普通整备图、已收取的奖励和一至三个明确空位。');
  if (plan.lock!==undefined) throw new TypeError('先核对本局锁店状态，保留其余决定。');
  // An ordinary search may stop on its first new shelf. Finish an
  // unconditional deployment before opening that decision boundary,
  // just as for a single refresh. Preserve conditional battle plans.
  const canReopen=plan.version==='4.8' && plan.runMode==='standard' &&
    before.shop?.language==='zh' && before.shop.complete &&
    ['none','collected'].includes(plan.review?.drops) && (!maxXp || xpBuys);
  const searchLast=!!(deploy.length && plan.search && canReopen && !before.alternate &&
    !plan.hide && !plan.equip && !startBattle && before.shop.locked===false &&
    (before.shop.refreshCost===0 && before.shop.freeRefresh===true ||
     before.shop.refreshCost===2 && before.shop.freeRefresh===false && plan.search.paidCost===2));
  const rollLast=searchLast || !!(deploy.length && plan.refresh);
  let deferredSearch;
  if(rollLast && (!canReopen ||
      before.alternate && !(before.alternate==='protagonist' && plan.refresh?.cost===0)))
    throw new TypeError('上阵后刷新需先核实本轮完整商店、奖励和准确经验购买次数。');
  if (plan.refresh!==undefined && (plan.search || plan.box!==undefined || startBattle ||
      plan.equip || plan.hide || !before.shopOpen ||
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
    const seen=before.benchUpgrades?.bySlot?.[from];
    if(zh && from===9)throw TypeError('第 9 格受出售面板遮挡。有空位时用单独一批 benchMoves 把该替补移到 1 至 8 格，再按新棋盘决定是否出售。');
    if(zh && seen>stars){
      const others=sell.filter(s=>s && integer(s.from,1,8) && s.from!==from &&
        before.benchUpgrades.bySlot[s.from]>1)
        .map(s=>`第 ${s.from} 格 ${before.benchUpgrades.bySlot[s.from]} 星`);
      throw new TypeError(`备战席第 ${from} 格有 ${seen} 星标记，已阻止按 ${stars} 星出售。`+
        (others.length?`同批还包括${others.join('、')}。`:'')+'请重新核对保留名单与返还报价。');
    }
    if(integer(from,1,8) && deploy.some(m=>m?.from===from))
      throw new TypeError(`备战席第 ${from} 格同时用于出售和上阵。普通新购角色用商店货位 s1 到 s5 指定，升星换位后先核实落点。`);
    const refund=spec.refund===undefined && zh ? (stars===1?base:base===1?3:undefined) : spec.refund;
    // Only the observed two-star prices. Never extrapolate higher tiers.
    const quote=zh ? integer(stars,1,2) && integer(refund,1,11) &&
      (stars===1?base===refund:({1:3,2:5,3:8,4:11})[base]===refund) && integer(returnEquipment,0,3) :
      stars===1 && returnEquipment===0 && [1,3,4].includes(refund) && base===refund;
    if(!integer(from,1,8) || bench[from-1]!=='+' || !integer(coins,0,999) ||
        verified!==true || !quote || coins+refund>999 || before.benchItems?.some(o=>o.slot===from) ||
        plan.keep?.includes(from)) {
      throw new TypeError('核对多余替补、保留名单、局内返还报价及占用格。');
    }
    bench=set(bench,from,'.');
    coins+=refund;
    steps.push({kind:'sell',source:from,name,refund,bench,coins,
      ...(zh?{stars,returnEquipment,fromShop:before.shopOpen && index===0}:{})});
  }
  // If the stated reason for selling is the next deployment, require
  // the full cost now. A promising but uncollected drop is not a quote.
  const fund=plan.review?.fundLevel;
  if(fund!==undefined && sell.length){
    if(!integer(fund?.experienceLeft,1,96) || before.level.cost!==4 ||
        before.level.capacity>=10 || fund.levelTo!==before.level.capacity+1 ||
        !integer(fund.from,1,9) || bench[fund.from-1]!=='+' ||
        before.benchItems?.some(x=>x.slot===fund.from) || !plan.keep?.includes(fund.from) ||
        plan.search || plan.refresh || !buy.every(o=>integer(o?.cost,0,999)) ||
        xpBuys && xpBuys!==Math.ceil(fund.experienceLeft/4))
      throw TypeError('为升级卖人需核实下一级、经验缺口、保留的上阵位和固定开销。随机刷新另算。');
    const f=currencyFunding({coins:before.shop?.coins??before.boardCoins,reserve,
      experienceLeft:fund.experienceLeft,xpSurcharge:xpCost-4,
      purchases:buy.reduce((s,o)=>s+o.cost,0),sales:steps.filter(s=>s.kind==='sell')
        .map(s=>({from:s.source,refund:s.refund}))});
    if(!f.feasible)throw TypeError('升级需 '+f.xpCost+' 金。卖完仍差 '+f.shortfall+' 金。');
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
    if(!merge && before.slots.bench[slot-1]==='.')
      arrivals.set(slot,arrivals.has(slot)?null:purchases.get(id));
    steps.push({kind:'buy',id,name,cost,bench,...(merge?{merge:true}:{})});
  }
  if (levelTo>before.level.capacity || xpBuys) {
    if (!before.shopOpen && (!zh || !integer(coins,0,999)) || before.level.cost!==4 || !maxXp ||
        xpBuys && (levelTo>before.level.capacity+1 || before.level.capacity===10) ||
        coins-reserve<xpCost*(xpBuys??(levelTo-before.level.capacity))) throw new TypeError('核对经验报价、目标等级和次数上限。');
    steps.push({kind:'xp',cost:xpCost,levelTo,...(xpBuys?{quantity:xpBuys}:{}),
      ...(xpCredit?{levelCredit:xpCredit}:{})});
    if(xpBuys)coins-=xpCost*xpBuys;
    // Never fund the XP order with a prospective credit. Later checks
    // still require the actual balance, unchanged shelf and confirmed level.
    coins+=xpCredit;
  } else if (maxXp) throw new TypeError('当前已达到目标等级。');
  if (plan.search) {
    const floor=plan.search.reserve??reserve;
    if (floor<reserve) throw new TypeError('搜索不能降低保留金币。');
    const shop=before.shopOpen ? before.shop : plan.review?.shop;
    if(!before.shopOpen){
      // A closed shop may be inspected and searched in one plan. Bind
      // its last fully verified inventory, reserve and quote. No buy,
      // sale or refresh on a newly revealed or changed shelf.
      if(steps.length || deploy.length || plan.hide || plan.equip || plan.refresh || startBattle ||
         !zh || before.alternate || before.quickEquip || before.benchItems?.length ||
         before.rewards?.readOnly!==true || !before.rewards.clear || before.rewards.drops?.length!==0 ||
         plan.version!=='4.8' || plan.runMode!=='standard' || shop?.language!=='zh' ||
         !clearBoard({...before,shopOpen:true,shop},false) || shop.coins!==coins ||
         shop.locked!==false || !(shop.freeRefresh===true && shop.refreshCost===0 ||
           shop.freeRefresh===false && shop.refreshCost===2 && plan.search.paidCost===2))
        throw new TypeError('闭店搜牌需要同余额的完整 review.shop 或本次收店回执、准确报价与独立搜索计划。也可先用 collect:true 开店。');
      steps.push({kind:'show',inventory:inventory(shop),coins,afterDeploy:true,searchQuote:shop.refreshCost});
    }
    const free=plan.version==='4.8' && plan.runMode==='standard' && shop.language==='zh' &&
      shop.freeRefresh===true && shop.refreshCost===0;
    // A seven-roll grant is free only. Never turn the caller's fallback
    // quote into seven paid rolls, even if the quote changes before input.
    const search={...plan.search,reserve:floor};
    if(free && search.limit===7 && search.paidCost===2)delete search.paidCost;
    const check=createCurrencyShopSearch(search);
    if (shop.unresolved.length) {
      // A reviewed gap can shorten a standalone search to ONE roll.
      // Only a separately verified fifth red offer permits a paid quote.
      // Both live frames must still carry its bound illustration and label.
      // The resulting shelf is a new decision, even on another free quote.
      const paid=!free && plan.version==='4.8' && plan.runMode==='standard' && search.paidCost===2 &&
        paidRedOpening(before,floor);
      if(!(free || paid) || !partial || steps.length || startBattle || plan.hide || plan.equip || deploy.length ||
          before.alternate || before.quickEquip || before.benchItems?.length || !clearBoard(before,false,true) ||
          shop.unresolved.length!==1 || shop.offers.length!==4 || shop.coins<floor ||
          !['none','collected'].includes(plan.review?.drops) || plan.review?.unknownOffersChecked!==true ||
          !sameSkippedOffer(before.slots,before.slots,ignored))
        throw new TypeError('刷新前核实完整货架。单个未识别货位只支持单独免费刷新一次。付费特例要求第五格红牌名称和报价均已核实。');
      if(shop.offers.some(o=>search.targets.includes(o.name)))
        throw new TypeError('货架上已有搜索目标，先核对目标货位。');
      steps.push({kind:'refresh',cost:paid?2:0,openingGap:ignored,...(paid?{redQuote:paid,floor}:{})});
    } else if(searchLast)deferredSearch={kind:'search',check};
    else steps.push({kind:'search',check});
  }
  if (plan.refresh) {
    if(coins-plan.refresh.cost<reserve)throw new TypeError('刷新将突破当前余额下限。');
    if(!rollLast)steps.push({kind:'refresh',cost:plan.refresh.cost});
  }
  if (before.shopOpen && (!sell.length || reopen) &&
      (deploy.length || moves.length || startBattle || plan.equip || plan.hide===true))
    steps.push({kind:'hide',...(rollLast?{coins}:{})});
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
    // Reuse one returned portrait only immediately after its verified
    // exchange. A shop purchase may have occupied a previously empty
    // reserve. That arrival is no longer the person in this square.
    const previous=steps.at(-1);
    const displaced=zh && plan.version==='4.8' && plan.runMode==='standard' &&
      integer(from,1,9) && previous?.kind==='swap' && !previous.displaced &&
      previous.source===from && previous.replace===name &&
      supplied.has(from) && !sell.some(s=>s.from===from);
    const arrival=zh && plan.version==='4.8' && plan.runMode==='standard' &&
      !swap && !displaced && integer(from,1,9) && arrivals.get(from);
    const p=arrival && arrival.slot===from ? arrival : purchases.get(from);
    const source=p ? p.slot : from;
    const selected=row==='front'?front:back;
    const role=checkCurrencyPlacement({version:plan.version,season:plan.season,runMode:plan.runMode,
      name,row,detailVerified:move.detailVerified,currentPositions:move.currentPositions});
    if(role.status==='blocked' && Object.hasOwn(shopLabels,name)) {
      const side=r=>r==='front'?'前排':'后排';
      throw new TypeError(`${name}计划上${side(row)}，${role.source==='detail'?'本局详情':'图鉴'}记录的生效位置是${role.positions.map(side).join('、')}。请核实角色形态和站位。`);
    }
    if (role.status!=='compatible' || !integer(slot,1,selected.length) || selected[slot-1]!== (swap?'+':'.') ||
        swap && (typeof replace!=='string' || !replace.trim() || replace===name ||
          checkCurrencyPlacement({version:plan.version,season:plan.season,runMode:plan.runMode,
            name:replace,row}).status!=='compatible') ||
        steps.some(s=>s.row===row && s.slot===slot) ||
        !integer(source,1,9) || bench[source-1]!=='+' || supplied.has(source) && !displaced ||
        !displaced && (p ? p.name!==name : before.slots.bench[source-1]!=='+' ||
          steps.some(s=>s.kind==='buy' && s.bench[source-1]!=='+')) ||
        !swap && used(front+back)>=levelTo) throw new TypeError('核实备战席来源、可用行、目标位置和升级后人数。');
    supplied.add(source);
    if (swap) {
      steps.push({kind:'swap',name,row,slot,source,replace,bench,field:front+back,...(displaced?{displaced:true}:{})});
      continue;
    }
    bench=set(bench,source,'.');
    if (row==='front') front=set(front,slot,'+');
    else back=set(back,slot,'+');
    steps.push({kind:'deploy',name,row,slot,source,bench,field:front+back,...(displaced?{displaced:true}:{})});
  }
  // A move out of the obscured ninth seat is a separate reviewed turn.
  // Neither path may displace a unit, authorize a sale or reuse a landing.
  for(const move of moves){
    const {from,to,name,verified}=move??{};
    const expose=from===9 && integer(to,1,8) && moves.length===1 &&
      !steps.some(s=>s.kind!=='hide') && !startBattle && !plan.keep?.includes(from);
    if(verified!==true || !(expose || (integer(from,1,6) && integer(to,7,9))) ||
        typeof name!=='string' || !Object.hasOwn(shopLabels,name) ||
        before.slots.bench[from-1]!=='+' || before.slots.bench[to-1]!=='.' ||
        bench[from-1]!=='+' || bench[to-1]!=='.' || !sameBenchPortrait(before.slots,before.slots,from) ||
        steps.some(s=>s.source===from || s.merge) ||
        Object.keys(move).some(k=>!['from','to','name','verified'].includes(k)))
      throw TypeError('核对备战席原角色和空位。第 9 格移出需单独提交，已替换、合星或需互换的角色先看新图。');
    bench=set(set(bench,from,'.'),to,'+');
    steps.push({kind:'reserve-move',name,source:from,to,bench});
  }
  if(rollLast){
    const shelf={...before.shop,offers:before.shop.offers.filter(o=>!purchases.has(o.id)),
      soldOut:[...before.shop.soldOut,...purchases.keys()]};
    steps.push({kind:'show',inventory:inventory(shelf),coins,afterDeploy:true,
      ...(deferredSearch?{searchQuote:before.shop.refreshCost}:{})});
    steps.push(deferredSearch??{kind:'refresh',cost:plan.refresh.cost});
  }
  if (startBattle && used(front+back)!==levelTo) throw new TypeError('按计划整备后人数未满。');
  if(before.alternate==='tea-break' && (startBattle || plan.version!=='4.8' ||
      plan.runMode!=='standard' || before.shop?.language!=='zh' || !before.shop.complete ||
      !['none','collected'].includes(plan.review?.drops) ||
      steps.some(s=>!['buy','search','refresh'].includes(s.kind))))
    throw new TypeError('幕后茶歇只支持已核实掉落和完整商店后的购买、搜索或刷新。');
  if (!steps.length && !startBattle) throw new TypeError('没有计划中的整备操作。');
  return {steps,reserve,startBattle,maxXp,key:signature(before),partial,saleOnlyShelf,skipped,initial:before.slots.bench};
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
    case 'reserve-move':
      return !b.shopOpen && !b.quickEquip && sameLevel && sameField && b.slots.bench===step.bench &&
        a.boardCoins===b.boardCoins && b.slots.benchUsed===a.slots.benchUsed && !b.benchItems?.length &&
        exchange==='moved' ? 'ok':'check-reserve-move';
    case 'buy': {
      if(!sameField || !sameLevel || step.bench!==b.slots.bench)return 'unexpected-purchase';
      if(checkCurrencyPurchase(a,b,step.id).status==='debited')return 'ok';
      if(!step.merge || step.name!=='星神★阿哈' || step.cost!==4 || !b.shop?.complete ||
          b.shop.language!=='zh')return 'unexpected-purchase';
      // Match only sibling cards whose own price changed from four to five.
      // Still require the exact debit, emptied slot and every unrelated offer.
      const offers=b.shop.offers.map(o=>o.variablePrice && o.name===step.name &&
        a.shop.offers.some(old=>old.id===o.id && old.name===step.name && old.cost===4)
        ? {id:o.id,name:o.name,cost:4} : o);
      const normalized={...b,shop:{...b.shop,offers}};
      return checkCurrencyPurchase(a,normalized,step.id).status==='debited'?'repriced':'unexpected-purchase';
    }
    case 'xp':
      return sameField && sameBench && a.shopOpen===b.shopOpen && sameXpShelf(a.shop,b.shop) &&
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
      // Selecting a bench unit closes the Chinese shop before the server
      // has removed the unit. Unchanged seats and balance acknowledge
      // neither the sale nor another request to sell.
      if (step.fromShop && !b.shopOpen && sameLevel && sameField && sameBench &&
          b.boardCoins===a.shop.coins) return 'unchanged';
      return !b.shopOpen && sameLevel && sameField && b.slots.bench===step.bench &&
        b.boardCoins===step.coins && b.boardCoins-(step.fromShop?a.shop.coins:a.boardCoins)===step.refund ?
        'ok':'unexpected-sale';
    case 'show':
      return b.shopOpen && sameLevel && sameField && sameBench && b.shop.coins===step.coins &&
        (step.searchQuote===undefined || b.shop.locked===false && b.shop.refreshCost===step.searchQuote &&
          b.shop.freeRefresh===(step.searchQuote===0)) &&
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
function inspectPurchases(batch,view,at) {
  const {before,cards,sent}=batch;
  const last=batch.incomplete;
  batch.incomplete=undefined;
  if(!view.shopOpen || view.quickEquip)return 'changed';
  if(!clearBoard(view,true))return 'wait';
  const a=before.shop,b=view.shop;
  const requested=cards.slice(0,sent);
  const ids=new Set(requested.map(c=>c.id));
  const final=cards.at(-1);
  const totals=[0];
  for(const card of requested)totals.push(totals.at(-1)+card.cost);
  const debit=a.coins-b.coins;
  if(!totals.includes(debit) || before.level.capacity!==view.level.capacity ||
      b.soldOut.some(id=>!a.soldOut.includes(id) && !ids.has(id)) ||
      b.offers.some(o=>!a.offers.some(p=>o.id===p.id && o.name===p.name && o.cost===p.cost)))return 'changed';
  if(rows(before)!==rows(view) || b.unresolved.some(id=>!ids.has(id)) ||
      !a.soldOut.every(id=>b.soldOut.includes(id)))return 'wait';
  const previous=before.slots.bench,bench=view.slots.bench;
  for(let i=0;i<previous.length;i++){
    if(previous[i]===bench[i])continue;
    if(previous[i]==='+' || requested.at(-1).bench[i]!=='+')return 'wait';
  }
  // A fresh JPEG can still show the previous shop for several network
  // frames. Wait for the debit AND for the targeted slot to leave the
  // offers. Its portrait may still be flying over the bench. There is no
  // extra stability delay between acknowledged purchases.
  if(debit!==totals.at(-1) || requested.some(c=>b.offers.some(o=>o.id===c.id))) {
    const paid=totals.indexOf(debit);
    if(b.complete && paid<sent && requested.every((c,i)=>b.soldOut.includes(c.id)===(i<paid)) &&
        bench===(paid?cards[paid-1].bench:previous)) {
      const match=last?.paid===paid && at-last.at<=900;
      const since=match?last.since:at;
      batch.incomplete={paid,since,at,frames:match?last.frames+1:1};
      if(at-batch.at>=1800 && at-since>=650 && batch.incomplete.frames>=3)return 'partial';
    }
    return 'wait';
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
function inspectXpGroup(pending,step,view,at) {
  const {before:a,sent}=pending;
  const last=pending.incomplete;
  pending.incomplete=undefined;
  if(a.shopOpen!==view.shopOpen || view.quickEquip || !view.shopOpen &&
      (!view.rewards?.clear || view.rewards.drops?.length))return 'changed';
  if(!sameXpShelf(a.shop,view.shop) || rows(a)!==rows(view) ||
      a.slots.bench!==view.slots.bench)return 'changed';
  const coins=view.shop?.coins??view.boardCoins;
  if(!integer(coins,0,999))return 'wait';
  const debit=(a.shop?.coins??a.boardCoins)-coins;
  if(step.levelCredit && sent===step.quantity){
    // The debit, level-up and credit can arrive on different frames. Nothing
    // here emits an XP input. The caller requires two matching final frames.
    const gross=sent*step.cost;
    if(debit===gross-step.levelCredit){
      if(view.level.capacity===a.level.capacity || view.level.interim)return 'wait';
      return view.level.capacity===step.levelTo && step.levelTo===a.level.capacity+1?'settled':'changed';
    }
    if(debit===gross && [a.level.capacity,step.levelTo].includes(view.level.capacity))return 'wait';
  }
  if(debit<0 || debit>sent*step.cost)return 'changed';
  // With a known separate debit, wait for the full receipt before continuing.
  if(step.cost===5 && debit===sent*5-1)return 'wait';
  if(debit%step.cost)return 'changed';
  // Do not let a fresh but unchanged balance queue another click. The
  // game can ignore inputs while applying the previous XP purchase.
  if(debit!==sent*step.cost){
    if(view.level.capacity!==a.level.capacity)return 'changed';
    if(debit===(sent-1)*step.cost && view.level.cost===4 && !view.level.interim){
      const match=last && at-last.at<=900;
      const since=match?last.since:at;
      pending.incomplete={since,at,frames:match?last.frames+1:1};
      if(at-pending.at>=1800 && at-since>=650 && pending.incomplete.frames>=3)return 'partial';
    }
    return 'wait';
  }
  if(sent<step.quantity) {
    // The XP flash briefly hides the price even when the level and debit
    // are readable. The obscured quote never authorizes another purchase.
    if(view.level.capacity===a.level.capacity && view.level.cost===undefined)return 'wait';
    if(view.level.capacity!==a.level.capacity || view.level.cost!==4)return 'changed';
    return 'next';
  }
  // The new level animation can cover the next price. The group is
  // finished, so no new purchase can use that price as authorization.
  if(view.level.capacity!==step.levelTo) {
    return view.level.capacity===a.level.capacity?'wait':'changed';
  }
  return 'settled';
}

// Compile the regular turn first. Hold its ready signal until the last
// wear receipt. No subsequent branch may re-run the trade prefix.
function prepareTradeLoadout(input) {
  const {loadout,...base}=input;
  const orders=structuredClone(loadout);
  const {before,review,version,season,runMode,pendingChoice}=base;
  const open=before.shopOpen;
  const coins=open ? before.shop?.coins : before.boardCoins;
  // With the store already closed the tray and the bench are visible.
  // Only deterministic bench changes can precede equipment on this path.
  if(!open && (!clearLoadoutBoard(before) ||
      ['buy','order','xpBuys','levelTo','maxXp','hide','benchMoves'].some(k=>base[k]!==undefined) ||
      base.startBattle && (review?.shop?.language!=='zh' || review.shop.coins!==coins ||
        reviewCurrencyTurn(base).needs.length)))
    throw TypeError('收店后仅支持卖出无装备替补、上阵或替换再穿装。开战需要同一余额的商店复核。');
  if(version!=='4.8' || runMode!=='standard' || open &&
      (before.shop?.language!=='zh' || !before.shop.complete && !inertRedOffer(base)) || before.alternate || before.quickEquip ||
      !['none','collected'].includes(review?.drops) ||
      ['refresh','search','collect','box','equip','lock'].some(k=>base[k]!==undefined) ||
      base.sell?.some(s=>s.returnEquipment) ||
      base.afterBattle!==undefined && (!base.startBattle || base.finalNode || base.afterBattle!=='collect'))
    throw TypeError(['商店连穿需要完整简中货架和已核实的掉落。刷新、开箱或返还装备后先看新图',
      ...loadoutLimits(orders,before.slots)].join('。')+'。');
  const moves=resolveCurrencyOrder(base).deploy??[];
  const existing=new Map(),moving=new Map();
  const key=(row,slot)=>row+'/'+slot;
  checkLoadoutOrders(orders,(row,slot,name)=>{
    const move=moves.find(m=>m.row===row && m.slot===slot);
    if(move){
      moving.set(key(row,slot),move.name);
      return move.name===name;
    }
    const same=bindFieldRecipient(before.slots,row,slot);
    if(same)existing.set(key(row,slot),same);
    return !!same;
  },before.slots,open && !moves.length &&
    ['sell','buy','order','xpBuys','maxXp','levelTo','benchMoves'].every(k=>base[k]===undefined));
  const recipientsMatch=slots=>[...existing.values()].every(same=>same?.(slots));
  const trade=prepareTrade({...base,hide:true},{moving,recipientsMatch});
  const tray=bindTrayComparison(before.slots,orders.map(s=>s.from));
  if(!tray)throw TypeError('未看清整列装备和格号。先单独整备，在收店后的新图穿装。');
  let previous,wear,totals,closed,stopped,changedAt,grant;
  return (view,at,lastInput,...receiptTiming)=>{
    if(stopped)return stopped;
    const stop=(reason,prefix)=>stopped={...prefix,mode:'review',reason};
    if(!wear){
      const step=trade(view,at,lastInput,...receiptTiming);
      if(step.mode==='review')return stopped=step;
      if(previous && step.count>previous.count){
        const {row,slot,source,origin,kind}=previous;
        // A swap already cross-checks both portraits in the turn verifier.
        // For a new deployment also compare both crops of the actual mover.
        if(kind==='deploy' && !sameBenchCopy(view.slots,origin,row,slot,source))
          return stop('loadout-landing-changed',step);
        existing.set(key(row,slot),bindFieldRecipient(view.slots,row,slot));
        moving.delete(key(row,slot));
        previous=undefined;
      }
      if(step.mode==='candidate' && ['deploy','swap'].includes(step.kind) &&
          moving.has(key(step.row,step.slot)))previous={...step,origin:view.slots};
      if(!['done','ready'].includes(step.mode))return step;
      totals=step;
      if(!clearLoadoutBoard(view) || view.boardCoins!==coins+totals.returned-totals.spent)
        return stop('loadout-tray-changed',totals);
      // Some deployments award new equipment. Let the gold animation
      // settle without advancing or replaying the trade. Never use the
      // new item, or launch a fight based on the pre-grant decision.
      if(!tray(view.slots) || changedAt!==undefined){
        if(!moves.length || !Number.isSafeInteger(at) || changedAt!==undefined &&
           (at<=changedAt || at-changedAt>1700))return stop('loadout-tray-changed',totals);
        changedAt??=at;
        const extra=tray.appended(view.slots);
        if(extra && grant?.item===extra.item && grant.from===extra.from &&
            signature(view)===grant.state && at>grant.at){
          return stop('new-gear',{...totals,report:{added:extra,unstarted:orders.length}});
        }
        grant=extra && {...extra,state:signature(view),at};
        return {...totals,mode:'wait',reason:'loadout-grant'};
      }
      if(moving.size || !recipientsMatch(view.slots))
        return stop('loadout-target-changed',totals);
      closed=view.slots;
      try {
        wear=createCurrencyLoadout({before:view,loadout:orders,version,season,runMode,pendingChoice,
          review:{drops:review.drops}});
      }catch(error){
        if(!(error instanceof TypeError))throw error;
        return stop('loadout-needs-review',{...totals,report:{unstarted:orders.length,detail:error.message}});
      }
    }
    const next=wear(view,at,lastInput);
    const result={...next,count:totals.count+next.count,spent:totals.spent,returned:totals.returned,
      xp:totals.xp,rolls:totals.rolls,retries:totals.retries};
    if(next.mode==='review')return stopped=result;
    if(next.mode!=='done')return result;
    if(!clearLoadoutBoard(view) || orders.some(s=>!sameFieldPortrait(closed,view.slots,s.row,s.slot)))
      return stop('loadout-target-changed',result);
    return stopped={...result,mode:totals.mode,reason:'plan-complete'};
  };
}

// The live runner can receive a shopping plan while the store hides loot.
// A self-contained loadout can end in battle only with a previously
// reviewed shelf at the current balance. Use the ordinary battle checks
// unchanged, both before the first transfer and after the last receipt.
function prepareLoadout(input) {
  if(input.before?.shopOpen===true || input.before?.shopOpen===false &&
      (input.sell?.length || input.deploy?.length))return prepareTradeLoadout(input);
  if(input.startBattle!==true)return createCurrencyLoadout(input);
  if(Array.isArray(input.loadout) && input.loadout.some(s=>choiceConsumable(s?.item)))
    throw TypeError('先单独使用道具，核对选项后再开战。');
  if(Array.isArray(input.loadout) && input.loadout.some(s=>isProjector(s?.item)))
    throw TypeError('复制角色后先看新备战席，不能直接开战。');
  const {loadout,...battle}=input;
  const wear=createCurrencyLoadout({...input,startBattle:false,afterBattle:undefined});
  const {needs}=reviewCurrencyTurn(battle);
  if(battle.review?.shop?.language!=='zh' || battle.review.shop.coins!==battle.before.boardCoins ||
     needs.length || battle.afterBattle!==undefined &&
       (battle.afterBattle!=='collect' || battle.finalNode!==false))
    throw new TypeError('穿装后直接开战需要同一余额的完整商店复核和开战计划。'+
      (needs.length?'请核对 '+needs.join('、')+'。':''));
  const finish=createCurrencyPreparation(battle);
  const targets=loadout.map(({row,slot})=>({row,slot}));
  const reference=battle.before.slots;
  let count=0,stopped;
  return (view,at,lastInput)=>{
    if(stopped)return stopped;
    if(!count){
      const out=wear(view,at,lastInput);
      if(out.mode!=='done')return out;
      count=out.count;
    }
    if(!clearLoadoutBoard(view) || targets.some(t=>!sameFieldPortrait(reference,view.slots,t.row,t.slot)))
      return stopped={readOnly:true,count,spent:0,xp:0,returned:0,rolls:0,retries:0,
        mode:'review',reason:'loadout-target-changed'};
    const next=finish(view,at);
    return {...next,count:count+next.count};
  };
}

// Look under the store once. Reuse the original plan only when the tray
// was empty and the complete board and shelf still match after reopening.
export function prepareCurrencyTurn(plan) {
  if(plan.benchMoves!==undefined && (plan.collect || plan.loadout || plan.order))
    throw TypeError('先核实备战席，换位不与收奖、穿装或简写招募共用。');
  if(plan.loadout!==undefined){
    // For a non-battle order the unobstructed tray is stronger evidence
    // than asking the caller to copy the same empty state into a form.
    if(plan.review===undefined && !plan.startBattle && !plan.collect &&
        plan.version==='4.8' && plan.runMode==='standard' && clearLoadoutBoard(plan.before) &&
        !plan.before.benchItems?.length && !plan.before.assist && !plan.before.ui?.covered)
      return prepareLoadout({...plan,review:{drops:'none'}});
    return prepareLoadout(plan);
  }
  return prepareTrade(plan);
}
function prepareTrade(plan,landingTargets) {
  const shopping=plan.order || plan.buy?.length || plan.search || plan.refresh || plan.xpBuys ||
    plan.levelTo>plan.before?.level?.capacity;
  const tray=plan.before?.rewards;
  const checked=['collected','none'].includes(plan.review?.drops);
  const visibleClear=!plan.before?.shopOpen && tray?.readOnly && tray.clear && !tray.drops?.length;
  if (plan.collect || !shopping || visibleClear || checked && !tray) {
    return createCurrencyPreparation(plan,{groupBuys:true,landingTargets});
  }
  const {before,version,season,runMode,pendingChoice}=plan;
  const trade=createCurrencyPreparation({...plan,review:{...plan.review,drops:'none'}},{groupBuys:true,landingTargets});
  let gather=createCurrencyGather({before,version,season,runMode,pendingChoice,collect:true});
  let prefix=0;
  return (view,at,...receiptTiming)=>{
    if(gather){
      const out=gather(view,at);
      if(out.reason!=='plan-turn' || out.collected>0)return out;
      prefix=out.count;
      gather=undefined;
    }
    const next=trade(view,at,...receiptTiming);
    return {...next,count:prefix+next.count,collected:0};
  };
}

// Only rebind a reviewed empty-field deployment. Never change a sale, a
// swap, an XP amount, the intended unit or the target square. After this
// one deployment the remaining plan must see exactly its predicted bench.
function upgradedSource(steps,index,reference,pending,view) {
  const [first,merge]=steps;
  if(index!==1 || first.kind!=='buy' || first.merge || !merge?.merge || merge.name!==first.name ||
      first.cost!==merge.cost || merge.bench!==reference.bench || !view.shopOpen ||
      view.shop.language!=='zh' || !view.shop.complete || view.quickEquip || view.alternate ||
      view.benchItems?.length || pending.before.benchItems?.length ||
      steps.slice(2).some(s=>!['xp','hide','deploy'].includes(s.kind)))return;
  const move=steps.find(s=>s.kind==='deploy');
  const to=reference.bench.indexOf('.')+1;
  if(!move || move.name!==merge.name || !to || move.source<=to ||
      view.benchUpgrades?.bySlot?.[to]!==2 || view.slots.bench!==set(move.bench,to,'+') ||
      !sameMergedPortrait(reference,pending.observed,view.slots,move.source,to))return;
  return {move,to};
}

// A search does not depend on a particular bench seat. Continue ONLY a
// separately budgeted search after an exact debit and a two-star relocation.
function mergeBeforeSearch(steps,index,pending,view) {
  const current=steps[index],old=pending.before;
  if(steps.length!==index+2 || steps[index+1].kind!=='search' ||
      !view.shopOpen || view.shop.language!=='zh' || !view.shop.complete ||
      view.quickEquip || view.alternate || view.benchItems?.length || old.benchItems?.length ||
      !view.benchUpgrades?.readOnly || view.slots.bench===current.bench ||
      receipt({...current,bench:view.slots.bench},old,view)!=='ok')return;
  const pair=relocatedBenchPair(pending.observed,view.slots,current.bench);
  if(!pair || view.benchUpgrades.bySlot?.[pair.to]!==2 ||
      pair.lost.some(n=>old.benchUpgrades?.bySlot?.[n]))return;
  for(let n=1;n<=9;n++)if(n!==pair.to &&
      old.benchUpgrades?.bySlot?.[n]!==view.benchUpgrades.bySlot[n])return;
  return pair.to;
}

// A free duplicate can finish landing just after the last paid card.
// Only explain one new reserve on an otherwise identical terminal close.
// This never supplies coordinates for another purchase, move or sale.
function latePurchaseCopy(pending,view,source) {
  const {before,observed,twins}=pending, slots=view.slots;
  const to=observed.bench.indexOf('.')+1;
  if(!to || !source || !before.shopOpen || before.shop?.language!=='zh' ||
      !clearLoadoutBoard(view) || view.boardCoins!==before.shop.coins ||
      view.level.capacity!==before.level.capacity || rows(view)!==rows(before) ||
      view.slots.deployed!==view.level.capacity || before.benchItems?.length || view.benchItems?.length ||
      before.benchUpgrades?.bySlot?.[source] || view.benchUpgrades?.bySlot?.[source] ||
      view.benchUpgrades?.bySlot?.[to] || slots.bench!==set(observed.bench,to,'+') ||
      ![...observed.bench].every((c,i)=>c==='.' || sameBenchPortrait(observed,slots,i+1)) ||
      !stableBenchTwins(twins,slots,source,to))return;
  return {source,to};
}

export function createCurrencyPreparation(input,{groupBuys=false,landingTargets}={}) {
  if(input?.loadout!==undefined)return prepareLoadout(input);
  if(input?.collect===true)return createCurrencyGather(input);
  const resolved=resolveCurrencyOrder(input);
  const plan=groupBuys && input.order?.experienceLeft ?
    {...resolved,xpBuys:resolved.maxXp}:resolved;
  const {steps,reserve,startBattle,maxXp,key,partial,saleOnlyShelf,skipped,initial}=compile(plan);
  const decision=structuredClone(plan);
  const reference=plan.before.slots;
  const locale=plan.before.shop?.language??plan.before.language??'en';
  const verifiedGap=integer(input.order?.experienceLeft,1,96);
  let last=-1, prior, pending, stopped, index=0, count=0, spent=0, xp=0,rolls=0,searchSpent=0;
  let verified=false,searchBoard,returned=0,retries=0,obscuredAt,primeSearch=true,upgraded;
  let lastPurchaseSeat,bonusCopy;
  return function check(view,capturedAt,lastInput,delayedShelf=false,delayedLanding=false,delayedRefund=false) {
    if (stopped) return stopped;
    const result=(mode,reason,extra={})=>({readOnly:true,mode,reason,count,spent,returned,xp,rolls,retries,...extra});
    const stop=(reason,extra)=>stopped=result('review',reason,extra);
    if (!Number.isSafeInteger(capturedAt) || capturedAt<=last) return stop('old-frame');
    last=capturedAt;
    const current=steps[index];
    // A long, guarded drag can take several seconds. Only start the
    // landing timer on its first local release, and keep an absolute cap
    // from the decision frame. Never use a later frame to renew the timer.
    if(pending && ['swap','deploy','reserve-move'].includes(current?.kind)){
      pending.released??=Number.isSafeInteger(lastInput) && lastInput>=pending.at &&
        lastInput<capturedAt ? lastInput : pending.at;
    }
    const elapsed=pending && capturedAt-(pending.released??pending.at);
    if (pending && (elapsed>6500 || capturedAt-pending.at>9000)){
      // Only accept a late, exact refund after the native observer saw
      // persistent network frames. Never reopen the sale, reuse its quote
      // or lengthen the acknowledgement window for the next action.
      if(!delayedRefund || current?.kind!=='sell' || !pending.selected || elapsed>20000 ||
          current.returnEquipment || view?.family!=='currency' || view.kind!=='preparation' ||
          view.shopOpen!==false || view.quickEquip || view.alternate || !view.slots || !view.level ||
          receipt(current,pending.before,view)!=='ok')return stop('missing-receipt');
    }
    if(pending && current?.kind==='deploy' && delayedLanding===true && !pending.network) {
      prior=undefined;
      pending.network=true;
    }
    if (pending && current?.kind==='box' && view?.family==='currency' && view.kind==='currencyBox' &&
        view.item===current.item) {
      count++;
      return stop('choose-box-item');
    }
    if (pending && current?.kind==='sell' && view?.family==='currency' && view.kind==='currencyUnit') {
      if (pending.selected) return result('wait','selling');
      const sale=view.sale;
      // The details panel can arrive before the price and white selection
      // border. A missing quote never counts as one of the two confirmations.
      if (!sale && (view.language??'en')===locale && capturedAt-pending.at<1800) {
        prior=undefined;
        return result('wait','opening-sale');
      }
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
      const status=inspectPurchases(pending,view,capturedAt);
      if(status==='changed')return stop('unexpected-purchase');
      if(status==='partial') {
        const {cards,sent,incomplete:{paid}}=pending;
        const ids=cards=>cards.map(c=>c.id);
        count+=paid;
        spent+=pending.before.shop.coins-view.shop.coins;
        return stop('partial-purchase',{report:{settled:ids(cards.slice(0,paid)),
          unconfirmed:ids(cards.slice(paid,sent)),unsent:ids(cards.slice(sent))}});
      }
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
    const finishingXp=pending && current?.kind==='xp' && view.shop?.refreshDisabled===true &&
      view.level?.capacity===current.levelTo && (!current.quantity || pending.sent===current.quantity);
    if(pending && !pending.cards && current?.kind==='buy' && view.shop?.unresolved?.length &&
       paidWithDimmedPrices(pending.before,view,current)) {
      const changed=signature(view),seen=prior?.paid===changed && capturedAt-prior.at<=1600;
      prior={paid:changed,at:capturedAt};
      if(!seen)return result('wait','confirm-paid');
      count++;
      spent+=current.cost;
      if(index+1===steps.length && !startBattle)
        return stopped=result('done','verified-purchase');
      return stop('new-shop',{report:{reason:'dimmed-prices',settled:current.id,
        unresolved:[...view.shop.unresolved]}});
    }
    // A slot may still contain a card after the debit. If just that
    // slot stays unreadable, hand back the actual balance and bench
    // instead of timing out. This neither settles nor repeats a buy.
    if(pending && !pending.cards && current?.kind==='buy' && elapsed>=1500 &&
        pending.before.shop.complete && view.shopOpen && !view.quickEquip &&
        view.shop?.unresolved?.length===1 && view.shop.unresolved[0]===current.id &&
        pending.before.shop.coins-view.shop.coins===current.cost &&
        clearBoard(view,false,true) && rows(view)===rows(pending.before) &&
        view.level.capacity===pending.before.level.capacity && view.slots.bench===current.bench &&
        sameSkippedOffer(view.slots,view.slots,current.id)){
      const key=signature(view);
      if(prior?.unreadBuy===key && capturedAt-prior.at<=1600 &&
          sameSkippedOffer(prior.slots,view.slots,current.id))
        return stop('unexpected-purchase',{report:purchaseReport(current,pending.before,view)});
      prior={unreadBuy:key,at:capturedAt,slots:view.slots};
      return result('wait','reading-paid-slot');
    }
    // A newly fielded unit can replace an ordinary offer with an item.
    // Confirm only that the store reopened. Never refresh over a changed
    // offer or use a partial shelf as a new purchase authorization.
    if(pending && current?.kind==='show' && current.afterDeploy && locale==='zh' &&
        view.shopOpen && view.shop?.language==='zh' && view.shop.unresolved?.length===1 &&
        !view.alternate && !view.quickEquip && clearBoard(view,false,true) &&
        view.shop.coins===current.coins && pending.before.boardCoins===current.coins &&
        rows(view)===rows(pending.before) && view.slots.bench===pending.before.slots.bench &&
        view.level.capacity===pending.before.level.capacity){
      const shown=signature(view),seen=prior?.shown===shown && capturedAt-prior.at<=1600;
      prior={shown,at:capturedAt};
      if(!seen)return result('wait','reading-offer');
      count++;
      return stop('new-shop',{report:{reason:'reopened-shelf',unresolved:[...view.shop.unresolved]}});
    }
    if(!view.level && pending && ['refresh','search'].includes(current?.kind) &&
        plan.version==='4.8' && plan.runMode==='standard' && (pending.cost??current.cost)===2 &&
        view.refreshLevel?.bonus==='guild' && view.refreshLevel.cost===4 &&
        view.refreshLevel.capacity===pending.before.level?.capacity &&
        view.slots?.deployed===view.refreshLevel.capacity && view.shopOpen && !view.alternate &&
        !view.quickEquip && view.shop?.language==='zh' && view.shop.refreshCost===2 &&
        view.shop.freeRefresh===false && view.shop.coins===pending.before.shop.coins-2 &&
        rows(view)===rows(pending.before) && view.slots.bench===pending.before.slots.bench){
      // Wait through a partially painted price row. A red item is a
      // new decision and must never be silently rolled over.
      if(view.shop.unresolved?.length && !view.redShelf && elapsed<1700){
        prior=undefined;
        return result('wait','reading-offer');
      }
      view={...view,level:view.refreshLevel};
    }
    if(pending && ['refresh','search'].includes(current?.kind) && view.shop?.unresolved?.length) {
      // A free roll can replace one special offer with another. Require
      // the free counter to decrease and two named units to change in
      // place. The receipt ends the batch even if targets were supplied.
      const old=pending.before.shop;
      const freeSpecial=plan.version==='4.8' && plan.runMode==='standard' &&
        current.kind==='refresh' && current.cost===0 && plan.review?.unknownOffersChecked===true &&
        old?.complete===false && old.unresolved?.length===1 && old.unresolved[0]==='s5' &&
        old.freeRefresh===true && old.refreshCost===0 && view.shop.freeRefresh===false &&
        view.shop.refreshCost===2 && view.shop.unresolved.length===1 && view.shop.unresolved[0]==='s5' &&
        sameSkippedOffer(pending.observed,pending.observed,'s5') && sameSkippedOffer(view.slots,view.slots,'s5');
      const nextRed=current.redQuote && current.cost===2 && current.openingGap==='s5' &&
        paidRedOpening(view,0);
      const bindLast=freeSpecial || !!nextRed;
      const change=changedPartialShelf({...pending,cost:pending.cost??current.cost},view,
        !!current.openingGap || freeSpecial,!!nextRed);
      const fresh=change && signature(view)+(nextRed||'');
      // A fading overlay can leave the same unread slot in two otherwise
      // identical frames. Its private samples are a reason to wait only.
      const gap=view.shop.unresolved.length===1 && view.shop.unresolved[0];
      const painting=fresh && gap && elapsed<1700 && sameSkippedOffer(view.slots,view.slots,gap) &&
        !sameSkippedOffer(prior?.slots,view.slots,gap);
      if(fresh && prior?.refreshed===fresh && capturedAt-prior.at<=1600 &&
          !painting &&
          (!bindLast || sameSkippedOffer(prior.slots,view.slots,'s5'))) {
        count++;
        rolls++;
        spent+=pending.cost??current.cost;
        return stop('new-shop',{report:{reason:'partial-shelf',unresolved:view.shop.unresolved}});
      }
      prior=fresh?{refreshed:fresh,at:capturedAt,slots:view.slots}:undefined;
      // A refresh can expose the paid balance before the cards fade in.
      // This grants only a short read-only wait for the complete board.
      const paidTransition=delayedShelf===true && current.kind==='search' && pending.cost===2 &&
        view.shopOpen===true && view.shop.unresolved.length===5 &&
        view.shop.coins===pending.before.shop.coins-2 && view.shop.refreshCost===2 &&
        view.shop.freeRefresh===false && capturedAt-pending.at<5800;
      return !fresh && !paidTransition && capturedAt-pending.at>=2400 ? stop('unclear-store') : result('wait','reading-offer');
    }
    if(current?.openingGap && !pending &&
        (!view.shopOpen || view.shop?.refreshCost!==current.cost || view.shop.freeRefresh!==(current.cost===0) ||
        current.cost===2 && (!current.redQuote || paidRedOpening(view,current.floor)!==current.redQuote) ||
        view.quickEquip || view.alternate || view.benchItems?.length || !clearBoard(view,false,true) ||
        !sameSkippedOffer(reference,view.slots,current.openingGap)))return stop('changed-skip');
    if(pending && current?.openingGap && (!view.shop?.complete || view.shop.language!=='zh' ||
        !clearBoard(view,false) || view.alternate || view.quickEquip ||
        replacedOffers(pending.before.shop,view.shop)<2)){
      prior=undefined;
      return elapsed<2400 ? result('wait','reading-offer') : stop('unclear-store');
    }
    if(skipped && view.shopOpen && (!sameSkippedOffer(reference,view.slots,skipped) ||
        view.shop?.unresolved?.length!==1 || view.shop.unresolved[0]!==skipped)){
      prior=undefined;
      if(pending && capturedAt-pending.at<2400)return result('wait','reading-offer');
      return stop('changed-skip');
    }
    if (!clearBoard(view,partial || finishingXp,partial || finishingXp || !!skipped || (saleOnlyShelf && index===0))) {
      prior=undefined;
      // A paid refresh can also grant XP. An obscured level cannot
      // settle the roll. Remember only an already debited, changed
      // shelf while waiting for the original level to be readable.
      if(pending && current?.kind==='search' && pending.cost===2 &&
          capturedAt-pending.at<3200 && view.shopOpen===true && !view.level &&
          !view.quickEquip && !view.alternate && !view.pendingChoice &&
          view.shop?.language==='zh' && view.shop.readOnly && view.shop.complete &&
          view.shop.refreshCost===2 && view.shop.freeRefresh===false &&
          view.shop.coins===pending.before.shop.coins-2 && view.shop.unresolved?.length===0 &&
          view.shop.soldOut?.length===0 && view.shop.offers?.length===5 &&
          view.shop.offers.every(o=>verifiedCurrencyOffer(o,'zh')) &&
          view.slots?.readOnly && rows(view)===rows(pending.before) &&
          view.slots.bench===pending.before.slots.bench &&
          replacedOffers(pending.before.shop,view.shop)>=2){
        const key=inventory(view.shop);
        if(pending.xpShelf?.key===key && capturedAt-pending.xpShelf.at<=1600)
          pending.observedRoll=key;
        pending.xpShelf={key,at:capturedAt};
        return result('wait','refresh-level');
      }
      if(!verified && !pending && ((!partial && obscuredOffer(plan.before,view)) ||
          obscuredField(plan.before,view))){
        obscuredAt??=capturedAt;
        if(capturedAt-obscuredAt<1200)return result('wait',
          singleObscuredFieldSlot(view)?'reading-field':'reading-offer');
      }
      return pending ? result('wait','transition') : stop('unclear-board');
    }
    const observed=view.slots;
    // No second drag, no battle and no further plan after a network wait.
    // Only a final move may finish, on two new, fully matching receipts.
    if(pending?.network) {
      if(startBattle || index+1!==steps.length || pending.released<=pending.at ||
          view.shopOpen || view.quickEquip || view.alternate ||
          !integer(view.boardCoins,0,999) || view.boardCoins!==pending.before.boardCoins ||
          view.level.capacity!==pending.before.level.capacity ||
          view.rewards?.readOnly!==true || view.rewards.clear!==true || view.rewards.drops?.length!==0 ||
          rows(view)!==current.field || observed.bench.includes('?') || observed.bench!==current.bench ||
          !matchedLanding(pending.observed,observed,current))return stop('deployment-unconfirmed');
    }
    // An unidentified non-source bench tile may contain a consumable. It
    // cannot take part in a purchase, a move, a sale or a star-up.
    if (partial && initial.includes('?')) {
      const bench=[...initial].map((v,i)=>v==='?' ? '?' : view.slots.bench[i]).join('');
      view={...view,slots:{...view.slots,bench}};
    }
    if(pending && current?.kind==='xp' && current.quantity){
      const status=inspectXpGroup(pending,current,view,capturedAt);
      if(status==='changed')return stop('unexpected-xp',{report:{
        sent:pending.sent,unsent:current.quantity-pending.sent,targetLevel:current.levelTo,
        beforeCoins:pending.before.shop?.coins??pending.before.boardCoins,
        observedCoins:view.shop?.coins??view.boardCoins,
        benchChanged:pending.before.slots.bench!==view.slots.bench}});
      if(status==='partial'){
        const paid=pending.sent-1;
        count+=paid;
        xp+=paid;
        spent+=paid*current.cost;
        return stop('partial-xp',{report:{settled:paid,unconfirmed:1,
          unsent:current.quantity-pending.sent,targetLevel:current.levelTo}});
      }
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
    // Copies granted during a merge change the next turn. Report the
    // exact purchase, but never execute the old bench plan or infer a
    // source of the extra copy from the purchase alone.
    if(pending && current?.kind==='buy' && current.merge && locale==='zh' &&
        view.shopOpen && view.shop.complete && !view.quickEquip && !view.benchItems?.length &&
        view.slots.bench!==current.bench && view.slots.bench===pending.before.slots.bench &&
        view.level.capacity===pending.before.level.capacity && rows(view)===rows(pending.before) &&
        view.benchUpgrades?.readOnly && checkCurrencyPurchase(pending.before,view,current.id).status==='debited'){
      const added=[...current.bench].flatMap((mark,i)=>mark==='.' && view.slots.bench[i]==='+'?[i+1]:[]);
      const newStars=Object.entries(view.benchUpgrades.bySlot??{}).filter(([i,n])=>n===2 &&
        !pending.before.benchUpgrades?.bySlot?.[i] && current.bench[i-1]==='+').map(([i])=>Number(i));
      if(added.length===1 && newStars.length===1 && retainedPair(pending.observed,observed,newStars[0],added[0])){
        const proof=signature(view)+'/'+newStars[0]+'/'+added[0];
        if(prior?.extra!==proof || capturedAt-prior.at>1800){
          prior={extra:proof,at:capturedAt};
          return result('wait','confirm');
        }
        spent+=current.cost;
        count++;
        return stop('new-bench',{report:{settled:current.id,upgraded:newStars[0],extra:added[0]}});
      }
    }
    // An ordinary card can still be flying into its seat after both the
    // debit and the empty shelf have settled. Keep the original request
    // pending. Only the exact planned bench can confirm the purchase.
    if(pending && !pending.cards && current?.kind==='buy' && !current.merge &&
        elapsed<2300 && view.shopOpen && !view.quickEquip && !view.alternate &&
        current.bench!==view.slots.bench && view.slots.bench===pending.before.slots.bench &&
        view.level.capacity===pending.before.level.capacity && rows(view)===rows(pending.before) &&
        checkCurrencyPurchase(pending.before,view,current.id).status==='debited'){
      prior=undefined;
      return result('wait','purchase-landing');
    }
    // A star-up can paint the consumed cards and the adjacent empty
    // square gold. The shelf and exact debit have already changed. Hold
    // the request until the declared bench reappears twice. No inference
    // about where the upgraded unit went, and no second purchase.
    if(pending && current?.kind==='buy' && current.merge && view.shopOpen &&
        view.slots.bench!==current.bench && capturedAt-pending.at<4000 &&
        !view.quickEquip && view.level.capacity===pending.before.level.capacity &&
        rows(view)===rows(pending.before) &&
        [...current.bench].every((mark,i)=>mark==='.' || view.slots.bench[i]==='+') &&
        checkCurrencyPurchase(pending.before,view,current.id).status==='debited'){
      prior=undefined;
      return result('wait','merging');
    }
    // A Chinese refund marker can hide the coin total even after the
    // correct seat clears. Discard those frames, never infer the credit
    // from a vacant seat and never repeat an already submitted sale.
    if(pending?.selected && current?.kind==='sell' && !view.shopOpen && !view.quickEquip &&
        view.boardCoins===undefined && capturedAt-pending.at<3500 &&
        view.slots.bench===current.bench && rows(view)===rows(pending.before) &&
        view.level.capacity===pending.before.level.capacity){
      prior=undefined;
      return result('wait','sale-balance');
    }
    let exchange=pending && steps[index].kind==='swap' ?
      checkCurrencySwap(pending.observed,observed,steps[index]) : undefined;
    if(pending && current?.displaced && receipt(current,pending.before,view,exchange)==='ok' &&
        (!clearLoadoutBoard(view) || view.boardCoins!==pending.before.boardCoins ||
         current.kind==='deploy' && !matchedLanding(pending.observed,observed,current))){
      prior=undefined;
      if(elapsed<2300)return result('wait','displaced-landing');
      return stop('check-portraits');
    }
    if(pending && current?.kind==='reserve-move' && observed.bench===current.bench){
      const {source,to}=current;
      const landed=sameBenchCopy(pending.observed,observed,'bench',source,to) &&
        [...observed.bench].every((c,i)=>c==='.' || i+1===to || sameBenchPortrait(pending.observed,observed,i+1));
      if(!landed && elapsed<1400){prior=undefined;return result('wait','reserve-landing');}
      exchange=landed?'moved':'unknown';
    }
    const gear=steps[index]?.kind==='equip' ? checkTrackedGear(observed,steps[index],!!view.quickEquip) : undefined;
    const transfer=plan.version==='4.8' && pending && current?.kind==='buy' && current.merge &&
      plan.runMode==='standard' && upgradedSource(steps,index,reference,pending,view);
    const arrival=plan.version==='4.8' && pending && current?.kind==='buy' && current.merge &&
      plan.runMode==='standard' && !startBattle && mergeBeforeSearch(steps,index,pending,view);
    // A star-up can still tint the recipient after the store closes.
    // Drop these frames before confirming the close. The original
    // portrait must match again, with an unchanged balance and board.
    if(pending && current?.kind==='hide' && landingTargets && elapsed<2100 &&
        steps[index-1]?.kind==='buy' && steps[index-1].merge &&
        clearLoadoutBoard(view) && view.boardCoins===pending.before.shop?.coins &&
        receipt(current,pending.before,view)==='ok' && !landingTargets.recipientsMatch(observed)){
      prior=undefined;
      return result('wait','loadout-star-overlay');
    }
    // A bond banner can cover every portrait in the row, including an
    // existing wearer. Wait on the original receipt, then require two
    // fresh matching frames. Never rebind a recipient from the overlay.
    if(pending && current?.kind==='deploy' && pending.released>pending.at && landingTargets &&
        elapsed<2300 && clearLoadoutBoard(view) && view.boardCoins===pending.before.boardCoins &&
        receipt(current,pending.before,view)==='ok' &&
        (!landingTargets.recipientsMatch(observed) ||
          landingTargets.moving.get(current.row+'/'+current.slot)===current.name &&
          !sameBenchCopy(observed,pending.observed,current.row,current.slot,current.source))){
      prior=undefined;
      pending.landing=true;
      return result('wait','loadout-landing-overlay');
    }
    const state=signature(view)+(exchange??'')+(gear??'')+(transfer?'merge-to-'+transfer.to:'')+
      (arrival?'reserve-star-'+arrival:'');
    const stable=prior?.state===state && capturedAt-prior.at<=1800;
    const earlier=stable && primeSearch && prior.shop ? prior : undefined;
    prior={state,at:capturedAt};
    // Feed the search the very same pair already checked for board
    // stability. Preserve a separate offer/price snapshot, never count one
    // frame twice. The inner verifier still compares both actual quotes.
    if(primeSearch && decision.search && view.shopOpen && !view.quickEquip && view.shop)
      prior.shop=structuredClone(view.shop);
    // A complete CN refund can lead straight to inspecting the next
    // bench card or opening the shop. Neither spends coins or sells a
    // unit. The following sale still needs both independent quote frames.
    const inspectNext=groupBuys && locale==='zh' && pending?.selected &&
      current?.kind==='sell' && !current.returnEquipment && ['sell','show'].includes(steps[index+1]?.kind) &&
      !partial && !skipped && !view.shopOpen && !view.quickEquip && !view.alternate &&
      !view.assist && !view.ui?.covered && !view.benchItems?.length &&
      view.rewards?.readOnly===true && view.rewards.clear===true && !view.rewards.drops?.length &&
      capturedAt-pending.at<=2200 && receipt(current,pending.before,view)==='ok' &&
      [...observed.bench].every((mark,i)=>mark==='.' || sameBenchPortrait(pending.observed,observed,i+1));
    // Exact receipt for an interior XP increment. The one permitted change
    // is the expected debit, with a readable price and the same level. Always
    // confirm a new level, all other actions and the last purchase twice.
    const linked=verifiedGap && pending && current?.kind==='xp' &&
      xp+1<maxXp && view.shopOpen &&
      view.level.cost===4 && view.level.capacity===pending.before.level.capacity &&
      view.shop.coins===pending.before.shop.coins-current.cost &&
      signature({...view,shop:{...view.shop,coins:pending.before.shop.coins}})===signature(pending.before);
    const checkCopy=pending && current?.kind==='hide' && startBattle && groupBuys && locale==='zh' &&
      index+1===steps.length && steps[index-1]?.kind==='buy' && lastPurchaseSeat &&
      observed.bench!==pending.observed.bench;
    if (!stable && !linked && !inspectNext) {
      if(checkCopy)pending.twins=clearLoadoutBoard(view) && !view.benchItems?.length ? observed : undefined;
      return result('wait','confirm');
    }
    if(pending && current?.kind==='xp' && current.quantity) {
      count+=pending.sent;
      xp+=pending.sent;
      spent+=pending.sent*current.cost;
      returned+=current.levelCredit??0;
      index++;
      pending=undefined;
    } else if(pending?.cards){
      lastPurchaseSeat=pending.cards.at(-2).bench.indexOf('.')+1;
      count+=pending.sent;
      spent+=pending.cards.reduce((sum,c)=>sum+c.cost,0);
      index+=pending.sent;
      pending=undefined;
    } else if (pending && steps[index].kind!=='search') {
      const step=steps[index];
      const status=receipt(transfer||arrival?{...step,bench:observed.bench}:step,pending.before,view,exchange,gear);
      // A newly activated bond temporarily covers the incoming unit.
      // Keep waiting only for a matching board after an acknowledged swap.
      // Both actual portraits still have to cross-match on two frames.
      if(step.kind==='swap' && status==='check-portraits' && !view.quickEquip &&
          pending.released>pending.at && elapsed<2200) {
        prior=undefined;
        pending.landing=true;
        return result('wait','swap-overlay');
      }
      // The unit leaving the field can reach the vacated bench square
      // several frames after its replacement. Wait only for that square,
      // and still require both matching portraits to confirm the exchange.
      if (step.kind==='swap' && status==='unexpected-swap' && elapsed<3600 &&
          view.slots.bench===set(step.bench,step.source,'.') &&
          signature({...view,slots:{...view.slots,bench:step.bench}})===signature(pending.before)) {
        pending.landing=true;
        return result('wait','landing');
      }
      // During the landing animation the exact bench tile disappears
      // before the destination fills. Do not resend a drag in this gap.
      if (step.kind==='deploy' && status==='unexpected-deployment' && !view.shopOpen &&
          !view.quickEquip && !view.alternate && rows(view)===rows(pending.before) &&
          view.slots.bench===step.bench && view.level.capacity===pending.before.level.capacity &&
          view.boardCoins===pending.before.boardCoins && elapsed<3600) {
        pending.landing=true;
        return result('wait','landing');
      }
      if (status==='unchanged') {
        if (pending.landing) return stop(step.kind==='swap'?'unexpected-swap':'unexpected-deployment');
        if (step.kind==='deploy' && !pending.retry && elapsed>=1800 &&
            !view.shopOpen && !view.quickEquip && !view.alternate &&
            view.slots[step.row][step.slot-1]==='.' && view.slots.bench[step.source-1]==='+' &&
            sameBenchPortrait(pending.observed,observed,step.source)) {
          pending.retry=true;
          pending.at=capturedAt;
          delete pending.released;
          retries++;
          prior=undefined;
          return result('candidate','retry-empty-slot',{...step,retry:true});
        }
        return result('wait','unchanged');
      }
      if(status==='repriced') {
        count++;
        spent+=step.cost;
        return stop('new-shop',{report:{reason:'offer-repriced',settled:step.id,
          offers:view.shop.offers.filter(o=>o.variablePrice)}});
      }
      if(status==='unexpected-purchase' && view.shopOpen && view.shop.complete)
        return stop(status,{report:purchaseReport(step,pending.before,view)});
      if(status==='unexpected-close' && checkCopy)bonusCopy=latePurchaseCopy(pending,view,lastPurchaseSeat);
      if (status!=='ok' && !bonusCopy) return stop(status);
      if(step.kind==='swap' && steps[index+1]?.displaced &&
          (!clearLoadoutBoard(view) || view.boardCoins!==pending.before.boardCoins))return stop('check-portraits');
      if(step.kind==='buy')lastPurchaseSeat=step.merge?undefined:pending.observed.bench.indexOf('.')+1;
      if(transfer){
        transfer.move.source=transfer.to;
        upgraded={move:transfer.move,slots:observed};
      }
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
      if (report.needs.length) return stop('check-before-battle',{report});
    }
    verified=true;
    if (steps[index]?.kind==='search') {
      if (!view.shopOpen || view.quickEquip) return stop('check-store');
      const position=JSON.stringify([rows(view),view.slots.bench,view.level.capacity,view.alternate]);
      searchBoard??=position;
      if (position!==searchBoard) return stop('board-changed');
      // Reuse the existing delayed-receipt ceiling only for that shelf.
      // The search still needs two fresh full views and an exact debit.
      if(pending?.observedRoll && pending.observedRoll===inventory(view.shop))delayedShelf=true;
      if(earlier && earlier.at<capturedAt && (!pending || earlier.at>pending.at &&
          (!Number.isSafeInteger(lastInput) || earlier.at>lastInput))){
        const seed=steps[index].check({...view,shop:earlier.shop},earlier.at,lastInput,delayedShelf);
        if(seed.mode!=='wait')return stop(seed.mode==='review'?seed.reason:'check-store');
      }
      primeSearch=false;
      const search=steps[index].check(view,capturedAt,lastInput,delayedShelf);
      count+=search.count-rolls;
      spent+=search.spent-searchSpent;
      rolls=search.count;
      searchSpent=search.spent;
      if (search.mode==='candidate') {
        primeSearch=true;
        pending={at:capturedAt,before:structuredClone(view),cost:search.cost};
        prior=undefined;
        return result('candidate','search',{kind:'refresh',cost:search.cost});
      }
      if (search.mode==='wait') return result('wait',search.reason);
      if (search.mode==='found')return stop('target-found',{hits:search.hits});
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
      return stopped=result(startBattle?'ready':'done','plan-complete',bonusCopy?{bonusCopy}:{});
    }
    const step=steps[index];
    if(upgraded?.move===step && !sameBenchPortrait(upgraded.slots,observed,step.source))
      return stop('check-portraits');
    // Selling can reveal drops that were hidden by the shop. Do not
    // reopen it and execute an obsolete purchase list over visible loot.
    if (step.kind==='show' && view.rewards && (!view.rewards.clear || view.rewards.drops?.length)) {
      return stop('collect-first');
    }
    if(step.kind==='show' && step.afterDeploy && (!view.rewards?.readOnly || !view.rewards.clear ||
        view.rewards.drops?.length!==0 || view.boardCoins!==step.coins || view.shopOpen))
      return stop('check-store');
    if (step.kind==='hide' && startBattle && step.coins===undefined) {
      const report=reviewCurrencyTurn(decision,{spent,rolls,returned});
      if (report.needs.length) return stop('check-before-battle',{report});
    }
    if (step.kind==='equip') {
      if (!view.quickEquip || checkTrackedGear(observed,step,true)!=='offered') return stop('check-equipment');
    } else if (view.quickEquip) return stop('unexpected-equipment');
    if (step.kind==='swap' && checkCurrencySwap(observed,observed,step)!=='unchanged') return stop('check-portraits');
    if(step.kind==='reserve-move' && (!clearLoadoutBoard(view) || view.benchItems?.length ||
        view.slots.bench[step.to-1]!=='.' || view.slots.bench[step.source-1]!=='+' ||
        !sameBenchPortrait(reference,observed,step.source)))return stop('check-reserve-move');
    if (step.kind==='box' && !view.benchItems?.some(o=>o.slot===step.source && o.kind===step.item)) {
      return stop('check-box');
    }
    if (['deploy','swap','sell'].includes(step.kind) &&
        view.benchItems?.some(o=>o.slot===step.source)) return stop('bench-item');
    if (step.kind==='sell' && view.benchUpgrades?.bySlot?.[step.source]>step.stars) {
      return stop('check-bench-stars',{report:{slot:step.source,planned:step.stars,
        observed:view.benchUpgrades.bySlot[step.source]}});
    }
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
    if(groupBuys && !skipped && step.kind==='buy' && !step.merge){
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
