import test from 'node:test';
import assert from 'node:assert/strict';
import { battleTemplates, shopLabels, shopPortraits } from './battle-templates.mjs';
import { corroboratedRedOffer, corroboratedShopOffer, hasCurrencyCombatStrip, hoveredShopViewport, inspectBattleFrame, isLockedCurrencyPayout, isOpeningCurrencyShop, isOpeningCurrencyChoice, matchCurrencyPortrait } from './battle-vision.mjs';
import { readCurrencySlots, checkCurrencySwap, sameBenchPortrait, readBenchUpgrades } from './currency-placement.mjs';
import { createCurrencyPreparation } from './currency-prep.mjs';

test('the compact combat strip is read-only and requires crossed strokes, stage, heart, digits and coins',()=>{
  const picture=skip=>{
    const image={width:1280,height:720,data:new Uint8Array(1280*720*4)};
    const dot=(x,y,c=[238,238,238])=>image.data.set(c,4*(1280*y+x));
    const rect=(x,y,w,h,c)=>{for(let u=x;u<x+w;u++)for(let v=y;v<y+h;v++)dot(u,v,c);};
    const gold=[240,188,63];
    if(skip!=='swords'){
      for(let d=0;d<7;d++)for(let i=-1;i<=1;i++) {
        dot(458-7+d+i,11+d);dot(458+7-d+i,11+d);
      }
      dot(452,25);dot(464,25);
    }
    if(skip!=='label')rect(473,12,14,11);
    if(skip!=='heart')rect(666,13,11,10,gold);
    if(skip!=='hp')rect(686,13,4,11);
    if(skip!=='coins')rect(714,13,11,10,gold);
    if(skip==='band')rect(666,13,56,10,gold);
    return image;
  };
  assert.equal(hasCurrencyCombatStrip(picture()),true);
  assert.deepEqual(inspectBattleFrame(picture()),
    {kind:'currencyBattle',family:'currency',readOnly:true,compactHud:true});
  for(const k of ['swords','label','heart','hp','coins','band'])
    assert.equal(hasCurrencyCombatStrip(picture(k)),false,k);
  assert.equal(hasCurrencyCombatStrip({...picture(),width:1200}),false);
  assert.equal(hasCurrencyCombatStrip(null),false);
});

test('a sliding supply title may delay one preview but cannot authorize a supply choice',()=>{
  const keys=['cwSupplyBack','cwDetail','cwChoiceCount'];
  assert.equal(isOpeningCurrencyChoice(frame(keys)),true);
  assert.notEqual(inspectBattleFrame(frame(keys))?.phase,'supply');
  for(const k of keys)assert.equal(isOpeningCurrencyChoice(frame(keys.filter(x=>x!==k))),false,k);
  assert.equal(isOpeningCurrencyChoice(frame([...keys,'cwSupply'])),false);
  assert.equal(inspectBattleFrame(frame([...keys,'cwSupply']))?.phase,'supply');
});

test('the Trailblazer shop requires both shop anchors and the underlying board',()=>{
  const keys=['cwTrailTitle','cwTrailToken','cwDeploy','cwQuoteZh'];
  assert.deepEqual(inspectBattleFrame(frame(keys)),
    {kind:'choice',family:'currency',language:'zh',choiceKind:'trailblazer-store',readOnly:true});
  for(const key of keys)
    assert.notEqual(inspectBattleFrame(frame(keys.filter(k=>k!==key)))?.choiceKind,'trailblazer-store');
  assert.equal(isOpeningCurrencyChoice(frame(keys)),false);
  const opening=frame(keys.filter(k=>k!=='cwTrailToken'));
  const {x,y,width,height}=battleTemplates.cwTrailTitle;
  for(let i=y;i<y+height;i++){
    const offset=4*(i*opening.width+x);
    opening.data.copyWithin(offset-36,offset,offset+4*width);
  }
  assert.equal(isOpeningCurrencyChoice(opening),true);
  assert.equal(inspectBattleFrame(opening),null);
});
test('a black market needs all labels and hides the underlying deploy button',()=>{
  const keys=['cwMarketTitle','cwMarketRotate','cwMarketSpecial'];
  assert.deepEqual(inspectBattleFrame(frame([...keys,'cwDeploy'])),
    {kind:'choice',family:'currency',language:'zh',choiceKind:'black-market',readOnly:true});
  for(const key of keys)
    assert.notEqual(inspectBattleFrame(frame(keys.filter(k=>k!==key)))?.choiceKind,'black-market');
});
test('duet is a read-only decision only with the title and complete instructions',()=>{
  const keys=['cwDuetTitle','cwDuetInstruction','cwDuetBonus'];
  assert.deepEqual(inspectBattleFrame(frame([...keys,'cwDeploy'])),
    {kind:'choice',family:'currency',language:'zh',choiceKind:'duet',readOnly:true});
  for(const key of keys)assert.notEqual(
    inspectBattleFrame(frame([...keys.filter(k=>k!==key),'cwDuetPending']))?.choiceKind,'duet');
});
test('the Chinese tracked recipe requires the title, green check and cancel caption',()=>{
  const labels=['cwTrackTitleZh','cwTrackConfirmZh','cwTrackCancelZh'];
  const closed=['cwBook','cwPhase','cwDeploy','cwStoreClosedZh'];
  const active=inspectBattleFrame(frame([...closed,...labels]));
  assert.equal(active?.shopOpen,false);
  assert.deepEqual(active.quickEquip,{readOnly:true,canDismiss:true});
  assert.equal(active.guideAvailable,undefined);
  for(const shift of [0,12]){
    const variant=keys=>{
      const p=frame([...closed,...keys]);
      const {x,y,width,height}=battleTemplates.cwTrackTitleZh;
      for(let j=y;j<y+height&&shift;j++){
        const start=(j*p.width+x)*4;
        p.data.copyWithin(start+shift*4,start,start+width*4);
        p.data.fill(0,start,start+shift*4);
      }
      return inspectBattleFrame(p)?.quickEquip;
    };
    assert.deepEqual(variant(labels),active.quickEquip);
    for(const name of labels)assert.equal(variant(labels.filter(k=>k!==name)),undefined);
  }
});
test('two tracked recipes require two checkmarks, their title and a single lower Cancel',()=>{
  const read=omit=>{
    const p=frame(['cwBook','cwPhase','cwDeploy','cwStoreClosedZh']);
    for(const [name,offset] of [['Title',0],['Confirm',0],['Confirm',39],['Cancel',39],['Cancel',0]]){
      if(name+offset===omit || name==='Cancel' && !offset && omit!=='both')continue;
      const key='cwTrack'+name+'Zh',src=frame([key]);
      const {x,y,width,height}=battleTemplates[key];
      for(let i=y;i<y+height;i++){
        const a=(i*p.width+x)*4;
        p.data.set(src.data.subarray(a,a+width*4),a+offset*p.width*4);
      }
    }
    return inspectBattleFrame(p)?.quickEquip;
  };
  assert.deepEqual(read(),{readOnly:true,canDismiss:true,rows:2});
  for(const omit of ['Title0','Confirm0','Confirm39','Cancel39','both'])assert.equal(read(omit),undefined);
});

