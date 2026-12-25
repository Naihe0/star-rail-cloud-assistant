import test from 'node:test';
import assert from 'node:assert/strict';
import { battleTemplates, shopLabels, shopPortraits } from './battle-templates.mjs';
import { inspectBattleFrame, matchCurrencyPortrait } from './battle-vision.mjs';
import { readCurrencySlots, checkCurrencySwap, sameBenchPortrait } from './currency-placement.mjs';
import { createCurrencyPreparation } from './currency-prep.mjs';

// Compose only the controls under test, leaving the rest of the viewport blank.
function frame(symbols, { pad = 0, gold = true, brightness = 1, lowerShift = 0, relicShift } = {}) {
  const width = 880 + 2 * pad;
  const height = 495;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const name of symbols) {
    const patch = battleTemplates[name];
    const relicTitle = name === 'completed' && relicShift !== undefined;
    let top = patch.y;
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

test('lit upgrades still require an independently verified price', () => {
  for (const [name,price,code] of [
    ['桂乃芬',1,'0f7e1e752769d75f875a09fe0fe69d03'],
    ['飞霄',3,'2e6424746f80e34b754e303553fd1b07'],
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
    stars===1?'cwUnitOneZh':'cwUnitTwoZh','cwRefund'+price+([2,5].includes(price)?'Zh':'En')];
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