test('a hack choice obscures the underlying board and has no clickable target',()=>{
  const keys=['cwHackZh','cwHackDetailZh','cwHackConfirmZh'];
  const modal=frame([...keys,'battle','phase','bench','cwDeploy']);
  assert.deepEqual(inspectBattleFrame(modal),
    {kind:'choice',family:'currency',language:'zh',choiceKind:'hacker',readOnly:true});
  for(const key of keys)
    assert.notEqual(inspectBattleFrame(frame(keys.filter(k=>k!==key)))?.choiceKind,'hacker');
});

// Compose only the controls under test, leaving the rest of the viewport blank.
function frame(symbols, { pad = 0, gold = true, brightness = 1, lowerShift = 0, relicShift, refreshShift=0 } = {}) {
  const width = 880 + 2 * pad;
  const height = 495;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const name of symbols) {
    const patch = battleTemplates[name];
    const relicTitle = name === 'completed' && relicShift !== undefined;
    let top = patch.y;
    if(name==='cwRefresh'||name==='cwFreeRefresh')top+=refreshShift;
    if (['battle', 'bench', 'continueChallenge'].includes(name)) top += lowerShift;
    if (relicTitle) top += 9 + relicShift;
    if (name === 'conversion') top += relicShift ?? 0;
    const pixels = Buffer.from(patch.pixels, 'base64');
    assert.equal(pixels.length, patch.width * patch.height);
    for (let i = 0; i < pixels.length; i++) {
      const x = pad + patch.x + (i % patch.width) * patch.step;
      const y = top + Math.floor(i / patch.width) * patch.step;
      const offset = 4 * (y * width + x);
      const value = brightness * (pixels[i] - (relicTitle ? 60 : 0));
      data[offset] = data[offset + 1] = data[offset + 2] = value;
      if (gold && name.startsWith('auto')) {
        data[offset] = value * 1.15;
        data[offset + 2] = value * 0.55;
      }
      data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

test('a blue special entrance with both shop anchors only hands off the node',()=>{
  const blue=symbols=>{
    const f=frame(symbols);
    for(let y=330;y<359;y++)for(let x=761;x<=775;x++)f.data.set([44,164,213,255],4*(880*y+x));
    for(let y=340;y<350;y++)for(let x=807;x<=845;x+=4)f.data.set([232,237,249,255],4*(880*y+x));
    return f;
  };
  for(const cues of [['cwShop','cwStoreHideZh','cwRefresh'],['cwBook','cwPhase','cwStoreClosedZh']]){
    assert.deepEqual(inspectBattleFrame(blue(cues)),{kind:'currencyNotice',family:'currency',
      phase:'special-preparation',language:'zh',readOnly:true});
    assert.notEqual(inspectBattleFrame(frame(cues))?.phase,'special-preparation');
    assert.notEqual(inspectBattleFrame(blue(cues.slice(1)))?.phase,'special-preparation');
  }
  const keys=['cwShop','cwStoreHideZh','cwFreeRefresh','cwTeaBreakZh'];
  const tea=inspectBattleFrame(blue(keys));
  assert.equal(tea?.alternate,'tea-break');
  assert.equal(tea?.shop?.refreshCost,0);
  for(const key of keys)assert.notEqual(inspectBattleFrame(blue(keys.filter(k=>k!==key)))?.alternate,'tea-break');
  assert.notEqual(inspectBattleFrame(frame(keys))?.alternate,'tea-break');
});

test('only the first six Chinese reserve seats can contain an empty shuffle glyph',()=>{
  const f=frame(['cwBook','cwPhase','cwDeploy','cwStoreClosedZh','cwShuffleEmpty']);
  const glyph=battleTemplates.cwShuffleEmpty;
  for(let y=0;y<glyph.height;y++){
    const start=((glyph.y+y)*f.width+glyph.x)*4;
    const span=f.data.slice(start,start+glyph.width*4);
    for(const offset of [-5,-4,-2,1,2,3])
      f.data.set(span,start+4*Math.round(offset*57.2));
  }
  const s=inspectBattleFrame(f).slots.bench;
  assert.equal(s.slice(0,2),'..');
  assert.equal(s[3],'.');
  assert.equal(s[5],'.');
  assert.ok(!s.slice(6).includes('.'));
  assert.notEqual(s[2],'.');
});
test('the Chinese preparation banner is passive until the store settles',()=>{
  const render=(lettering=true,wing=true,fading=false)=>{
    const f=frame(['cwBook','cwPhase','cwDeploy','cwStoreClosedZh']);
    for(let x=338;x<(wing?542:490);x++)for(let y=219;y<248;y++){
      const ink=lettering && x>402 && x<476 && x%6<2;
      const pale=fading && (x<400 || x>480);
      f.data.set(ink?[8,60,98]:pale?[76,164,206]:[72,211,249],4*(x+f.width*y));
    }
    return inspectBattleFrame(f);
  };
  assert.deepEqual(render(),{kind:'preparation',family:'currency',language:'zh',entering:true,readOnly:true});
  assert.deepEqual(render(true,true,true),render());
  for(const v of [render(false),render(true,false),render(true,false,true),render(false,true,true)])
    assert.equal(v.shopOpen,false);
});
test('greyed payout needs separated anchors and cannot establish a ready board',()=>{
  const cue=['cwPhase','cwBook','cwQuoteZh'];
  assert.equal(isLockedCurrencyPayout(frame(cue)),true);
  assert.equal(inspectBattleFrame(frame(cue)),null);
  for(const k of cue)assert.equal(isLockedCurrencyPayout(frame(cue.filter(x=>x!==k))),false);
  for(const k of ['cwStoreHideZh','cwStoreClosedZh','cwRole','cwShop','cwBuyXpZh'])
    assert.equal(isLockedCurrencyPayout(frame([...cue,k])),false);
});
test('opening hacker and boss shop layouts only delay passive previews until the missing controls appear',()=>{
  const boss=['cwBuyXpZh','cwStoreHideZh','cwPhase'];
  const hack=['cwDeploy','cwHackZh','cwHackConfirmZh'];
  for(const [set,check] of [[boss,isOpeningCurrencyShop],[hack,isOpeningCurrencyChoice]]){
    assert.equal(check(frame(set)),true);
    for(const k of set)assert.equal(check(frame(set.filter(x=>x!==k))),false);
    assert.equal(inspectBattleFrame(frame(set)),null);
  }
  for(const key of ['cwRefresh','cwFreeRefresh','cwShop'])assert.equal(isOpeningCurrencyShop(frame([...boss,key])),false);
  for(const key of ['cwRefresh','cwFreeRefresh']){
    const late=['cwBuyXpZh','cwStoreHideZh','cwRole',key];
    assert.equal(isOpeningCurrencyShop(frame(late)),true);
    assert.equal(inspectBattleFrame(frame(late)),null);
    for(const k of late)assert.equal(isOpeningCurrencyShop(frame(late.filter(x=>x!==k))),false);
    for(const k of ['cwShop','cwPhase'])assert.equal(isOpeningCurrencyShop(frame([...late,k])),false);
  }
  assert.equal(isOpeningCurrencyChoice(frame([...hack,'cwHackDetailZh'])),false);
});

test('shop opening is a wait-only cue and cannot become a board or a refresh',()=>{
  const anchors=['cwStoreHideZh','cwPhase','cwDeploy'];
  const f=frame(anchors,{pad:80});
  assert.equal(isOpeningCurrencyShop(f),true);
  assert.equal(inspectBattleFrame(f),null);
  assert.equal(isOpeningCurrencyShop(null),false);
  for(const k of anchors)assert.equal(isOpeningCurrencyShop(frame(anchors.filter(s=>s!==k))),false);
  for(const k of ['cwShop','cwRefresh','cwFreeRefresh'])assert.equal(isOpeningCurrencyShop(frame([...anchors,k])),false);
  for(const cost of ['cwRefresh','cwFreeRefresh']){
    const late=['cwStoreHideZh','cwDeploy',cost];
    assert.equal(isOpeningCurrencyShop(frame(late)),true);
    assert.equal(inspectBattleFrame(frame(late)),null);
    for(const k of late)assert.equal(isOpeningCurrencyShop(frame(late.filter(s=>s!==k))),false);
    assert.equal(isOpeningCurrencyShop(frame([...late,'cwShop'])),false);
    const overshoot=frame(late,{refreshShift:4});
    assert.equal(isOpeningCurrencyShop(overshoot),true);
    assert.equal(inspectBattleFrame(overshoot),null);
    assert.equal(isOpeningCurrencyShop(frame(late,{refreshShift:12})),false);
  }
});

test('red digits are corroborated only above a known balance and for a fixed price',()=>{
  const name='千冶·刃',digit={score:.97,cost:4},label={name,cost:4,score:.96};
  const signature=Buffer.from(shopPortraits[name],'hex');
  assert.deepEqual(corroboratedRedOffer(digit,label,signature,3),{name,cost:4});
  for(const coins of [-1,3.5,4,5,NaN,null,undefined])assert.equal(corroboratedRedOffer(digit,label,signature,coins),undefined);
  for(const d of [null,{...digit,score:.909},{...digit,cost:5}])assert.equal(corroboratedRedOffer(d,label,signature,3),undefined);
  for(const l of [null,{...label,score:.889},{...label,name:'镜流'}])assert.equal(corroboratedRedOffer(digit,l,signature,3),undefined);
  assert.equal(corroboratedRedOffer(digit,label,null,3),undefined);
  const dynamic='星神★阿哈';
  assert.equal(corroboratedRedOffer(digit,{...label,name:dynamic},Buffer.from(shopPortraits[dynamic],'hex'),3),undefined);
});

test('a hovered Chinese offer is realigned locally only for a bright expanded rim',()=>{
  const data=new Uint8Array(1280*720*4),view={data,scale:1280/880,stride:5120,left:0,top:0};
  const start=4*(221*1280+975);
  data.fill(243,start,start+4*91);
  assert.equal(hoveredShopViewport(view,4),undefined);
  data.fill(243,start,start+4*137);
  const aligned=hoveredShopViewport(view,4);
  assert.equal(aligned.scale,view.scale*1.06);
  assert.equal(aligned.top,-143*.06);
  assert.equal(aligned.left,-1043*.06);
  for(const n of [-1,0,1,2,3,5])assert.equal(hoveredShopViewport(view,n),undefined);
  assert.equal(hoveredShopViewport({...view,top:12},4),undefined);
  assert.equal(hoveredShopViewport({...view,scale:1},4),undefined);
  assert.equal(view.top,0);
});
test('an animated quote needs a matching label, portrait and legible price on this frame',()=>{
  const digit={score:.883,cost:4},label={name:'星神★阿哈',score:.897,cost:4};
  const signature=Buffer.from(shopPortraits[label.name],'hex');
  assert.deepEqual(corroboratedShopOffer(digit,label,signature),{name:label.name,cost:4});
  for(const d of [null,{cost:4},{score:.879,cost:4},{score:.98,cost:5}])
    assert.equal(corroboratedShopOffer(d,label,signature),undefined);
  for(const l of [null,{...label,score:.86},{...label,name:'镜流'},{...label,cost:5}])
    assert.equal(corroboratedShopOffer(digit,l,signature),undefined);
  assert.equal(corroboratedShopOffer(digit,label,Buffer.from(shopPortraits['镜流'],'hex')),undefined);
  assert.equal(corroboratedShopOffer(digit,label,null),undefined);
});

test('lit upgrades still require an independently verified price', () => {
  for (const [name,price,code] of [
    ['桂乃芬',1,'0f7e1e752769d75f875a09fe0fe69d03'],
    ['飞霄',3,'2e6424746f80e34b754e303553fd1b07'],
    ['爻光',3,'3e5f74fd67f3f1d6a1f8e8ff557f4d03'],
    ['爻光',3,'2c5f3cfce7f3f1d4a1b8e8ff55ff4103'],
  ]) {
    const signature=Buffer.from(code,'hex');
    assert.equal(matchCurrencyPortrait(signature,price),name);
    assert.equal(matchCurrencyPortrait(signature,price+1),undefined);
  }
});

test('the English store must be positively closed before reviewing a covered drop', () => {
  const board=['battle','bench'];
  const read=(...labels)=>inspectBattleFrame(frame([...board,...labels],{pad:40}));
  assert.equal(read('phase','cwStoreClosedEn').shopOpen,false);
  assert.equal(read('phase').shopOpen,undefined);
  assert.equal(read('cwStoreClosedEn').shopOpen,undefined);
  assert.equal(read('phase','cwStoreClosedEn','cwGuideBookEn').guideAvailable,undefined);
  assert.equal(read('phase','cwStoreClosedEn','cwGuideBookEn','cwGuideAdjacentEn').guideAvailable,true);
  assert.equal(read('phase','cwStoreClosedEn','cwGuideBookEn','cwGuideAdjacentEn',
    'cwStoreTitleEn','cwStoreHideEn','cwStoreRefreshEn').guideAvailable,undefined);
  assert.equal(read('cwStoreTitleEn','cwStoreHideEn','cwStoreRefreshEn').shopOpen,true);
});

test('the promotion-match lineup needs its header, both table labels and Next',()=>{
  const labels=['cwTriggerEn','cwPageEn','cwLineupEn','cwBondsEn'];
  for(const pad of [0,40]) {
    const view=inspectBattleFrame(frame(labels,{pad}));
    assert.equal(view.kind,'currencyResult');
    assert.equal(view.phase,'team');
    assert.deepEqual(view.exit,[440+pad,413]);
    for(const omit of labels) {
      const partial=inspectBattleFrame(frame(labels.filter(label=>label!==omit),{pad}));
      assert.notEqual(partial?.kind,'currencyResult');
    }
  }
});

test('an English skip, weapon choice or active recommendation needs all of its independent labels',()=>{
  for (const [labels,kind] of [
    [['cwBasicWeaponEn','cwSelectOneEn'],'currencyBox'],
    [['cwTrackingTitleEn','cwTrackingActiveEn','cwTrackingRowEn'],'currencyTracking'],
    [['cwSellDetailsEn','cwSellWordEn','cwSellPlusEn'],'currencyUnit'],
  ]) {
    const page=inspectBattleFrame(frame(labels));
    assert.equal(page?.kind,kind);
    assert.equal(page?.sale,undefined);
    for(let n=0;n<labels.length;n++){
      assert.notEqual(inspectBattleFrame(frame(labels.filter((_,k)=>k!==n)))?.kind,kind);
    }
  }
  const skip=(...symbols)=>inspectBattleFrame(frame(['phase','bench','cwStoreClosedEn',...symbols]));
  assert.equal(skip('cwSkipWordEn','cwSkipArrowEn')?.alternate,'skip');
  for(const word of ['cwSkipWordEn','cwSkipArrowEn'])assert.equal(skip(word)?.alternate,undefined);
});

// Synthetic selected bench cards use two colours in place of a portrait.
// The right-side badge obscures the first few pixels of the Chinese border.
function benchTile({data,width},slot,{selected=false,changed=false}={}) {
  const center=Math.round(201+57.2*(slot-1));
  const put=(x,y,colour)=>data.set(colour,4*(y*width+center+x));
  for(let x=-21;x<=21;x++)for(let y=391;y<436;y++){
    const v=(x<0)!==changed?74:201;
    put(x,y,[v,v,v]);
  }
  if(selected)for(let y=383;y<=440;y++){
    put(-25,y,[228,228,228]);
    if(y>=401)put(25,y,[228,228,228]);
    if(y===383||y===440)for(let x=-25;x<=25;x++)put(x,y,[228,228,228]);
  }
}

function zhUnit({slot=1,price=2,stars=1,equipment=0,changed=false,other,omit}={}) {
  const names=['cwBook','cwPhase','cwStoreClosedZh','cwSellDetailsZh','cwSellWordZh','cwSellPlusEn',
    stars===1?'cwUnitOneZh':'cwUnitTwoZh','cwRefund'+price+([2,5,8,11].includes(price)?'Zh':'En')];
  const v=frame(names.filter(n=>n!==omit));
  const p=battleTemplates.cwSellEmptyEn,pixels=Buffer.from(p.pixels,'base64');
  for(let j=0;j<3;j++)for(let i=0;i<pixels.length;i++){
    const x=i%p.width,y=Math.floor(i/p.width);
    const value=j<equipment?((x+y)%4<2?89:199):pixels[i];
    if(!j && omit==='equipment')continue;
    v.data.set([value,value,value],4*((p.y+y)*v.width+p.x+x+(j-1)*40));
  }
  benchTile(v,slot,{selected:true,changed});
  if(other)benchTile(v,other,{selected:true});
  return inspectBattleFrame(v);
}

test('Chinese sale details require a single visible border, price, stars and equipment',()=>{
  for(const [slot,price] of [[1,2],[2,1],[4,3],[6,4],[8,5]]){
    assert.deepEqual(zhUnit({slot,price}).sale,{slot,stars:1,refund:price,equipped:0,emptyEquipment:true});
  }
  assert.deepEqual(zhUnit({price:3,stars:2,equipment:1}).sale,
    {slot:1,stars:2,refund:3,equipped:1,emptyEquipment:false});
  for(const omit of ['cwBook','cwPhase','cwStoreClosedZh','cwSellDetailsZh','cwSellWordZh',
    'cwSellPlusEn','cwUnitOneZh','cwRefund2Zh','equipment']){
    assert.equal(zhUnit({omit})?.sale,undefined,omit);
  }
  assert.equal(zhUnit({other:3}).sale,undefined);
  assert.equal(zhUnit({slot:9})?.sale,undefined);
});

const saleOffer={id:'s5',name:'云璃',cost:2};
const salePlan={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',
  pendingChoice:false,reserve:20,sell:[{from:1,name:'流萤',verified:true}]};

function saleBoard(bench,coins,open=false,sold=false) {
  const image=frame([]);
  for(let k=0;k<bench.length;k++)if(bench[k]==='+')benchTile(image,k+1);
  const slots=readCurrencySlots({...image,stride:4*image.width,top:0,left:0,scale:1},open);
  Object.assign(slots,{front:'++..',back:'......',deployed:2,bench,benchUsed:bench.split('+').length-1});
  const shop={language:'zh',coins,readOnly:true,complete:true,unresolved:[],
    soldOut:['s1','s2','s3','s4',...(sold?['s5']:[])],offers:sold?[]:[saleOffer]};
  return {kind:'preparation',family:'currency',shopOpen:open,language:'zh',slots,
    level:{readOnly:true,capacity:6,cost:4},...(open?{shop}:{boardCoins:coins})};
}

function driveSale(input) {
  const check=createCurrencyPreparation(input);
  let t=0;
  return (v,delta=150)=>{
    const first=check(v,t+=delta);
    return first.mode==='wait'?check(v,t+=150):first;
  };
}

test('bench star hints veto a mistaken sale before inspection without authorizing a sale',()=>{
  const view={data:new Uint8Array(1280*720*4),stride:1280*4,scale:1280/880,left:0,top:0};
  const mark=(x,y)=>{for(let i=-3;i<=3;i++)for(const [dx,dy] of [[0,i],[i,0]])
    view.data.set([255,228,189,255],view.stride*(y+dy)+4*(x+dx));};
  for(const x of [287,298,375])mark(x,635);
  for(const x of [447,458,469])mark(x,628);
  const stars=readBenchUpgrades(view,{bench:'+++......'});
  assert.deepEqual(stars,{readOnly:true,bySlot:{1:2,3:3}});
  assert.equal(readBenchUpgrades(view,{bench:'.+.......'}),undefined);
  const plain=saleBoard('+........',20),before={...plain,benchUpgrades:stars};
  assert.throws(()=>driveSale({...salePlan,before}),/2 星标记/);
  const changed=driveSale({...salePlan,before:plain})(before);
  assert.deepEqual([changed.reason,changed.count],['check-bench-stars',0]);
  const expect={...salePlan,before,sell:[{from:1,name:'白露',stars:2,refund:5,verified:true}]};
  const wrong=driveSale(expect);
  assert.equal(wrong(before).kind,'inspect-sale');
  assert.equal(wrong(zhUnit({price:5,stars:1})).reason,'check-sale');
  const ok=driveSale(expect);
  assert.equal(ok(before).kind,'inspect-sale');
  assert.equal(ok(zhUnit({price:5,stars:2})).kind,'sell');
  assert.equal(ok(saleBoard('.........',25)).returned,5);
});

test('a three-cost two-star bench sale needs a live +8 quote, matched portrait and exact proceeds',()=>{
  const before=saleBoard('+........',20);
  const spec={from:1,name:'镜流',verified:true,stars:2,refund:8};
  const plan=(change={})=>({...salePlan,before,sell:[{...spec,...change}]});
  const run=driveSale(plan());
  assert.equal(run(before).kind,'inspect-sale');
  assert.equal(run(zhUnit({price:8,stars:2})).kind,'sell');
  assert.equal(run(saleBoard('.........',28)).returned,8);
  for(const bad of [{name:'白露'},{refund:7},{refund:5},{stars:1},{name:'寒鸦'}])
    assert.throws(()=>driveSale(plan(bad)));
  for(const bad of [{price:5},{changed:true},{equipment:1}]){
    const guard=driveSale(plan());
    guard(before);
    assert.notEqual(guard(zhUnit({price:8,stars:2,...bad})).kind,'sell');
  }
  assert.equal(zhUnit({price:8,stars:1}).sale,undefined);
});

test('a four-cost two-star reserve needs the entire +11 quote and both stars',()=>{
  const before=saleBoard('+........',20);
  const sale={from:1,name:'刃',verified:true,stars:2,refund:11};
  const run=()=>driveSale({...salePlan,before,sell:[sale]});
  const ok=run();
  assert.equal(ok(before).kind,'inspect-sale');
  assert.equal(ok(zhUnit({price:11,stars:2})).kind,'sell');
  assert.equal(ok(saleBoard('.........',31)).returned,11);
  for(const changed of [{price:1},{price:8},{stars:1},{equipment:1},{changed:true}]){
    const guard=run();
    guard(before);
    assert.notEqual(guard(zhUnit({price:11,stars:2,...changed})).kind,'sell');
  }
});

test('an exact refund can open the next inspection without shortcutting its price check',()=>{
  const before=saleBoard('++.......',20,true);
  const start=()=>{
    const run=createCurrencyPreparation({...salePlan,before,
      sell:[...salePlan.sell,{from:2,name:'星期日',verified:true}]},{groupBuys:true});
    run(before,100);
    assert.equal(run(before,250).kind,'inspect-sale');
    assert.equal(run(zhUnit(),500).mode,'wait');
    assert.equal(run(zhUnit(),750).kind,'sell');
    return run;
  };
  const observed={...saleBoard('.+.......',22),rewards:{readOnly:true,clear:true,drops:[]}};
  const fast=start();
  assert.equal(fast(observed,1150).kind,'inspect-sale');
  assert.equal(fast(zhUnit({slot:2}),1400).reason,'confirm-sale');
  assert.equal(fast(zhUnit({slot:2}),1650).kind,'sell');
  for(const patch of [{rewards:undefined},{boardCoins:21},{assist:{}},{ui:{covered:true}}])
    assert.notEqual(start()({...observed,...patch},1150).mode,'candidate');
});
test('one Chinese plan can sell twice, reopen the verified shop and spend only the proceeds',()=>{
  const before=saleBoard('++.......',20,true);
  const send=driveSale({...salePlan,before,buy:[saleOffer],sell:[...salePlan.sell,
    {from:2,name:'灵砂',verified:true,stars:2,returnEquipment:1}]});
  const quote=zhUnit();
  assert.equal(send(before).kind,'inspect-sale');
  assert.equal(send(quote).kind,'sell');
  assert.equal(send(quote).mode,'wait');
  assert.equal(send(saleBoard('.+.......',22)).kind,'inspect-sale');
  assert.equal(send(zhUnit({slot:2,stars:2,price:3,equipment:1})).kind,'sell');
  assert.equal(send(saleBoard('.........',25)).kind,'show');
  assert.equal(send(saleBoard('.........',25,true)).kind,'buy');
  const end=send(saleBoard('+........',23,true,true));
  assert.deepEqual([end.mode,end.count,end.returned,end.spent],['done',6,5,2]);
});

test('a reviewed special offer cannot block a bench sale or authorize a purchase',()=>{
  const before=saleBoard('+........',26,true);
  Object.assign(before.shop,{offers:[],unresolved:['s5'],complete:false});
  const review={drops:'collected',unknownOffersChecked:true};
  const plan={...salePlan,before,review};
  const send=driveSale(plan);
  assert.equal(send(before).kind,'inspect-sale');
  assert.equal(send(zhUnit({slot:1})).kind,'sell');
  const done=send(saleBoard('.........',28));
  assert.deepEqual([done.mode,done.returned],['done',2]);
  for(const change of [{review:{}},{review:{unknownOffersChecked:true}},
    {buy:[saleOffer]},{xpBuys:1,levelTo:7},{search:{reserve:20}},
    {before:{...before,slots:{...before.slots,bench:'+.?......',benchUsed:null}}}])
    assert.throws(()=>driveSale({...plan,...change}));
  const changed=driveSale(plan)({...before,shop:{...before.shop,coins:28}});
  assert.equal(changed.reason,'different-board');
  const reject=driveSale(plan);
  reject(before);
  assert.equal(reject(zhUnit({price:3})).reason,'check-sale');
});

test('closing the shop is not a failed sale while the original unit and balance are still visible',()=>{
  const before=saleBoard('++.......',26,true);
  const send=driveSale({...salePlan,before,sell:[{from:2,name:'星期日',verified:true},
    {from:1,name:'白露',verified:true}]});
  assert.equal(send(before).source,2);
  assert.equal(send(zhUnit({slot:2})).kind,'sell');
  assert.equal(send(saleBoard('++.......',26)).mode,'wait');
  assert.equal(send(saleBoard('++.......',26)).mode,'wait');
  const next=send(saleBoard('+........',28));
  assert.deepEqual([next.kind,next.source,next.returned],['inspect-sale',1,2]);
  assert.equal(send(zhUnit({slot:1})).kind,'sell');
  const done=send(saleBoard('.........',30));
  assert.deepEqual([done.mode,done.count,done.returned],['done',4,4]);
});

test('an obscured refund waits for two readable balances and never resends the sale',()=>{
  const before=saleBoard('+........',20,true);
  const start=()=>{
    const run=createCurrencyPreparation({...salePlan,before});
    run(before,1);
    assert.equal(run(before,140).kind,'inspect-sale');
    run(zhUnit(),460);
    assert.equal(run(zhUnit(),620).kind,'sell');
    return run;
  };
  const obscured=saleBoard('.........',22);
  delete obscured.boardCoins;
  const run=start();
  assert.equal(run(obscured,1200).reason,'sale-balance');
  assert.equal(run(obscured,1500).returned,0);
  assert.equal(run(saleBoard('.........',22),1700).reason,'confirm');
  assert.equal(run(obscured,1950).reason,'sale-balance');
  assert.equal(run(saleBoard('.........',22),2200).mode,'wait');
  assert.equal(run(saleBoard('.........',22),2430).returned,2);
  const late=start();
  late(obscured,4300);
  assert.equal(late(obscured,4520).reason,'unexpected-sale');
  const wrong=start();
  wrong(obscured,1200);
  wrong(saleBoard('.........',21),1400);
  assert.equal(wrong(saleBoard('.........',21),1600).reason,'unexpected-sale');
});

test('an opening sale panel can settle, but two complete matching quotes are still mandatory',()=>{
  const before=saleBoard('+........',20);
  const send=createCurrencyPreparation({...salePlan,before});
  const panel={kind:'currencyUnit',family:'currency',language:'zh',readOnly:true};
  send(before,1);
  assert.equal(send(before,140).kind,'inspect-sale');
  assert.equal(send(panel,525).reason,'opening-sale');
  assert.equal(send(zhUnit(),750).reason,'confirm-sale');
  assert.equal(send(panel,1000).reason,'opening-sale');
  assert.equal(send(zhUnit(),1170).reason,'confirm-sale');
  assert.equal(send(zhUnit(),1330).kind,'sell');
  const timeout=driveSale({...salePlan,before});
  timeout(before);
  assert.equal(timeout(panel,1900).reason,'check-sale');
});

test('a bench sale cannot continue after changed terms, a lost receipt or an occupied source',()=>{
  const before=saleBoard('+........',20);
  const plan={...salePlan,before};
  for(const details of [{price:5},{stars:2},{equipment:1},{slot:2},{changed:true}]){
    const send=driveSale(plan);
    assert.equal(send(before).kind,'inspect-sale');
    assert.equal(send(zhUnit(details)).reason,'check-sale');
  }
  for(const [bench,balance] of [['.........',21],['+........',22],['.........',22]]){
    const send=driveSale(plan);
    send(before);
    assert.equal(send(zhUnit()).kind,'sell');
    const late=balance===22 && bench[0]==='.';
    const end=send(saleBoard(bench,balance),late?7000:200);
    assert.equal(end.reason,late?'missing-receipt':'unexpected-sale');
    assert.equal(end.returned,0);
    assert.equal(send(before).mode,'review');
  }
  assert.throws(()=>driveSale({...plan,keep:[1]}));
  assert.throws(()=>driveSale({...plan,sell:[{...plan.sell[0],refund:5}]}));
  assert.throws(()=>driveSale({...plan,sell:[{...plan.sell[0],verified:false}]}));
});

test('Chinese XP progress behind the label needs the four-coin quote and a full level digit',()=>{
  const filled=(include=true,level=true,header=true)=>{
    const v=frame(['cwBook','cwPhase','cwDeploy','cwStoreClosedZh',
      ...(header?['cwBuyXpZh']:[]),...(level?['cwLevel5En']:[]),...(include?['cwXpPaleEn']:[])]);
    for(let y=389;y<429;y++)for(let x=111;x<163;x++){
      for(let c=0;c<3;c++)v.data[(y*880+x)*4+c]+=80;
    }
    return inspectBattleFrame(v);
  };
  assert.deepEqual(filled().level,{readOnly:true,capacity:5,cost:4});
  assert.equal(filled(false).level,undefined);
  assert.equal(filled(true,false).level,undefined);
  assert.equal(filled(true,true,false).level,undefined);
});

test('low XP price stripe still needs the store, Chinese XP header and a level',()=>{
  const labels=['cwBook','cwPhase','cwDeploy','cwStoreClosedZh','cwBuyXpZh','cwLevel6En','cwQuoteLowZh'];
  const read=skip=>inspectBattleFrame(frame(labels.filter(n=>n!==skip)))?.level;
  assert.deepEqual(read(),{readOnly:true,capacity:6,cost:4});
  for(const label of ['cwBuyXpZh','cwLevel6En','cwQuoteLowZh'])assert.notEqual(read(label)?.cost,4);
});

test('Chinese level digits stay distinct when the XP fill crosses the strokes',()=>{
  const level=(n,edge,header=true)=>{
    const im=frame(['cwBook','cwPhase','cwDeploy','cwStoreClosedZh',
      ...(header?['cwBuyXpZh']:[]),'cwLevel'+n+'En','cwXpPaleEn']);
    const {x,y,width,height}=battleTemplates.cwLevel6En;
    for(let j=edge;j<height;j++)for(let k=0;k<width;k++){
      for(let c=0;c<3;c++)im.data[((y+j)*880+x+k)*4+c]+=j===edge?132:84;
    }
    return inspectBattleFrame(im).level;
  };
  for(const n of [3,4,5,6,7,8,9])for(const edge of [3,9,15,21]){
    assert.deepEqual(level(n,edge),{readOnly:true,capacity:n,cost:4},'level '+n+', fill '+edge);
  }
  assert.equal(level(6,15,false),undefined);
});

test('recycling a capture buffer cannot carry a level, price or actionable board between frames',()=>{
  const symbols=['cwBook','cwPhase','cwDeploy','cwStoreClosedZh','cwBuyXpZh'];
  const im=frame([...symbols,'cwLevel6En','cwXpPaleEn']);
  assert.equal(inspectBattleFrame(im).level.capacity,6);
  im.data.set(frame([...symbols,'cwLevel7En','cwXpPaleEn']).data);
  assert.equal(inspectBattleFrame(im).level.capacity,7);
  im.data.set(frame([...symbols,'cwLevel7En']).data);
  assert.deepEqual(inspectBattleFrame(im).level,{readOnly:true,capacity:7});
  im.data.fill(0);
  assert.equal(inspectBattleFrame(im),null);
});

test('the moving XP highlight can cross the Chinese header but never replace the price',()=>{
  const im=(edge,price=true,header=true)=>{
    const v=frame(['cwBook','cwPhase','cwDeploy','cwStoreClosedZh',
      ...(header?['cwBuyXpZh']:[]),'cwLevel6En',...(price?['cwXpPaleEn']:[])]);
    for(let y=edge;y<=429;y++)for(let x=111;x<163;x++){
      for(let c=0;c<3;c++)v.data[(y*880+x)*4+c]+=y===edge?140:80;
    }
    return inspectBattleFrame(v).level;
  };
  for(const y of [390,395,399,402])assert.deepEqual(im(y),{readOnly:true,capacity:6,cost:4});
  assert.equal(im(395,false),undefined);
  assert.equal(im(395,true,false),undefined);
});

test('only the Chinese shop banner, full roster, level and quote corroborate a guild refresh',()=>{
  const ribbon=Buffer.from('AAAAAAAAwCPyUQAAECKKCADgr6AAAAAQCp8PAACBolAAABA+kA8AAAAAAAAAAAAAAAAAAAAAAAAAEAAAAACAAwMAAAB8IAAAAOAPAgAAAMchAAAAMBkCAAAAOCAAAACAAwIAAAAQAAAAAAAAAAA=','base64');
  function read(skip){
    const src=frame(['cwShop','cwDeploy','cwStoreHideZh','cwRefresh','cwLevel9En',...(skip==='quote'?[]:['cwXpPaleEn'])]);
    for(const [y,start,n] of [[222,362.75,4],[318,311.25,6]])for(let k=0;k<n;k++){
      const x=Math.round(start+51.5*k);
      for(let i=-19;i<=19;i++)for(let j=-19;j<=19;j++){
        const empty=y===318 && (k===0 || skip==='unit' && k===1);
        src.data.set(empty?[41,32,95]:i<0?[90,60,30]:[235,202,170],4*((y+j)*880+x+i));
      }
    }
    const im={data:new Uint8Array(1280*720*4),width:1280,height:720};
    for(let y=0;y<720;y++)for(let x=0;x<1280;x++){
      const addr=4*(Math.floor((y+.5)*880/1280)*880+Math.floor((x+.5)*880/1280));
      im.data.set(src.data.subarray(addr,addr+4),4*(y*1280+x));
    }
    let n=0;
    for(let y=544;y<584;y+=2)for(let x=153;x<241;x+=2,n++){
      const hidden=y<562?skip==='title':skip==='arrow';
      const dark=!hidden && ribbon[n>>3]&(1<<(n%8));
      im.data.set(dark?[18,30,24]:skip==='green'?[185,233,244]:[150,232,170],4*(1280*y+x));
    }
    return inspectBattleFrame(im);
  }
  const v=read();
  assert.deepEqual(v.refreshLevel,{readOnly:true,capacity:9,cost:4,bonus:'guild'});
  assert.equal(v.level,undefined);
  for(const skip of ['quote','unit','green','arrow','title'])assert.equal(read(skip).refreshLevel,undefined,skip);
});

test('the bonus XP flash only yields an interim reading with a clear price and full roster',()=>{
  function flash(skip){
    const im=frame(['cwBook','cwPhase','cwDeploy','cwStoreClosedZh',
      skip==='level'?'cwLevel8En':'cwLevel9En',...(skip==='quote'?[]:['cwXpPaleEn'])]);
    for(const [y,start,n] of [[183,343,4],[300,278,6]])for(let k=0;k<n;k++){
      const x=Math.round(start+64.6*k);
      for(let i=-15;i<=15;i++)for(let j=-15;j<=15;j++){
        const empty=y===300 && (k===0 || skip==='unit' && k===1);
        im.data.set(empty?[41,32,95]:i<0?[90,60,30]:[235,202,170],4*((y+j)*880+x+i));
      }
    }
    for(let y=389;y<402;y++)for(let x=111;x<163;x++){
      if(skip==='side' && x<124)continue;
      const mark=skip!=='mark' && x>=133 && x<=140 && y>=391 && y<400;
      im.data.set(mark?[75,123,248]:[221,246,255],4*(y*880+x));
    }
    return inspectBattleFrame(im);
  }
  const seen=flash();
  assert.equal(seen.level,undefined);
  assert.deepEqual(seen.xpProgress,{readOnly:true,capacity:9,cost:4,interim:true});
  for(const skip of ['quote','level','unit','mark','side']){
    const missing=flash(skip);
    assert.equal(missing.level,undefined,skip);
    assert.equal(missing.xpProgress,undefined,skip);
  }
});

test('lookalike level digits need a score margin and cannot contradict a counted roster',()=>{
  const make=label=>frame(['battle','bench','phase','cwStoreClosedEn','cwExperienceEn',label,'cwXpDarkEn']);
  for(const n of [3,4,5,6,7,8,9])assert.equal(inspectBattleFrame(make('cwLevel'+n+'En')).level.capacity,n);
  const im=make('cwLevel3En'),other=make('cwLevel8PaleEn');
  for(let i=0;i<im.data.length;i++)im.data[i]=(im.data[i]+other.data[i])/2;
  assert.equal(inspectBattleFrame(im).level,undefined);
  const wrong=make('cwLevel3En');
  for(const [y,start,n] of [[183,343,4],[300,278,6]]){
    for(let k=0;k<n;k++){
      const x=Math.round(start+64.6*k);
      for(let i=-15;i<=15;i++)for(let j=-15;j<=15;j++){
        const rgb=k===0 && y===300?[41,32,95]:i<0?[90,60,30]:[235,202,170];
        wrong.data.set(rgb,4*((y+j)*880+x+i));
      }
    }
  }
  assert.equal(inspectBattleFrame(wrong).slots.deployed,9);
  assert.equal(inspectBattleFrame(wrong).level,undefined);
});

test('similar-colour swaps require distinct drawings and two reciprocal landings',()=>{
  const move={source:1,row:'front',slot:1};
  const slots=(a,b)=>{
    const {width,data}=frame([]);
    for(const [x,y,draw] of [[201,415,a],[343,184,b]]) {
      for(let i=-24;i<=24;i++)for(let j=-24;j<=24;j++) {
        const value=draw(i,j);
        data.set([value,value,value],4*((y+j)*width+x+i));
      }
    }
    return readCurrencySlots({data,scale:1,stride:width*4,top:0,left:0},false);
  };
  const a=i=>i<0?90:150,b=(i,j)=>j<0?90:150,tinted=i=>a(i)+29;
  const from=slots(a,b);
  assert.equal(checkCurrencySwap(from,slots(a,b),move),'unchanged');
  assert.equal(checkCurrencySwap(from,slots(b,a),move),'swapped');
  for(const other of [slots(a,a),slots(b,b),slots(b,tinted)])
    assert.equal(checkCurrencySwap(from,other,move),'review');
  assert.equal(checkCurrencySwap(slots(a,tinted),slots(tinted,a),move),'review');
});

test('swap evidence needs both distinct portraits moving, not simply two occupied tiles',()=>{
  const slots=(bench,field,open=false)=>{
    const {width,data}=frame([]);
    for(const [x,y,colour] of [[201,415,bench],[343,184,field]]) {
      for(let i=-21;i<=21;i++)for(let j=-21;j<=21;j++) {
        const pixels=i<0?colour:colour.map(c=>Math.min(255,c+95));
        data.set(pixels,4*((y+j)*width+x+i));
      }
    }
    return readCurrencySlots({data,scale:1,stride:width*4,top:0,left:0},open);
  };
  const red=[154,48,35],blue=[34,62,159],gold=[150,151,35],move={source:1,row:'front',slot:1};
  const before=slots(red,blue);
  assert.equal(checkCurrencySwap(before,slots(blue,red),move),'swapped');
  assert.equal(checkCurrencySwap(before,slots(red,blue),move),'unchanged');
  assert.equal(checkCurrencySwap(before,slots(gold,red),move),'review');
  assert.equal(checkCurrencySwap(before,slots(blue,blue),move),'review');
  assert.equal(checkCurrencySwap(before,structuredClone(before),move),'review');
  assert.equal(sameBenchPortrait(slots(red,blue,true),before,1),true);
  assert.equal(sameBenchPortrait(slots(blue,red,true),before,1),false);
});

test('slot evidence separates the two store layouts, counts bench objects and abstains on obscured tiles', () => {
  const {data,width}=frame([],{pad:40});
  const view={data,scale:1,stride:width*4,top:0,left:40};
  const tile=(x,y,color)=>{
    for(let j=y-15;j<=y+15;j++)for(let i=x-15;i<=x+15;i++){
      data.set(color ?? (i%4<2?[110,90,60]:[220,192,162]),(width*j+40+i)*4);
    }
  };
  assert.equal(readCurrencySlots(view),undefined);
  assert.equal(readCurrencySlots({...view,scale:.6},false),undefined);
  assert.equal(readCurrencySlots(view,false).deployed,null);
  for(const [y,start,n,pitch] of [[183,343,4,64.6],[300,278,6,64.6],[416,201,9,57.2]]) {
    for(let j=0;j<n;j++)tile(Math.round(start+j*pitch),y,y===416?[29,29,38]:[41,32,95]);
  }
  tile(343,183); tile(601,300); tile(258,416);
  assert.deepEqual(readCurrencySlots(view,false),{front:'+...',back:'.....+',bench:'.+.......',
    deployed:2,benchUsed:1,readOnly:true});
  const moved=readCurrencySlots(view,true);
  assert.equal(moved.front,'????');
  assert.equal(moved.deployed,null);
  assert.equal(moved.benchUsed,1);
  tile(258,416,[0,0,0]);
  assert.equal(readCurrencySlots(view,false).benchUsed,null);
});

test('placement checks require a red marker, an empty square and a verified preparation layout', () => {
  const draw = (f,x,y,dy,hollow=true) => {
    const put = (xx,yy,r,g,b) => f.data.set([r,g,b,255], (yy*f.width+xx)*4);
    for (let i=-1; i<=1; i++) for (let j=-1; j<=1; j++) put(x+i,y+j,223,82,92);
    const radius = Math.abs(dy) < 6 ? 1 : 2;
    if (hollow) for (let i=-radius; i<=radius; i++) for (let j=-radius; j<=radius; j++) {
      if (Math.abs(i)===radius || Math.abs(j)===radius) put(x+i,y+dy+j,104,104,104);
    }
    return f;
  };
  const board = frame(['battle','bench'],{pad:32});
  draw(board,32+426,168,-6);
  draw(board,32+620,281,6);
  assert.deepEqual(inspectBattleFrame(board).placement, {readOnly:true,warnings:[
    {row:'front',slot:2,check:'back'}, {row:'back',slot:6,check:'front'}]});
  const store = frame(['battle','cwStoreTitleEn','cwStoreRefreshEn','cwStoreHideEn']);
  draw(store,377,210,-5);
  assert.deepEqual(inspectBattleFrame(store).placement?.warnings,[{row:'front',slot:1,check:'back'}]);
  assert.equal(inspectBattleFrame(draw(frame([]),426,168,-6)),null);
  for (const [x,y,dy,hollow] of [[426,168,-6,false],[426,162,6,true],[377,210,-4,true]]) {
    const page = inspectBattleFrame(draw(frame(['battle','bench']),x,y,dy,hollow));
    assert.equal(page.placement,undefined);
  }
});

test('an illuminated auto icon needs a second battle control', () => {
  for (const symbols of [['auto', 'pause'], ['autoLeft', 'speed']]) {
    assert.deepEqual(inspectBattleFrame(frame(symbols, { pad: 61 })), { kind: 'battle', autoBattle: true });
    assert.equal(inspectBattleFrame(frame(symbols, { gold: false })), null);
    assert.equal(inspectBattleFrame(frame(symbols, { brightness: 0.4 })), null);
  }
  assert.equal(inspectBattleFrame(frame(['auto'])), null);
  assert.equal(inspectBattleFrame(frame(['speed', 'pause'])), null);
});

test('ordinary and double-drop relic victories locate only Exit in the input viewport', () => {
  const labels = ['exit', 'repeat', 'changeLineup', 'relicSettings', 'conversion', 'completed'];
  for (const relicShift of [0, -18]) {
    const settings = { relicShift, pad: 61 };
    assert.deepEqual(inspectBattleFrame(frame(labels, settings)),
      { kind: 'battleResult', family: 'relic', victory: true, exit: [389, 447] });
    for (const missing of labels) {
      assert.equal(inspectBattleFrame(frame(labels.filter(name => name !== missing), settings)), null, missing);
    }
    assert.equal(inspectBattleFrame(frame(labels, { ...settings, brightness: 0.65 })), null);
  }
});

test('Currency Wars preparation and intermediate victory are read-only handoffs', () => {
  assert.deepEqual(inspectBattleFrame(frame(['battle', 'phase'])), { kind: 'preparation', family: 'currency' });
  assert.deepEqual(inspectBattleFrame(frame(['battle', 'bench'])), { kind: 'preparation', family: 'currency' });
  assert.equal(inspectBattleFrame(frame(['battle'])), null);
  assert.deepEqual(inspectBattleFrame(frame(['coins', 'completed', 'continueChallenge'])),
    { kind: 'battleResult', family: 'currency', victory: true });
  assert.equal(inspectBattleFrame(frame(['coins', 'completed'])), null);
  assert.equal(inspectBattleFrame(frame(['completed', 'continueChallenge'])), null);
});

test('cloud Currency Wars lower controls tolerate scaling but not a sliding result', () => {
  const options = { pad: 96, lowerShift: 2 };
  const labels = ['coins', 'completed', 'continueChallenge'];
  assert.equal(inspectBattleFrame(frame(['battle', 'bench'], options)).kind, 'preparation');
  assert.equal(inspectBattleFrame(frame(labels, options)).family, 'currency');
  assert.equal(inspectBattleFrame(frame(labels.slice(1), options)), null);
  assert.equal(inspectBattleFrame(frame(labels, { lowerShift: 5 })), null);
});

test('English offers require an unambiguous portrait and an independently matched price', () => {
  const codes = Object.entries(shopPortraits);
  assert.ok(codes.length > 50);
  for (const [name, hex] of codes) {
    const code = Buffer.from(hex,'hex');
    const [cost] = shopLabels[name];
    assert.equal(matchCurrencyPortrait(code, cost), name);
    assert.equal(matchCurrencyPortrait(code, cost % 5 + 1), undefined);
    assert.equal(matchCurrencyPortrait(code), undefined);
    assert.equal(matchCurrencyPortrait(code.subarray(1), cost), undefined);
    code[1] ^= 7;
    assert.equal(matchCurrencyPortrait(code, cost), name);
  }
  for (const value of [0,255]) for (let cost=1; cost<=5; cost++) {
    assert.equal(matchCurrencyPortrait(Buffer.alloc(16,value),cost),undefined);
  }
});

test('Trailblazer recognition excludes account names and verifies the price separately',()=>{
  assert.equal(shopLabels['开拓者'][1],null);
  const signature=Buffer.from('3efc5575ffa2ff7634a22ad537fc0f06','hex');
  assert.equal(matchCurrencyPortrait(signature,3),'开拓者');
  assert.equal(matchCurrencyPortrait(signature,2),undefined);
});

test('English open shop masks the usual phase label and never supplies unobserved offers', () => {
  const controls = ['battle', 'cwStoreTitleEn', 'cwStoreRefreshEn', 'cwStoreHideEn'];
  const view = inspectBattleFrame(frame(controls, { pad: 33 }));
  assert.equal(view.kind, 'preparation');
  assert.equal(view.shopOpen, true);
  assert.deepEqual(view.shop.unresolved, ['s1', 's2', 's3', 's4', 's5']);
  assert.equal(view.shop.complete, false);
  assert.equal(view.shop.coins, undefined);
  assert.equal(view.shop.freeRefresh, undefined);
  for (const remove of controls) {
    assert.equal(inspectBattleFrame(frame(controls.filter(k => k !== remove))), null);
  }
});

test('Chinese relic results confirm victory and reward type before exposing Exit', () => {
  const labels = ['exitZh', 'repeatZh', 'lineupZh', 'relicSettingsZh', 'conversionZh', 'victoryZh'];
  assert.deepEqual(inspectBattleFrame(frame(labels, { pad: 61 })),
    { kind: 'battleResult', family: 'relic', victory: true, exit: [389, 447] });
  for (const missing of labels) assert.equal(inspectBattleFrame(frame(labels.filter(n => n !== missing))), null, missing);
});

test('incomplete inputs, black frames and small crops have no evidence', () => {
  for (const image of [undefined, {}, { width: 880, height: 495, data: [] }, frame([]),
    { width: 300, height: 200, data: new Uint8Array(300 * 200 * 4) }]) {
    assert.equal(inspectBattleFrame(image), null);
  }
});

test('the Beast Garden overlay takes precedence over exposed preparation controls', () => {
  const im = frame(['battle', 'bench'], { pad: 60 });
  for (const x of [425, 528]) im.data.set([113, 210, 179, 255], (35 * im.width + 60 + x) * 4);
  assert.equal(inspectBattleFrame(im).kind, 'preparation');
  im.data.set([74, 129, 111, 255], (215 * im.width + 60 + 477) * 4);
  assert.deepEqual(inspectBattleFrame(im), { kind: 'choice', family: 'currency', choiceKind: 'chimera' });
});

test('boss preview needs both the red stripe and the dark enemy panel', () => {
  const im = frame([]);
  const put = (x, y, rgb) => im.data.set(rgb, (y * im.width + x) * 4);
  for (const [x, y] of [[410, 175], [410, 205], [410, 218], [70, 180], [95, 240]]) put(x, y, [144, 22, 41]);
  assert.equal(inspectBattleFrame(im), null);
  for (const [x, y] of [[410, 226], [700, 182], [680, 275], [620, 210]]) put(x, y, [24, 22, 32]);
  assert.deepEqual(inspectBattleFrame(im), { kind: 'bossPreview', family: 'currency' });
});

test('a plane badge needs the transition background and a dim neighboring plane', () => {
  const im = frame([]);
  const put = (x, y, rgb) => im.data.set(rgb, (y * im.width + x) * 4);
  for (const x of [200, 240, 414, 470, 645]) for (const y of [291, 407]) put(x, y, [42, 32, 76]);
  for (const [x, y] of [[414, 188], [440, 188], [470, 225]]) put(x, y, [240, 190, 71]);
  assert.equal(inspectBattleFrame(im), null);
  put(645, 225, [45, 31, 78]);
  assert.deepEqual(inspectBattleFrame(im), { kind: 'planeTransition', family: 'currency', plane: 2 });
});
