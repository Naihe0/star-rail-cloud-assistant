import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChildAdapter, currencyPreviewFlash, disconnectChild, hasExternalGuide, guideLinkZone, hasNetworkSpinner, isOpeningRolePage, isRolePortraitFlash, openNativeSession, readNativeFeatures, previewBoardDelay, previewTransition } from '../native/client.mjs';
import { createStageOperator, stageConflict } from '../native/stage.mjs';
import { justRevealedCurrencyBoard } from '../native/client.mjs';
import { createReviewVerifier, currencyBoardPreview, currencyRatingCapture, matchesDetails, matchesPreview, runReviewed } from '../native/review.mjs';
import { compressViewport, createTabObserver } from '../automation/tab-observer.mjs';
import { compactCurrencyDisplay, currencyDisplayJpeg, currencyDraftIssue, currencyReviewBrief, currencyReviewWaiter, startCurrencyReview } from '../native/review.mjs';
import { captureCurrencyEntry, combatReadWindow, currencyBlackoutDeadline, currencyStageBannerDeadline, currencyRatingDeadline, transitionReadDeadline, createCurrencyFrameTiming, createCurrencyProgress, extendCombatWatch,
  awaitingCurrencyEntry, awaitingCurrencyPayout, createPayoutWait, currencyRoleSeat, createNativePreparation, createShelfWait, reviewedBenchStars, resolveShopReceipt, clearSearchTray } from '../native/currency-prep.mjs';

test('an optional smaller review copy is limited to fully read ordinary Chinese boards',async()=>{
  const v={kind:'preparation',family:'currency',shopOpen:true,level:{readOnly:true,capacity:6},
    slots:{readOnly:true,front:'++++',back:'++....',bench:'.........',deployed:6},
    shop:{readOnly:true,language:'zh',complete:true,coins:17,unresolved:[],soldOut:['s1','s2','s4','s5'],
      offers:[{id:'s3',name:'火花',cost:1}]}};
  assert.equal(compactCurrencyDisplay(v),true);
  const closed={...v,shopOpen:false,shop:undefined,boardCoins:17,language:'zh',guideAvailable:true,
    rewards:{readOnly:true,clear:true,drops:[]}};
  assert.equal(compactCurrencyDisplay(closed),true);
  for(const patch of [{pendingChoice:true},{alternate:'protagonist'},{benchItems:[{}]},{quickEquip:true},
    {kind:'choice'},{redShelf:{}},{ui:{covered:true}},{slots:{...v.slots,bench:'?..+.....'}},{level:undefined}])
    for(const b of [v,closed])assert.ok(!compactCurrencyDisplay({...b,...patch}));
  for(const patch of [{complete:false},{unresolved:['s1']},{soldOut:['s1','s2','s4','s4']},
      {offers:[{...v.shop.offers[0],variablePrice:true}]},{coins:undefined},{language:'en'}])
    assert.ok(!compactCurrencyDisplay({...v,shop:{...v.shop,...patch}}));
  assert.ok(!compactCurrencyDisplay({...closed,rewards:{...closed.rewards,drops:[{}]}}));
  const raw=Buffer.from([1,2,3]);
  for(const opts of [{},{exception:true,summary:true}])assert.strictEqual(await currencyDisplayJpeg(raw,opts),raw);
});

test('only a locked board can extend a passive preview, never a choice or an unknown page',()=>{
  assert.equal(previewBoardDelay('board',2,581,212),0);
  assert.equal(previewBoardDelay('board',4,790,58),undefined);
  assert.equal(previewBoardDelay('locked-board',4,790,58),230);
  assert.equal(previewBoardDelay('locked-board',15,4780,95),285);
  assert.equal(previewBoardDelay('locked-board',16,4780,95),undefined);
  assert.equal(previewBoardDelay('locked-board',6,5000,50),undefined);
  assert.equal(previewBoardDelay('payout',17,6790,90),355);
  assert.equal(previewBoardDelay('payout',31,12000,90),undefined);
  assert.equal(previewBoardDelay('payout',32,10500,90),undefined);
  for(const cue of ['choice','network',undefined])
    assert.equal(previewBoardDelay(cue,1,200,80),undefined);
});
test('a payout can bridge a locked shop into a rank-up choice without waiting past the original release cap',()=>{
  const locked={kind:'preparation',family:'currency',guideAvailable:true};
  const visible={...locked,shopOpen:false,slots:{},level:{capacity:6}};
  for(const t of [100,5599,5600,10000,12099])
    assert.equal(awaitingCurrencyPayout(locked,5600,t),true);
  for(const t of [99,12100,Infinity])
    assert.equal(awaitingCurrencyPayout(locked,5600,t),false);
  for(const v of [visible,{...locked,kind:'choice',choiceKind:'hacker'},{...locked,alternate:'protagonist'},
    {...locked,pendingChoice:true},{...locked,quickEquip:true},{...locked,placement:{warnings:['role']}}]){
    for(const t of [3100,8000])assert.equal(awaitingCurrencyPayout(v,5600,t),false);
  }
  assert.equal(awaitingCurrencyPayout(locked,0,3000),false);
  assert.equal(awaitingCurrencyPayout({...locked,shopOpen:true},5600,8800),false);
});

test('positive bench stars are reported for occupied slots only and cannot supply sale quotes',()=>{
  const board={kind:'preparation',family:'currency',slots:{bench:'++.+.....',readOnly:true},
    benchUpgrades:{readOnly:true,bySlot:{1:1,2:2,3:3,4:3,10:2}}};
  assert.deepEqual(reviewedBenchStars(board),{2:2,4:3});
  for(const change of [{pendingChoice:true},{quickEquip:true},{benchUpgrades:{bySlot:{2:2}}},
    {slots:{bench:'+?.+.....',readOnly:true}},{slots:{bench:'.........',readOnly:true}}])
    assert.equal(reviewedBenchStars({...board,...change}),undefined);
});

test('a long battle can span multiple host calls with one operation and no interim capture',async()=>{
  let complete,starts=0;
  const running=new Promise(resolve=>{starts++;complete=resolve;});
  const job=currencyReviewWaiter(running,()=>({phase:'battle',elapsedMs:16000,ticket:'not-exported'}));
  for(let i=0;i<2;i++)assert.deepEqual(await job.wait(3),{pending:true,phase:'battle',elapsedMs:16000});
  await assert.rejects(job.wait(300000),/invalid-currency-wait/);
  const result={mode:'agent',reason:'choice'};
  complete(result);
  const ended=await job.wait();
  assert.deepEqual(ended,{pending:false,result});
  assert.strictEqual((await job.wait()).result,result);
  assert.equal(starts,1);
  assert.throws(()=>startCurrencyReview({flow:'travel'}),/expected-currency/);
  assert.throws(()=>startCurrencyReview({flow:'currency'},{onCurrencyProgress:true}),/invalid-currency/);
  assert.throws(()=>currencyReviewWaiter(()=>{}),/expected-currency/);
  const error=currencyReviewWaiter(Promise.reject(new Error('lost focus')));
  await assert.rejects(error.wait(),/lost focus/);
  await assert.rejects(error.wait(),/lost focus/);
});

test('a compact handoff keeps the uncertainty of pending charges without dumping images or native data',()=>{
  const reply={pending:false,result:{mode:'agent',reason:'partial-xp',handoff:{kind:'review'},
    stats:{confirmed:2,spent:8,xp:2,waiting:{secret:1}},actions:Array.from({length:3},()=>({kind:'xp'})),
    report:{settled:2,unconfirmed:1,unsent:3,targetLevel:7},inputTrace:{inputs:['secret']},
    view:{secret:true},nextReview:{preview:'secret',reviewId:'secret'}}};
  const brief=currencyReviewBrief(reply);
  assert.deepEqual(brief.preparation,{attempted:3,confirmed:2,spent:8,xp:2,attempts:[{kind:'xp',count:3}]});
  assert.deepEqual(brief.report,reply.result.report);
  assert.equal(brief.handoff,'review');
  assert.equal(brief.hasBoard,true);
  assert.ok(!JSON.stringify(brief).includes('secret'));
  brief.report.unconfirmed=0;
  assert.equal(reply.result.report.unconfirmed,1);
  assert.deepEqual(currencyReviewBrief({...reply,pending:true}),{pending:true});
  assert.throws(()=>currencyReviewBrief({pending:false}),/expected-currency/);
  for(const mode of ['stop','user'])
    assert.equal(currencyReviewBrief({pending:false,result:{...reply.result,mode}}).hasBoard,undefined);
});

test('a short handoff separates earlier purchases from battle buttons, receipts and new rewards',()=>{
  const result={mode:'agent',reason:'plan-turn',handoff:{kind:'decision'},next:'review',
    actions:[{action:'currency.continueNode'}],receipts:[{source:'battleResult',outcome:'incomplete'}],
    stats:{settings:{status:'confirmed',view:{auto:'on',speed:'on'},actions:['speed']},
      outcome:{kind:'currencyNotice',phase:'incomplete',waitMs:52772}},
    preparation:{actions:[{kind:'buy',name:'真珠',id:'s2'},{kind:'battle'}],
      stats:{confirmed:1,spent:1,bonusCopy:{source:3,to:5}}},
    gather:{actions:[{kind:'drop'},{kind:'drop'},{kind:'show'}],stats:{confirmed:3,collected:2}}};
  const b=currencyReviewBrief({pending:false,result});
  assert.equal(b.preparation.attempted,2);
  assert.equal(b.preparation.attempts[0].name,'真珠');
  assert.equal(b.preparation.confirmed,1);
  assert.deepEqual(b.preparation.bonusCopy,{source:3,to:5});
  assert.deepEqual(b.settlementAttempts,['currency.continueNode']);
  assert.equal(b.receipts[0].outcome,'incomplete');
  assert.equal(b.outcome.waitMs,52772);
  assert.deepEqual(b.settings.actions,['speed']);
  assert.equal(b.gather.attempts[0].count,2);
  assert.equal(b.gather.confirmed,3);
  assert.equal(b.handoff,'decision');
});

test('the brief reveal window covers an automatic shop, never a pending choice or a stable shelf',()=>{
  const v={kind:'preparation',family:'currency',shopOpen:false,language:'zh',guideAvailable:true,
    slots:{readOnly:true},level:{readOnly:true},rewards:{readOnly:true,drops:[]}};
  assert.equal(justRevealedCurrencyBoard(v),true);
  assert.equal(justRevealedCurrencyBoard({...v,rewards:{readOnly:true,drops:[{}]}}),true);
  for(const patch of [{shopOpen:true},{alternate:'protagonist'},{quickEquip:true},{pendingChoice:true},
    {language:'en'},{placement:{warnings:['role']}},{slots:undefined},{kind:'choice'},{guideAvailable:false}])
    assert.equal(justRevealedCurrencyBoard({...v,...patch}),false);
  assert.equal(previewBoardDelay('revealing',2,453,155),90);
  assert.equal(previewBoardDelay('revealing',5,1190,255),0);
  assert.equal(previewBoardDelay('revealing',3,1200,10),undefined);
  assert.equal(previewBoardDelay('revealing',8,1100,10),undefined);
  assert.equal(previewBoardDelay('opening-shop',5,1202,180),0);
  assert.equal(previewBoardDelay('opening-shop',6,1480,105),65);
  assert.equal(previewBoardDelay('opening-shop',12,1800,10),undefined);
  assert.equal(previewBoardDelay('opening-shop',6,2300,10),undefined);
});

test('a cyan protagonist flash on a deployed seat postpones only the obscured preview',()=>{
  const v={kind:'preparation',family:'currency',shopOpen:false,language:'zh',guideAvailable:true,
    slots:{readOnly:true,front:'+...',back:'.....+'},level:{readOnly:true},
    rewards:{readOnly:true,clear:true,drops:[]}};
  for(const [x,y,expected] of [[496,267,true],[884,441,true],[593,267,false],[399,441,false]]){
    const data=new Uint8Array(1280*720*4),image={data,width:1280,height:720};
    for(let j=-32;j<=32;j++)for(let i=-32;i<=32;i++)
      data.set([136,220,244],4*((y+j)*1280+x+i));
    assert.equal(isRolePortraitFlash(v,image),false);
    for(let j=-4;j<=4;j++)for(let i=-4;i<=4;i++)
      data.set([21,77,151],4*((y+j)*1280+x+i));
    assert.equal(isRolePortraitFlash(v,image),expected);
    for(const patch of [{shopOpen:true},{pendingChoice:true},{alternate:'protagonist'},
      {quickEquip:true},{rewards:{...v.rewards,drops:[{}]}},{slots:{...v.slots,front:'....',back:'......'}}])
      assert.equal(isRolePortraitFlash({...v,...patch},image),false);
  }
});
function arrivalFrame() {
  const image={width:1280,height:720,data:new Uint8Array(1280*720*4)};
  for(let y=586;y<640;y++)for(let x=418;x<=478;x++)
    image.data.set(y<608?[243,249,255]:[133,116,247],(1280*y+x)*4);
  return image;
}
const arrivingShop={kind:'preparation',family:'currency',shopOpen:true,shop:{language:'zh'},
  slots:{readOnly:true,bench:'+++......'}};
test('a supply star and one shop portal delay only a matching passive preview',()=>{
  const image={width:1280,height:720,data:new Uint8Array(1280*720*4)};
  const paint=(x,y,w,h,c)=>{
    for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++)image.data.set(c,4*(j*1280+i));
  };
  const v={...arrivingShop,language:'zh',guideAvailable:true,shopOpen:false,shop:undefined,
    rewards:{readOnly:true,clear:true,drops:[]}};
  const cyan=[62,178,241];
  paint(619,305,42,44,cyan);
  assert.ok(!currencyPreviewFlash(v,image));
  for(const x of [548,690])paint(x,316,8,20,cyan);
  for(const y of [240,375])paint(628,y,8,20,cyan);
  assert.ok(currencyPreviewFlash(v,image));
  assert.ok(!currencyPreviewFlash({...v,pendingChoice:true},image));
  const shop={language:'zh',readOnly:true,unresolved:['s1'],offers:[{},{},{},{}],soldOut:[]};
  const s={...arrivingShop,shop,level:{readOnly:true,capacity:5}};
  paint(267,74,25,110,[214,60,253]);
  assert.ok(!currencyPreviewFlash(s,image));
  paint(270,125,109,12,[243,240,245]);
  assert.ok(currencyPreviewFlash(s,image));
  assert.ok(!currencyPreviewFlash({...s,shop:{...shop,unresolved:['s2']}},image));
  assert.ok(!currencyPreviewFlash({...s,shop:{...shop,unresolved:[]}},image));
  assert.ok(!currencyPreviewFlash({...s,redShelf:{cards:[{}]}},image));
});
test('a white purchase flare needs a violet base on the same occupied reserve',()=>{
  const image=arrivalFrame(),v=arrivingShop;
  assert.equal(currencyPreviewFlash(v,image),true);
  for(const change of [{shopOpen:false},{slots:{...v.slots,bench:'++.++....'}},{shop:{language:'en'}}])
    assert.ok(!currencyPreviewFlash({...v,...change},image));
  image.data.fill(0,608*1280*4);
  assert.ok(!currencyPreviewFlash(v,image));
  const purple=arrivalFrame();
  purple.data.fill(0,0,608*1280*4);
  assert.ok(!currencyPreviewFlash(v,purple));
});
test('a fading supply banner delays only a full-width passive preparation preview',()=>{
  const image={width:1280,height:720,data:new Uint8Array(1280*720*4)};
  const v={kind:'preparation',family:'currency',shopOpen:false,language:'zh',guideAvailable:true,
    slots:{readOnly:true},level:{readOnly:true},rewards:{readOnly:true,drops:[]}};
  for(const x of [576,632,696]){
    assert.ok(!currencyPreviewFlash(v,image));
    for(let u=x;u<x+18;u++)for(let y=326;y<350;y++)
      image.data.set([48,109,179,255],4*(y*1280+u));
  }
  assert.equal(currencyPreviewFlash(v,image),true);
  for(const patch of [{shopOpen:true},{alternate:'protagonist'},{quickEquip:true},{pendingChoice:true},
    {language:'en'},{placement:{warnings:['role']}},{slots:undefined},{kind:'choice'},{guideAvailable:false}])
    assert.ok(!currencyPreviewFlash({...v,...patch},image));
  assert.ok(!currencyPreviewFlash(v,{...image,width:1120}));
});

test('reveal reads can settle an empty moving shelf or a shrinking banner, never skip a real offer',()=>{
  const board={kind:'preparation',family:'currency',shopOpen:true,slots:{readOnly:true},level:{readOnly:true},
    shop:{readOnly:true,language:'zh',coins:3,refreshCost:2,unresolved:['s2','s3','s4','s5'],soldOut:['s1'],offers:[]}};
  assert.ok(currencyPreviewFlash(board));
  assert.ok(currencyPreviewFlash({...board,shop:{...board.shop,soldOut:[],unresolved:['s1',...board.shop.unresolved]}}));
  for(const patch of [{pendingChoice:true},{quickEquip:true},{slots:{}},{redShelf:{cards:[{name:'red'}]}},
    {shop:{...board.shop,offers:[{id:'s1'}]}},{shop:{...board.shop,soldOut:[]}},
    {shop:{...board.shop,unresolved:['s3','s4','s5'],soldOut:['s1','s2']}}])
    assert.ok(!currencyPreviewFlash({...board,...patch}));
  const p={width:1280,height:720,data:new Uint8Array(1280*720*4)};
  const v={...board,shopOpen:false,shop:undefined,language:'zh',guideAvailable:true,
    rewards:{readOnly:true,drops:[{tone:'blue'}]}};
  for(let y=315;y<355;y++)for(let x=612;x<668;x++)p.data.set([80,171,206,255],4*(y*1280+x));
  assert.ok(!currencyPreviewFlash(v,p));
  for(let y=355;y<365;y++)for(let x=620;x<660;x++)p.data.set([80,171,206,255],4*(y*1280+x));
  assert.ok(currencyPreviewFlash(v,p));
  assert.ok(currencyPreviewFlash({...v,alternate:'protagonist'},p));
  assert.ok(!currencyPreviewFlash({...v,alternate:'protagonist',pendingChoice:true},p));
  for(const patch of [{alternate:'shop'},{quickEquip:true},{rewards:{readOnly:true,drops:[]}},
      {pendingChoice:true},{language:'en'}])assert.ok(!currencyPreviewFlash({...v,...patch},p));
});

test('a closed board still dropping rewards can obscure one square, never conceal a choice',()=>{
  const slots={front:'++?.',back:'.+....',bench:'+........',readOnly:true,deployed:null};
  const v={kind:'preparation',family:'currency',shopOpen:false,language:'zh',slots,
    level:{readOnly:true},rewards:{readOnly:true,drops:[{tone:'blue'}]}};
  assert.equal(currencyPreviewFlash(v),true);
  for(const patch of [{shopOpen:true},{alternate:'protagonist'},{quickEquip:true},{pendingChoice:true},
    {placement:{warnings:['role']}},{rewards:{readOnly:true,drops:[]}},{language:'en'},
    {slots:{...slots,front:'++..'}},{slots:{...slots,back:'.+..?.'}},{slots:{...slots,bench:'?........'}}])
    assert.ok(!currencyPreviewFlash({...v,...patch}));
});

test('an empty passive preview with a footer can settle briefly without hiding lit content',()=>{
  const data=new Uint8Array(1280*720*4),image={width:1280,height:720,data};
  for(let p=3;p<data.length;p+=4)data[p]=255;
  data[4*(1280*702+33)]=193;
  assert.equal(previewTransition(image),'board');
  data[4*(1280*470+440)]=9;
  assert.equal(previewTransition(image),undefined);
});

test('a pure blackout after a verified battle click can extend passive reads once',()=>{
  const data=new Uint8Array(1280*720*4), image={width:1280,height:720,data};
  assert.equal(currencyBlackoutDeadline(image,200,400),0);
  for(let p=3;p<data.length;p+=4)data[p]=255;
  for(const at of [1400,17780,42199])assert.equal(currencyBlackoutDeadline(image,200,at),42200);
  for(const at of [199,42200])assert.equal(currencyBlackoutDeadline(image,200,at),0);
  assert.equal(currencyBlackoutDeadline(image,undefined,1000),0);
  data[196]=172;
  assert.equal(currencyBlackoutDeadline(image,200,400),0);
});

test('the node map can prolong an entry read only up to a fixed deadline after launch',()=>{
  const make=skip=>{
    const data=new Uint8Array(1280*720*4);
    for(let i=3;i<data.length;i+=4)data[i]=255;
    for(let y=224;y<257;y++)for(let x=467;x<=810;x++){
      if((skip==='left' && x<=554) || (skip==='right' && x>=726))continue;
      const glyph=x>=566 && x<662 && (x-566)%24<6 && y>=232 && y<=249;
      if(glyph && !(skip==='mark' && x>=638))continue;
      data.set([91,101,248],4*(1280*y+x));
    }
    if(skip!=='rail')for(let x=0;x<1280;x++)data.set([84,87,198],4*(1280*273+x));
    return {data,width:1280,height:720};
  };
  const image=make();
  assert.equal(previewTransition(image),'board');
  assert.equal(previewBoardDelay('battle-entry',1,700,125),175);
  assert.equal(previewBoardDelay('battle-entry',19,5999,300),0);
  assert.equal(previewBoardDelay('battle-entry',20,5450,320),undefined);
  assert.equal(previewBoardDelay('battle-entry',4,6000,25),undefined);
  for(const at of [1100,15100,24099])assert.equal(currencyStageBannerDeadline(image,100,at),24100);
  for(const at of [99,24100])assert.equal(currencyStageBannerDeadline(image,100,at),0);
  assert.equal(currencyStageBannerDeadline(image,undefined,1000),0);
  for(const skip of ['left','right','mark','rail'])
    assert.equal(currencyStageBannerDeadline(make(skip),100,14100),0,skip);
});

test('a final settlement can wait for a dark transition with only the footer, bounded from the acknowledged click',()=>{
  const data=new Uint8Array(1280*720*4),image={width:1280,height:720,data};
  for(let i=3;i<data.length;i+=4)data[i]=255;
  const set=(x,y,n)=>data[4*(1280*y+x)]=n;
  set(25,696,181);
  set(102,711,200);
  assert.equal(currencyBlackoutDeadline(image,100,19800),0);
  for(const t of [100,20300,32099])assert.equal(currencyRatingDeadline(image,100,t),32100);
  for(const t of [99,32100,Infinity])assert.equal(currencyRatingDeadline(image,100,t),0);
  assert.equal(currencyRatingDeadline(image,undefined,19000),0);
  assert.equal(currencyRatingDeadline({...image,width:1120},100,19000),0);
  for(const [x,y] of [[640,358],[640,598],[23,703],[104,702],[39,695],[52,712]]){
    set(x,y,9);
    assert.equal(currencyRatingDeadline(image,100,19000),0);
    set(x,y,0);
  }
  data[4*(1280*699+34)+3]=0;
  assert.equal(currencyRatingDeadline(image,100,19000),0);
});

test('only a rank finale rating uses the original native capture for both reads',()=>{
  const currency={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',finalNode:true,
    goal:{kind:'rank',runMode:'standard'},pendingChoice:false};
  const request={flow:'currency',currency};
  for(const preferredWidth of [1120,1200,1280]){
    const options=Object.freeze({preferredWidth,emit:false});
    assert.deepEqual(currencyRatingCapture(request,'rating',options),{preferredWidth:1280,emit:false});
    for(const phase of [undefined,'team','damage','victory','loss-rating'])
      assert.equal(currencyRatingCapture(request,phase,options),options);
    for(const patch of [{finalNode:false},{goal:{kind:'weekly'}},{pendingChoice:true},{version:'4.7'}])
      assert.equal(currencyRatingCapture({...request,currency:{...currency,...patch}},'rating',options),options);
    assert.equal(currencyRatingCapture({...request,flow:'resume'},'rating',options),options);
  }
});

test('the verified full lineup and partial formation fade can extend read-only entry polling',()=>{
  const fade={kind:'preparation',family:'currency'};
  const shop={...fade,shopOpen:true,level:{capacity:6},slots:{deployed:6}};
  assert.equal(awaitingCurrencyEntry(shop,100,1899),true);
  assert.equal(awaitingCurrencyEntry(shop,100,1900),false);
  const locked={...shop,shopOpen:false,language:'zh',guideAvailable:true,rewards:{clear:true,drops:[]}};
  assert.equal(awaitingCurrencyEntry(locked,100,2400),true);
  assert.equal(awaitingCurrencyEntry(locked,100,3700),false);
  for(const change of [{slots:{deployed:5}},{guideAvailable:false},{pendingChoice:true},
      {rewards:{clear:false}},{rewards:{clear:true,drops:[{}]}},{language:'en'}])
    assert.equal(awaitingCurrencyEntry({...locked,...change},100,2400),false);
  for(const ms of [1913,2110,5499])assert.equal(awaitingCurrencyEntry(fade,100,100+ms),true);
  assert.equal(awaitingCurrencyEntry(fade,100,5600),false);
  assert.equal(awaitingCurrencyEntry({...fade,guideAvailable:true},100,7300),true);
  assert.equal(awaitingCurrencyEntry({...fade,guideAvailable:true},100,12100),false);
  assert.equal(awaitingCurrencyEntry(fade,undefined,2110),false);
  assert.equal(awaitingCurrencyEntry(fade,2110,2000),false);
  for(const change of [{kind:'battle'},{family:'daily'},{pendingChoice:true},{shopOpen:false},
    {alternate:'protagonist'},{level:{}},{quickEquip:true},{slots:{}},{placement:{warnings:['bench']}}])
    assert.equal(awaitingCurrencyEntry({...fade,...change},100,2300),false);
});

test('frame accounting isolates capture, transport, decode and validation per stage without retaining tickets',()=>{
  const t=createCurrencyFrameTiming();
  t.add('preparation',{captureMs:120,requestMs:143.125,ticket:'do not retain'},17,3,2.5);
  t.add('preparation',{captureMs:102,requestMs:101.9},25,2);
  t.add('battle',{captureMs:52,requestMs:55},11,1);
  for(const [info,decode] of [[{},2],[{captureMs:4,requestMs:5},NaN],[{captureMs:-3,requestMs:9},2]])
    t.add('other',info,decode,1);
  const stats=t.report();
  assert.deepEqual(Object.keys(stats),['preparation','battle']);
  assert.deepEqual(stats.preparation,{
    frames:2,capture:{ms:222,p50:120,p90:120},transport:{ms:23.13,p50:23.13,p90:23.13},
    decode:{ms:42,p50:25,p90:25},vision:{ms:5,p50:3,p90:3},comparison:{ms:2.5,p50:2.5,p90:2.5}
  });
  assert.equal(stats.battle.frames,1);
  assert.equal(stats.battle.capture.ms,52);
  assert.equal(JSON.stringify(stats).includes('ticket'),false);
  stats.battle.frames=0;
  assert.equal(t.report().battle.frames,1);
});

test('a local combat watch extends only on recent battle HUD evidence before expiry',()=>{
  const hud={kind:'currencyBattle'},info={capturedAt:170000};
  const step=(view=hud,time=170500,frame=info)=>extendCombatWatch(180000,view,frame,time,615000);
  assert.equal(step(),260000);
  assert.equal(step({kind:'battle',autoBattle:true}),260000);
  for(const kind of ['preparation','battle','unknown','currencyResult','currencyNotice'])
    assert.equal(step({kind}),180000);
  assert.equal(step(hud,175000),180000);
  assert.equal(step(hud,169500),180000);
  assert.equal(step(hud,180001,{capturedAt:180001}),180000);
  assert.equal(extendCombatWatch(580000,hud,{capturedAt:570000},570500,615000),615000);
});
import { battleTemplates } from '../automation/battle-templates.mjs';

test('currency progress sends ordered acknowledgements without blocking play or spamming battle frames',async()=>{
  let t=100,unlock;
  const rows=[],ready=new Promise(resolve=>{unlock=resolve;});
  const tracker=createCurrencyProgress(async e=>{
    await ready;
    assert.ok(Object.isFrozen(e));
    rows.push(e);
    if(e.sequence===2)throw Error('test: recorder unavailable');
  },()=>t);
  tracker.mark('begin');
  t+=70;tracker.mark('preparation','xp');
  t+=310;tracker.mark('preparation','xp');
  t+=410;tracker.mark('battle','battle');
  t+=14999;tracker.mark('battle');
  assert.deepEqual(rows,[]);
  t++;tracker.mark('battle');
  unlock();
  assert.deepEqual(await tracker.close(),{events:6,failures:1});
  tracker.mark('begin');
  assert.deepEqual(rows.map(r=>r.phase),['begin','preparation','preparation','battle','battle','end']);
  assert.deepEqual(rows[1],{sequence:2,at:170,elapsedMs:70,phase:'preparation',action:'xp'});
  assert.equal(createCurrencyProgress(),undefined);
  assert.throws(()=>createCurrencyProgress(5),/invalid-currency-progress/);
});

test('a new battle cut-in may renew a fresh read after the last incident, never an action',async()=>{
  async function run(watch,len,age=39000) {
    let at=age,reads=0;
    const expired=Array.from({length:len},(_,i)=>({at:i,elapsedMs:2500}));
    const once=await captureCurrencyEntry({
      capture:async()=>{if(reads++)return 'fresh';at+=2700;throw Error('frame-changed');},
      tab:{getAXState:()=>({status:'active'})},entry:()=>true,
      now:()=>at,until:at+10000,expired,watch,
    }).catch(e=>e.message);
    return [once,expired.length];
  }
  assert.deepEqual(await run(true,2),['fresh',3]);
  assert.deepEqual(await run(false,2),['frame-changed',2]);
  assert.deepEqual(await run(true,2,20000),['frame-changed',2]);
  assert.deepEqual(await run(true,12),['frame-changed',12]);
});

test('a recent battle HUD tolerates one expired frame then a queued read only while still active',async()=>{
  for(const [t,limit] of [[undefined,14000],[8001,14000],[7999,30000],[20000,14000]])
    assert.equal(combatReadWindow(t,8000),limit);
  assert.equal(combatReadWindow(1000,13001),14000);
  const run=async({watch=true,inCombat=true,active=true,until=30000,first='frame-changed'}={})=>{
    let at=0,reads=0,checks=0;
    const result=await captureCurrencyEntry({
      now:()=>at,until,entry:()=>true,watch,inCombat,expired:[],
      tab:{getAXState(){checks++;return {status:active || checks===1?'active':'unfocused'};}},
      capture:async()=>{
        if(++reads===1){at+=first==='frame-changed'?3508:8001;throw Error(first);}
        if(reads===2){at+=8010;throw Error('native-request-timeout');}
        return 'fresh';
      },
    }).catch(e=>e.message);
    return [reads,checks,result];
  };
  assert.deepEqual(await run(),[3,2,'fresh']);
  for(const config of [{watch:false},{inCombat:false},{until:10000},{first:'native-request-timeout'}])
    assert.deepEqual(await run(config),[2,1,'native-request-timeout']);
  assert.deepEqual(await run({active:false}),[2,2,'native-request-timeout']);
});

test('only time lost on new post-click transition reads is recovered, once and within the cap',()=>{
  const at=10000,late=[{at:11030,elapsedMs:2544}];
  assert.equal(transitionReadDeadline(at,14000,9999,late),26544);
  assert.equal(transitionReadDeadline(at,14000,9999,[...late,{at:18000,elapsedMs:8000}]),34544);
  assert.equal(transitionReadDeadline(at,14000,9999,[{at:11200,elapsedMs:18000}]),36000);
  for(const ack of [undefined,0,3999,10001])assert.equal(transitionReadDeadline(at,14000,ack,late),24000);
  assert.equal(transitionReadDeadline(at,30000,9999,late),40000);
  for(const when of [9999,24000,34000])assert.equal(transitionReadDeadline(at,14000,9999,[{at:when,elapsedMs:8010}]),24000);
});

test('currency load only renews expired capture requests on the active verified client',async()=>{
  const run=async({age=2550,entry=true,status='active',error='frame-changed',until=14000,failures=1}={})=>{
    let at=0,reads=0,checks=0;
    const expired=[];
    const request=captureCurrencyEntry({
      capture:async options=>{
        assert.equal(options.preferredWidth,1280);
        if(++reads>failures)return {fresh:true};
        at+=age;
        throw Error(error);
      },entry:()=>entry,now:()=>at,until,expired,
      tab:{getAXState(){checks++;return {status};}}
    });
    const seen=await request.catch(e=>e.message);
    return [reads,checks,expired.length,seen];
  };
  assert.deepEqual(await run({failures:2}),[3,2,2,{fresh:true}]);
  assert.deepEqual(await run({failures:3}),[3,2,2,'frame-changed']);
  assert.deepEqual(await run({error:'native-request-timeout',age:8010}),[2,1,1,{fresh:true}]);
  assert.deepEqual(await run({error:'native-request-timeout',age:8010,failures:2,until:24000}),
    [2,1,1,'native-request-timeout']);
  assert.deepEqual(await run({error:'native-request-timeout',age:200}),[1,0,0,'native-request-timeout']);
  for(const args of [{age:20},{entry:false},{until:2000}])
    assert.deepEqual(await run(args),[1,0,0,'frame-changed']);
  assert.deepEqual(await run({status:'unfocused'}),[1,1,0,'frame-changed']);
  assert.deepEqual(await run({error:'wrong-native-window'}),[1,0,0,'wrong-native-window']);
});

const binding = { parent: 7, session: 9, pid: 42, epoch: '134123456789012345', replay: true };
const ready = { auth: 'ready', sessionId: 'test', cycleId: 'cycle', blocker: 'none', screenVerified: true };
const proof = 'a'.repeat(32);
const sample = (width, height) => compressViewport({ width, height, data: new Uint8Array(4 * width * height) });
const jpg = await sample(1280, 720);
const frame = { width: 1280, height: 720, jpegWidth: 1280, jpegHeight: 720, ticket: proof, jpeg: jpg.toString('base64') };

test('a queued combat load may use a passive status read but cannot keep the old ticket',async()=>{
  for(const [window,watch,inCombat,passive] of [[42000,true,false,true],[14000,true,false,false],
      [42000,false,false,false],[42000,true,true,false]]){
    let elapsed=0,recheck;
    const tab=createChildAdapter(binding,async (line,readOnly)=>{
      if(line==='status'){
        recheck=readOnly;
        return {...binding,status:'active'};
      }
      assert.equal(line,'frame 1280');
      return {...binding,...frame};
    },{verify:()=>ready,now:()=>0});
    await tab.getAXStateAndScreenshot({preferredWidth:1280});
    const out=await captureCurrencyEntry({tab,until:window,watch,inCombat,now:()=>elapsed,
      capture:async()=>{
        if(elapsed)return 'fresh capture';
        elapsed+=8030;
        throw Error('native-request-timeout');
      },expired:[],entry:()=>true});
    assert.equal(out,'fresh capture');
    assert.equal(recheck,passive);
    if(passive)await assert.rejects(tab.click([50,50]),/missing-or-expired/);
  }
});

test('a guide detail web link cannot consume a click in the child, including after the page settles',async()=>{
  const app={...binding,replay:false},commands=[];
  let scene;
  const tab=createChildAdapter(app,async line=>{
    if(line.startsWith('frame'))return {...app,...frame,width:1920,height:1080,jpeg:scene};
    commands.push(line);
    return {...app,ok:true};
  },{verify:()=>ready});
  const inspect=()=>tab.getAXStateAndScreenshot({preferredWidth:1280});
  const width=1280,height=720,data=new Uint8Array(4*width*height);
  const paint=(l,t,r,b,color)=>{
    for(let y=t;y<b;y++)for(let x=l;x<r;x++)data.set([...color,255],(width*y+x)*4);
  };
  const blue=[80,75,195],dark=[31,32,37];
  for(const y of [145,161]){
    paint(0,0,1280,720,blue);
    paint(25,72,1255,136,dark);
    paint(25,y,1255,685,dark);
    paint(1090,93,1239,115,[225,225,225]);
    assert.equal(hasExternalGuide({data,width,height}),true);
    scene=(await compressViewport({width,height,data})).toString('base64');
    const reviewed=await inspect();
    reviewed.screenshot.fill(0);
    await assert.rejects(tab.click([1755,153]),/external-guide-link-blocked/);
    await assert.rejects(tab.click([1755,153]),/missing-or-expired/);
    assert.deepEqual(commands,[]);
  }
  assert.equal(guideLinkZone([1755,153],1920,1080),true);
  assert.equal(guideLinkZone([1860,63],1920,1080),false);
  await inspect();
  await tab.click([1860,63]);
  paint(25,72,1255,136,blue);
  assert.equal(hasExternalGuide({data,width,height}),false);
  scene=(await compressViewport({width,height,data})).toString('base64');
  await inspect();
  await tab.click([1755,153]);
  assert.deepEqual(commands,['click '+proof+' 1860 63','click '+proof+' 1755 153']);
});

test('optional worker timings reconcile to the original frame without changing verification',async()=>{
  const t=createCurrencyFrameTiming();
  let parts;
  const tab=createChildAdapter(binding,async line=>{
    assert.equal(line,'frame 1280');
    return {...binding,...frame,elapsed:100,captureParts:parts};
  },{verify:info=>{t.add('preparation',info,5,2);return {screenVerified:false};}});
  const read=async value=>{
    parts=value;
    const {state}=await tab.getAXStateAndScreenshot({preferredWidth:1280});
    assert.equal(state.captureMs,100);
    assert.equal(state.evidence.screenVerified,false);
    return state.captureParts;
  };
  try{
    const input=[8,74,2,7,9];
    const kept=await read(input);
    assert.ok(Object.isFrozen(kept));
    input[1]=99;
    assert.deepEqual(kept,[8,74,2,7,9]);
    await read([9,68,0,13,10]);
    for(const data of [undefined,[3,97],[5,80,0,6,8],[9,-1,2,10,80],
      [9,70,0.5,0.5,20],['9',70,0,1,20],[9,70,0,1,20,0],{ticket:'ignored'}])
      assert.equal(await read(data),undefined);
    await assert.rejects(tab.click([10,10]),/missing-or-expired/);
    const {worker,capture,frames}=t.report().preparation;
    assert.equal(frames,10);
    assert.equal(capture.ms,1000);
    assert.equal(worker.frames,2);
    assert.equal(worker.print.ms,142);
    assert.equal(worker.resize.ms,2);
    assert.equal(['before','print','resize','encode','after'].reduce((n,k)=>n+worker[k].ms,0),200);
  }finally{tab.stop();}
});

test('a passive JPEG can reuse pixels once but cannot transfer edits or survive replacement',async()=>{
  const {decodePreviewJpeg,decodeTrainingJpeg}=await import('../automation/decode-jpeg.mjs');
  const bytes=Buffer.from(jpg);
  const first=await decodePreviewJpeg(bytes);
  const original=first.data[0];
  first.data[0]=123;
  const second=await decodeTrainingJpeg(bytes);
  assert.equal(second.data[0],original);
  second.data[0]=127;
  assert.equal((await decodeTrainingJpeg(bytes)).data[0],original);
  await decodePreviewJpeg(bytes);
  bytes.fill(0);
  await assert.rejects(decodeTrainingJpeg(bytes));
});

test('network wait is passive, bounded to a single client and stops on the first different image',async()=>{
  const data=new Uint8Array(4*1280*720);
  const image={width:1280,height:720,data};
  for(const [x,y] of [[686,374],[626,406],[594,346],[654,314]]){
    assert.equal(hasNetworkSpinner(image),false);
    for(let i=-7;i<=7;i++)for(let j=-7;j<=7;j++){
      if(Math.hypot(i,j)<5 || Math.hypot(i,j)>7.5)continue;
      data.set([160,200,240,255],4*((y+j)*1280+x+i));
    }
  }
  assert.equal(hasNetworkSpinner(image),true);
  const payout=createPayoutWait();
  assert.equal(payout.read(null,image,0,100),false);
  for(const at of [300,720])assert.equal(payout.read(null,image,5600,at),true);
  assert.equal(payout.until(),0);
  for(const at of [1100,15030,25300]){
    assert.equal(payout.read(null,image,5600,at),true);
    assert.equal(payout.until(),26100);
  }
  assert.equal(payout.read({kind:'choice'},image,5600,25400),false);
  assert.equal(payout.until(),0);
  assert.equal(payout.read(null,image,5600,28100),false);
  let time=101;
  const gate=createShelfWait(()=>time);
  for(const action of ['xp','battle','buy',undefined]) {
    gate.input(action);
    gate.blocked(image);
    assert.equal(gate.delayed(),false);
    assert.equal(gate.until(2221),2221);
  }
  gate.input('refresh');
  assert.equal(gate.delayed(),false);
  time=1800;
  gate.blocked(image);
  assert.equal(gate.delayed(),true);
  assert.equal(gate.until(2221),5601);
  time=4700;
  gate.blocked(image);
  assert.equal(gate.until(2221),5601);
  time=6602;
  assert.equal(gate.delayed(),false);
  gate.input('refresh');
  assert.equal(gate.delayed(),false);
  time+=5900;
  gate.blocked(image);
  assert.equal(gate.delayed(),false);
  gate.input('deploy');
  assert.equal(gate.delayedLanding(),false);
  time+=200;
  gate.blocked(image);
  assert.equal(gate.delayed(),false);
  assert.equal(gate.delayedLanding(),true);
  assert.equal(gate.until(time+2000),time+5300);
  const end=gate.until(time+2000);
  time+=7000;
  assert.equal(gate.until(time+2000),time+2000);
  assert.ok(end<time);
  assert.equal(gate.delayedLanding(),true);
  gate.input('swap');
  gate.blocked(image);
  assert.equal(gate.delayedLanding(),false);
  assert.equal(gate.delayed(),false);
  gate.input('sell');
  assert.equal(gate.until(time+2000),time+2000);
  gate.blocked(image);
  assert.equal(gate.until(time+2000),time+5500);
  assert.equal(gate.delayedLanding(),false);
  assert.equal(gate.delayed(),false);
  assert.equal(gate.delayedRefund(),false);
  gate.blocked(image);
  assert.equal(gate.delayedRefund(),false);
  gate.readable();
  gate.blocked(image);
  gate.blocked(image);
  assert.equal(gate.delayedRefund(),false);
  gate.blocked(image);
  assert.equal(gate.delayedRefund(),true);
  gate.readable();
  assert.equal(gate.until(time+2000),time+18000);
  time+=16000;
  assert.equal(gate.delayedRefund(),true);
  time+=4001;
  assert.equal(gate.delayedRefund(),false);
  gate.input('inspect-sale');
  assert.equal(gate.delayedRefund(),false);
  assert.equal(gate.until(time+2000),time+2000);
  const jpeg=(await compressViewport(image)).toString('base64');
  data.fill(190,0,1280*160);
  assert.equal(hasNetworkSpinner(image),false);
  async function run({waitForNetwork=true,captureOnly=true,verify,replay=false,wrong=false,expired=false}={}){
    const id={...binding,replay};
    let n=0,t=400;
    const tab=createChildAdapter(id,async cmd=>{
      assert.equal(cmd,'frame 1280');
      t+=expired?12010:471;
      return ++n===1?{...id,...frame,jpeg}:{...id,...frame,...(wrong?{pid:99}:{})};
    },{now:()=>t,verify});
    const v=await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly,waitForNetwork});
    await assert.rejects(tab.click([50,50]),/missing-or-expired/);
    return [n,v.state.settling?.spinner];
  }
  assert.deepEqual(await run(),[2,1]);
  await assert.rejects(run({wrong:true}),/wrong-native-window/);
  for(const p of [{waitForNetwork:false},{captureOnly:false},{verify:()=>ready},{replay:true},{expired:true}])
    assert.deepEqual(await run(p),[1,undefined]);
  // A visibly continuing reconnect can outlast the ordinary budget. Never
  // hide the first other screen or grant input during this passive wait.
  const id={...binding,replay:false};
  let reads=0,clock=100;
  const passive=createChildAdapter(id,async(cmd,passiveRead)=>{
    assert.equal(passiveRead,true);
    assert.equal(cmd,'frame 1280');
    clock+=4100;
    return {...id,...frame,...(++reads<4?{jpeg}:{})};
  },{now:()=>clock});
  try{
    const r=await passive.getAXStateAndScreenshot({preferredWidth:1280,captureOnly:true});
    assert.equal(reads,4);
    assert.deepEqual(r.state.settling,{spinner:3,boards:0,elapsedMs:16400});
    assert.ok(r.screenshot.equals(jpg));
    await assert.rejects(passive.click([40,20]),/missing-or-expired/);
  }finally{passive.stop();}
});

test('passive frame renewal validates the window and never arms a gesture',async()=>{
  const run=async({ms=2640,status='active',captureOnly=true,verify,wrong=false,always=false}={})=>{
    const calls=[];
    let tick=100,reads=0;
    const tab=createChildAdapter(binding,async (cmd,passive)=>{
      calls.push([cmd,passive]);
      if(cmd==='status')return {...binding,status,...(wrong?{pid:99}:{})};
      if(++reads===1 || always){tick+=ms;throw Error('frame-changed');}
      return {...binding,...frame};
    },{now:()=>tick,verify});
    let result;
    try{result=(await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly})).state.capturedAt;}
    catch(e){result=e.message;}
    if(typeof result==='number')await assert.rejects(tab.click([50,50]),/missing-or-expired/);
    return {calls,result};
  };
  const renewed=await run();
  assert.deepEqual(renewed,{calls:[['frame 1280',true],['status',true],['frame 1280',true]],result:2740});
  for(const opt of [{ms:44},{captureOnly:false},{verify:()=>ready}]){
    const r=await run(opt);
    assert.equal(r.result,'frame-changed');
    assert.equal(r.calls.length,1);
  }
  assert.equal((await run({wrong:true})).result,'wrong-native-window');
  assert.equal((await run({status:'unfocused'})).calls.length,2);
  assert.equal((await run({always:true})).calls.length,5);
});

function roleFrame({right=false,selected=true,covered=false,occupied=false,art=false,changed,condition=false}={}){
  const data=new Uint8Array(1280*720*4);
  function fill(x,y,w,h,c) {
    for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++) data.set([...c,255],4*(j*1280+i));
  }
  const white=[205,211,227],red=[214,44,56],blue=[139,155,233];
  fill(601,255,78,6,blue);
  fill(610,330,60,7,blue);
  fill(501,587,260,20,red);
  fill(179,178,199,110,red);
  fill(902,178,199,110,red);
  fill(188,selected&&!right?518:493,170,46,white);
  fill(911,selected&&right?518:493,170,46,white);
  if(!covered)fill(515,385,46,50,white);
  if(art){
    const c=right?1001:279,scale=selected?1.1:1;
    if(selected)fill(right?902:179,162,199,16,red);
    const mark=(x,y,w,h,name)=>fill(Math.round(c+x*scale),Math.round(320+(y-320)*scale),
      Math.round(w*scale),Math.round(h*scale),changed===name?[40,30,50]:white);
    mark(-27,193,55,50,'emblem');
    mark(-42,284,76,12,'title');
    if(condition)mark(-70,344,130,19,'condition');
    else for(let j=-2;j<=2;j++)mark(j*37-13,451,26,26,'list');
    fill(529,399,16,19,changed==='target'?white:[15,5,25]);
  }
  if(occupied)fill(610,270,61,50,white);
  return {data,width:1280,height:720};
}

test('only the opening role page with both buttons missing extends the passive preview',()=>{
  const notice={family:'currency',kind:'currencyNotice',phase:'plot-armor'};
  for(const selected of [true,false])for(const right of [true,false]){
    const page=roleFrame({art:true,selected,right});
    assert.equal(isOpeningRolePage(notice,page),false);
    for(const x of [185,905]){
      for(let j=490;j<568;j++)page.data.fill(0,4*(1280*j+x),4*(1280*j+x+190));
      assert.equal(isOpeningRolePage(notice,page),x===905);
    }
    assert.equal(isOpeningRolePage({...notice,phase:'promotion'},page),false);
    assert.equal(isOpeningRolePage(notice,{...page,width:1920}),false);
    page.data.fill(220,4*270*1280,4*320*1280);
    assert.equal(isOpeningRolePage(notice,page),false);
  }
});
test('role preview requires a highlighted card, empty seat and a separately verified compatible portrait',async()=>{
  const r={row:'front',slot:1,name:'飞霄',card:'枯海行者',side:'left',compatibleVerified:true,cardVerified:true};
  const img=roleFrame({art:true});
  assert.deepEqual(currencyRoleSeat(img,r),[537,410]);
  const rear=roleFrame({art:true}),spec={...r,row:'back'};
  for(let x=419;x<=493;x++)for(let y=481;y<524;y++)
    rear.data.set([226,195,192],4*(x+1280*y));
  assert.deepEqual(currencyRoleSeat(rear,spec),[475,504]);
  const patch='2222222321151043315846122278851234877512347774123255555432554552';
  let index=0;
  for(let j=-7;j<=7;j+=2)for(let i=-7;i<=7;i+=2){
    const green=16*parseInt(patch[index++],16);
    for(let y=-2;y<=2;y+=2)for(let x=-2;x<=2;x+=2)
      rear.data[4*(836+4*i+x+1280*(505+4*j+y))+1]=green;
  }
  assert.deepEqual(currencyRoleSeat(rear,spec),[441,504]);
  assert.equal(currencyRoleSeat(rear,{...spec,slot:7}),undefined);
  for(let x=829;x<864;x++)for(let y=482;y<=530;y++)
    rear.data.set([90,225,249],4*(x+1280*y));
  assert.equal(currencyRoleSeat(rear,spec),undefined);
  assert.deepEqual(currencyRoleSeat(roleFrame({right:true}),{...r,side:'right'}),[537,410]);
  for(const variant of [{selected:false},{covered:true},{right:true},{occupied:true}])
    assert.equal(currencyRoleSeat(roleFrame(variant),r),undefined);
  for(const change of [{slot:5},{slot:0},{row:'bench'},{compatibleVerified:false},{x:770},{card:''}])
    assert.equal(currencyRoleSeat(img,{...r,...change}),undefined);
  const req={...ready,flow:'currency-prep',currency:{version:'4.8',runMode:'standard',
    goal:{kind:'rank',runMode:'standard'},season:'Voyage Into the Canvas',
    finalNode:false,pendingChoice:false,rolePreview:r}};
  const meta={...binding,...frame,capturedAt:18,replay:false};
  const bytes=await compressViewport(img);
  let time=100,attempts=0;
  const check=(m=meta,q=req)=>createNativePreparation(m,img,q,matchesPreview,()=>time);
  for(const change of [{finalNode:true},{xpBuys:1},{loadout:[]},{collect:true},{pendingChoice:true},{before:{}}])
    assert.throws(()=>check(meta,{...req,currency:{...req.currency,...change}}),/invalid-role/);
  assert.throws(()=>check({...meta,replay:true}),/invalid-role/);
  const verify=check(),drags=[];
  const tab={
    async getAXStateAndScreenshot({captureOnly}){
      const capturedAt=++time;
      if(!attempts++)time+=1750;
      const evidence=await verify({...meta,capturedAt},bytes);
      assert.equal(!!evidence.readOnly,captureOnly);
      return {state:{evidence}};
    },
    getAXState:()=>({status:'active'}),
    drag:path=>drags.push(path),
  };
  const receipt=await verify.run({tab});
  assert.equal(receipt.stats.discarded,1);
  assert.deepEqual(drags,[[[537,410],[640,294]]]);
  await assert.rejects(verify.run({tab}),/currency-review-used/);
  await assert.rejects(check()({...meta,pid:91,capturedAt:time},bytes),/stale-role/);
  await assert.rejects(check()({...meta,capturedAt:time},jpg),/changed-role/);
  for(const changed of ['emblem','title','list','target']){
    const other=await compressViewport(roleFrame({art:true,changed}));
    await assert.rejects(check()({...meta,capturedAt:time},other),/changed-role/);
  }
});

test('an explicit role card selection checks both layouts, both portraits and never presses Refresh or Confirm',async()=>{
  const meta={...binding,...frame,capturedAt:18,replay:false};
  const role={row:'front',slot:1,name:'飞霄',card:'枯海行者',side:'left',
    compatibleVerified:true,cardVerified:true,selectCard:true};
  const request={...ready,flow:'currency-prep',currency:{version:'4.8',runMode:'standard',
    goal:{kind:'rank',runMode:'standard'},season:'Voyage Into the Canvas',
    finalNode:false,pendingChoice:false,rolePreview:role}};
  const base=roleFrame({selected:false,art:true});
  for(const patch of [{selectCard:false},{compatibleVerified:false},{cardVerified:false},{side:'other'}])
    assert.throws(()=>createNativePreparation(meta,base,{...request,currency:{...request.currency,
      rolePreview:{...role,...patch}}},matchesPreview),/invalid-role/);
  for(const b of [roleFrame({selected:false}),roleFrame({art:true}),roleFrame({selected:false,art:true,occupied:true})])
    assert.throws(()=>createNativePreparation(meta,b,request,matchesPreview),/invalid-role/);
  const simulate=async({right=false,after={},early=false,fail=false,late=false,condition=false,ribbon=false}={})=>{
    const input={...request,currency:{...request.currency,rolePreview:{...role,side:right?'right':'left'}}};
    const before=roleFrame({art:true,right,selected:false,condition});
    const chosen=roleFrame({art:true,right,condition,...after});
    const a=await compressViewport(before),b=await compressViewport(chosen);
    let sweep;
    if(ribbon){
      const partial=roleFrame({art:true,right,changed:'list',selected:ribbon!=='opening'});
      const violet=ribbon==='violet';
      for(let v=violet?173:198;v<(violet?244:222);v++)for(let x=409;x<=530;x++)
        partial.data.set(violet?[212,173,254,255]:[185,250,255,255],4*(1280*v+(right?1280-x:x)));
      sweep=await compressViewport(partial);
    }
    const attempts=[];
    let clock=220,reads=0;
    const verify=createNativePreparation(meta,before,input,matchesPreview,()=>clock);
    const tab={
      async getAXStateAndScreenshot({captureOnly}){
        const bytes=++reads===3 && sweep?sweep:reads>=(early?2:3+Number(late))?b:a;
        const evidence=await verify({...meta,capturedAt:clock+=140},bytes);
        assert.equal(!!evidence.readOnly,captureOnly);
        if(late && reads===3)assert.deepEqual(evidence,{readOnly:true,awaitingRoleHighlight:true});
        return {state:{evidence}};
      },
      getAXState:()=>({status:'active'}),
      click(target){attempts.push(target);if(fail)throw Error('click-rejected')},
      drag(path){attempts.push(path)}
    };
    if(early||fail)await assert.rejects(verify.run({tab}),/changed-role-preview|click-rejected/);
    else {
      const r=await verify.run({tab});
      assert.equal(r.handoff.kind,attempts.length===2?'decision':'review');
      assert.equal(r.stats.confirmed,attempts.length===2?1:0);
      assert.equal(r.inputTrace.inputs.length,attempts.length);
      assert.equal(reads,r.stats.frames);
      assert.equal(r.stats.settling,after.selected===false?3:Number(late)+Number(Boolean(ribbon)));
    }
    await assert.rejects(verify.run({tab}),/used/);
    return attempts;
  };
  for(const right of [false,true])assert.deepEqual(await simulate({right}),
    [[right?1001:279,282],[[537,410],[640,294]]]);
  assert.deepEqual(await simulate({late:true}),[[279,282],[[537,410],[640,294]]]);
  assert.deepEqual(await simulate({late:3}),[[279,282],[[537,410],[640,294]]]);
  assert.deepEqual(await simulate({ribbon:true}),[[279,282],[[537,410],[640,294]]]);
  assert.deepEqual(await simulate({ribbon:'opening',right:true}),[[1001,282],[[537,410],[640,294]]]);
  assert.deepEqual(await simulate({ribbon:'opening',after:{changed:'target'}}),[[279,282]]);
  assert.deepEqual(await simulate({ribbon:true,after:{changed:'list'}}),[[279,282]]);
  assert.deepEqual(await simulate({ribbon:'violet'}),[[279,282],[[537,410],[640,294]]]);
  assert.deepEqual(await simulate({ribbon:'violet',right:true}),[[1001,282],[[537,410],[640,294]]]);
  for(const changed of ['list','title','target','emblem'])
    assert.deepEqual(await simulate({ribbon:'violet',after:{changed}}),[[279,282]]);
  assert.deepEqual(await simulate({condition:true}),[[279,282],[[537,410],[640,294]]]);
  for(const after of [{changed:'condition'},{condition:false}])
    assert.deepEqual(await simulate({condition:true,after}),[[279,282]]);
  assert.deepEqual(await simulate({late:true,after:{changed:'list'}}),[[279,282]]);
  for(const after of [{changed:'emblem'},{changed:'title'},{changed:'list'},{changed:'target'},
    {right:true},{occupied:true},{selected:false}])
    assert.deepEqual(await simulate({after}),[[279,282]]);
  assert.deepEqual(await simulate({early:true}),[]);
  assert.deepEqual(await simulate({fail:true}),[[279,282]]);
});

test('an unsubmitted intent can be corrected on its own fresh review only',()=>{
  const reviewId='a'.repeat(24);
  const req={sessionId:'local',cycleId:'round',reviewId,flow:'currency-prep',currency:{version:'4.8',
    season:'Voyage Into the Canvas',goal:{kind:'rank',runMode:'standard'},runMode:'standard',
    pendingChoice:false,finalNode:false}};
  const meta={replay:false,capturedAt:90,reviewId};
  for(const code of ['portrait-name-conflict','currency-plan-rejected']){
    const e=Object.assign(new TypeError('核实目标'),{code});
    const expected={mode:'agent',reason:code,planOnly:true,attempted:0,message:e.message};
    const r=currencyDraftIssue(e,meta,req,91);
    assert.deepEqual(r,expected);
    assert.deepEqual(currencyReviewBrief({pending:false,result:r}),expected);
    for(const age of [-1,120001,NaN])
      assert.equal(currencyDraftIssue(e,meta,req,meta.capturedAt+age),undefined);
    for(const patch of [{flow:'currency'},{sessionId:''},{cycleId:''},{currency:{}},{reviewId:'b'.repeat(24)}])
      assert.equal(currencyDraftIssue(e,meta,{...req,...patch},91),undefined);
    assert.equal(currencyDraftIssue(e,{...meta,replay:true},req,91),undefined);
  }
  for(const err of [new TypeError('runtime'),new Error('native-review-screen-changed'),
      Object.assign(new Error('spent'),{code:'EEXIST'}),{code:'currency-plan-rejected'}])
    assert.equal(currencyDraftIssue(err,meta,req,91),undefined);
});

test('a closed board can re-use its final shop only on the next bounded review',()=>{
  const request={...ready,flow:'currency-prep',reviewId:'7'.repeat(24),currency:{version:'4.8',
    season:'Voyage Into the Canvas',goal:{kind:'rank',runMode:'standard'},runMode:'standard',
    pendingChoice:false,finalNode:false}};
  const meta={...binding,...frame,replay:false,capturedAt:240,reviewId:request.reviewId};
  const observation={...ready,width:1280,height:720,capturedAt:1300,coordinateSpace:'tab-click'};
  const shop={language:'zh',readOnly:true,coins:3,complete:true,unresolved:[],
    soldOut:['s1','s2','s4','s5'],offers:[{id:'s3',name:'三月七',cost:1}]};
  const before={kind:'preparation',family:'currency',shopOpen:false,boardCoins:3,language:'zh',
    rewards:{readOnly:true,clear:true,drops:[]}};
  const run=(opts={},s=shop,at=560)=>currencyBoardPreview(meta,{jpeg:jpg,observation},
    {mode:'done',handoff:{kind:'done'},view:before,stats:{confirmed:2},
      actions:[{kind:'hide',verifiedMs:120},{kind:'deploy',verifiedMs:300}],...opts},
    600,request,1560,{at,shop:s});
  const next=run();
  assert.deepEqual(next.shopReceipt,{at:560,shop});
  assert.notEqual(next.shopReceipt.shop,shop);
  for(const opts of [{stats:{confirmed:1}},{view:{...before,shopOpen:true}},
    {view:{...before,boardCoins:4}},{view:{...before,rewards:{readOnly:true,clear:false,drops:[]}}},
    ...['xp','sell','show','wear','refresh'].map(kind=>({actions:[{kind:'hide',verifiedMs:90},{kind,verifiedMs:50}]}))])
    assert.equal(run(opts)?.shopReceipt,undefined);
  for(const s of [{language:'en'},{coins:4},{soldOut:['s1']},{complete:false},{unresolved:['s1']},
      {offers:[{id:'s3',name:'三月七',cost:5}]}])assert.equal(run({},{...shop,...s}).shopReceipt,undefined);
  for(const at of [200,606])assert.equal(run({},shop,at).shopReceipt,undefined);
  const req={reviewId:next.reviewId,fromCurrency:next.reviewId};
  const order={item:'折叠小刀',from:4,row:'front',slot:3,name:'银狼LV.999',verified:true};
  const wear=(input={},entry=order,when=2160)=>currencyBoardPreview(next,
    {jpeg:jpg,observation:{...observation,capturedAt:when}},
    {mode:'done',handoff:{kind:'done'},view:before,stats:{confirmed:1,spent:0,returned:0},
      actions:[{...entry,verifiedMs:220,kind:'wear'}],...input},
    2100,{...request,...req,currency:{...request.currency,loadout:[entry]}},when+100);
  assert.deepEqual(wear().shopReceipt,{at:560,shop});
  assert.equal(wear({},order,75561).shopReceipt,undefined);
  assert.equal(wear({stats:{confirmed:1,spent:1,returned:1}}).shopReceipt,undefined);
  for(const item of ['奇兽花园星徽','随便骰子','完美投影仪','好运令牌'])
    assert.equal(wear({},{...order,item}).shopReceipt,undefined);
  const plan={...request.currency,before,review:{shop:'receipt'},startBattle:true};
  for(const [r,b,at] of [[{},before,1590],[{...req,fromCurrency:'x'},before,1600],
      [req,before,1000],[req,before,75561],[req,{...before,boardCoins:2},1550],
      [req,{...before,quickEquip:true},1550]])
    assert.throws(()=>resolveShopReceipt(next,r,{...plan,before:b},at),/收店回执/);
  resolveShopReceipt(next,req,plan,1600);
  assert.deepEqual(plan.review,{shop});
  assert.notEqual(plan.review.shop,next.shopReceipt.shop);
});

test('only a clear Chinese board can prove an empty tray before showing the store',()=>{
  const v={kind:'preparation',family:'currency',shopOpen:false,language:'zh',
    rewards:{readOnly:true,clear:true,drops:[]}};
  assert.ok(clearSearchTray(v));
  for(const bad of [{kind:'choice'},{language:'en'},{shopOpen:true},{shopOpen:undefined},
      {benchItems:[1]},{quickEquip:true},{alternate:true},{pendingChoice:true},
      {placement:{warnings:['misplaced']}},{ui:{covered:true}},{assist:true},{rewards:undefined},
      ...[{clear:false},{readOnly:false},{drops:[1]},{drops:undefined}].map(r=>({rewards:{...v.rewards,...r}}))])
    assert.ok(!clearSearchTray({...v,...bad}));
});

test('currency handoff preserves a new board timestamp without copying a ticket or previous intent',async()=>{
  const request={...ready,flow:'currency-prep',reviewId:'7'.repeat(24),currency:{version:'4.8',
    season:'Voyage Into the Canvas',goal:{kind:'rank',runMode:'standard'},runMode:'standard',
    pendingChoice:false,finalNode:false}};
  const meta={...binding,...frame,replay:false,capturedAt:240,reviewId:request.reviewId};
  const observation={...ready,width:1280,height:720,capturedAt:1300,coordinateSpace:'tab-click'};
  const result={mode:'agent',handoff:{kind:'decision'},reason:'plan-turn',
    view:{kind:'preparation',family:'currency',shopOpen:true}};
  const prepare=(o={},r={},m={},ended=600,now=1560)=>currencyBoardPreview({...meta,...m},
    {jpeg:jpg,observation:{...observation,...o}},{...result,...r},ended,request,now);
  const next=prepare();
  assert.equal(next.capturedAt,1300);
  const paid={mode:'done',handoff:{kind:'done'},actions:[{kind:'buy',verifiedMs:190}],
    stats:{confirmed:1},view:arrivingShop};
  assert.ok(prepare({},paid));
  assert.equal(currencyBoardPreview(meta,{jpeg:jpg,observation,rgba:arrivalFrame()},paid,600,request,1560),undefined);
  assert.match(next.reviewId,/^[0-9a-f]{24}$/);
  assert.notEqual(next.reviewId,request.reviewId);
  assert.notEqual(next.reviewId,prepare().reviewId);
  assert.equal(next.trayCheckedAt,undefined);
  const gather={actions:[{kind:'drop'},{kind:'show'}],stats:{confirmed:2,collected:1}};
  assert.equal(prepare({},gather).trayCheckedAt,1300);
  assert.equal(prepare({},{gather,preparation:{actions:[{kind:'battle'}]}}).trayCheckedAt,1300);
  assert.equal(prepare({},{...gather,stats:{confirmed:1}}).trayCheckedAt,undefined);
  assert.equal(prepare({},{...gather,reason:'free-bench'}).trayCheckedAt,undefined);
  const refresh={reason:'new-shop',actions:['hide','show','buy','refresh'].map(kind=>({kind})),
    stats:{confirmed:4,collected:0}};
  assert.equal(prepare({},refresh).trayCheckedAt,1300);
  const rolled={reason:'new-shop',actions:[{kind:'refresh'}],stats:{confirmed:1}};
  assert.equal(prepare({},rolled,{trayCheckedAt:140}).trayCheckedAt,undefined);
  request.fromCurrency=meta.reviewId;
  assert.equal(prepare({},rolled,{trayCheckedAt:140}).trayCheckedAt,140);
  assert.equal(prepare({},rolled,{trayCheckedAt:260}).trayCheckedAt,undefined);
  assert.equal(prepare({capturedAt:100000},rolled,{trayCheckedAt:140},700,100001).trayCheckedAt,undefined);
  const hit={reason:'target-found',actions:[{kind:'refresh',verifiedMs:900}],stats:{confirmed:1}};
  const carry=r=>prepare({},r,{trayCheckedAt:140})?.trayCheckedAt;
  assert.equal(carry(hit),140);
  assert.equal(carry({...hit,actions:[{kind:'refresh'}]}),undefined);
  assert.equal(carry({...hit,stats:{confirmed:0}}),undefined);
  const card={name:'风堇',cost:4,id:'s2'};
  request.currency.buy=[card];
  const receipt={...card,kind:'buy',verifiedMs:123};
  const bought={mode:'done',handoff:{kind:'done'},reason:'done',view:{...result.view,shop:{complete:true}},
    actions:[receipt],stats:{confirmed:1}};
  assert.equal(carry(bought),140);
  assert.equal(carry({...bought,actions:[{...receipt,id:'s3'}]}),undefined);
  assert.equal(carry({...bought,view:{...bought.view,benchItems:[{slot:1}]}}),undefined);
  assert.equal(carry({...bought,view:result.view}),undefined);
  assert.equal(carry({...bought,actions:[{kind:'hide',verifiedMs:2},{kind:'show',verifiedMs:3},receipt],
    stats:{collected:0,confirmed:3}}),1300);
  const found={...hit,view:bought.view,actions:[receipt,...hit.actions],stats:{confirmed:2}};
  request.currency.search={targets:['灵砂'],limit:5,paidCost:2,reserve:0};
  assert.equal(carry(found),140);
  assert.equal(carry({...found,actions:[{...receipt,id:'s5'},...hit.actions]}),undefined);
  const sales=['inspect-sale','sell','show'].map(kind=>({kind,verifiedMs:90}));
  const afterSale=(trayBeforeShow,opts={})=>currencyBoardPreview(meta,{jpeg:jpg,observation,trayBeforeShow},
    {...result,...found,actions:[...sales,...found.actions],stats:{confirmed:5},...opts},600,request,1560)?.trayCheckedAt;
  assert.equal(afterSale(530),530);
  for(const t of [undefined,239,240,601])assert.equal(afterSale(t),undefined);
  for(const opts of [{stats:{confirmed:4}},{view:result.view},
      {view:{...found.view,benchItems:[1]}},{reason:'collect-first'},
      {actions:[...sales,receipt,{kind:'wear',verifiedMs:170}]}])
    assert.equal(afterSale(530,opts),undefined);
  delete request.currency.buy;
  assert.equal(afterSale(530,{actions:[...sales,...hit.actions],stats:{confirmed:4}}),530);
  request.currency.buy=[{...card,afterBench:'.........'}];
  assert.equal(afterSale(530),undefined);
  assert.equal(carry(found),undefined);
  delete request.currency.search;
  assert.equal(carry(bought),undefined);
  delete request.currency.buy;
  delete request.fromCurrency;
  for(const key of ['ticket','sessionId','cycleId','currency','jpeg','auth','goal'])assert.equal(key in next,false);
  for(const patch of [{readOnly:true},{auth:'expired'},{blocker:'modal'},{sessionId:'other'},
      {width:1440},{capturedAt:599},{screenVerified:false}])assert.equal(prepare(patch),undefined);
  for(const change of [{mode:'stop'},{mode:'user'},{reason:'missing-receipt'},{handoff:{kind:'review'}},
      {view:{...result.view,pendingChoice:true}},{view:{kind:'currencyBox'}}])assert.equal(prepare({},change),undefined);
  const complete={mode:'done',handoff:{kind:'done'},reason:'plan-complete',
    actions:[{kind:'wear',verifiedMs:370}],stats:{confirmed:1}};
  assert.equal(prepare({},complete).capturedAt,1300);
  for(const [reason,action,settled] of [
    ['new-bench',{kind:'buy',id:'s2'},'s2'],
    ['new-bench',{kind:'wear',item:'完美投影仪'},'完美投影仪'],
    ['new-gear',{kind:'wear',item:'星核猎手卡带+'},'星核猎手卡带+']
  ]){
    const view={...result.view,shopOpen:action.kind==='buy'};
    const granted={reason,actions:[{...action,verifiedMs:200}],view,report:{settled},stats:{confirmed:1}};
    const handoff=prepare({},granted,{trayCheckedAt:100});
    assert.equal(handoff.capturedAt,1300);
    assert.equal(handoff.trayCheckedAt,undefined);
    for(const change of [{report:{}},{report:{settled:'other'}},{stats:{confirmed:0}},
      {actions:[action]},{view:{...view,shopOpen:!view.shopOpen}},{handoff:{kind:'review'}},
      {view:{...view,alternate:'protagonist'}},{preparation:{}},{gather:{}}])
      assert.equal(prepare({},{...granted,...change}),undefined);
    assert.equal(prepare({readOnly:true},granted),undefined);
  }
  for(const patch of [{stats:{confirmed:0}},{actions:[]},{actions:[{kind:'wear'}]},
    {actions:[{kind:'battle',verifiedMs:300}]},{gather:{}},{preparation:{}},
    {view:{...result.view,quickEquip:true}},{view:{...result.view,placement:{warnings:['row']}}}])
    assert.equal(prepare({},{...complete,...patch}),undefined);
  assert.equal(prepare({},{},{replay:true}),undefined);
  assert.equal(prepare({},{},{},1300),undefined);
  assert.equal(prepare({},{},{},810,2901),undefined);
  await assert.rejects(runReviewed({...request,fromCurrency:next.reviewId}),/invalid-currency-preview/);
  await assert.rejects(runReviewed({...request,fromCurrency:'../other'}),/invalid-currency-preview/);
  await assert.rejects(runReviewed({...request,flow:'scan'},{returnCurrencyBoard:true}),/expected-live-currency-board/);
});

test('a choice banner can delay passive observation of a placement but never release another input',()=>{
  for(const key of ['cwHackPending','cwDuetPending']){
    const width=880,height=495,data=new Uint8Array(4*width*height);
    const p=battleTemplates[key];
    Buffer.from(p.pixels,'base64').forEach((v,i)=>{
      data.set([v,v,v,255],4*(width*(p.y+Math.floor(i/p.width))+p.x+i%p.width));
    });
    let time=100;
    const gate=createShelfWait(()=>time);
    for(const action of ['swap','deploy','sell','refresh','buy','xp']){
      gate.input(action);
      assert.equal(gate.until(time+2250),time+2250);
      gate.blocked({width,height,data});
      assert.equal(gate.until(time+2250),time+(['swap','deploy'].includes(action)?3300:2250));
      assert.equal(gate.delayed(),false);
      assert.equal(gate.delayedLanding(),false);
      time+=3600;
      assert.equal(gate.until(time),time);
    }
  }
});

test('a changing battle scene can only restart observation with the same fresh HUD',async()=>{
  const combat=(fill,hud=true)=>{
    const width=880,height=495,data=new Uint8Array(4*width*height).fill(fill);
    if(hud)for(const cue of ['cwDamage','cwBondsTab','cwProgressIcon']){
      const p=battleTemplates[cue];
      Buffer.from(p.pixels,'base64').forEach((v,i)=>{
        const y=p.y+Math.floor(i/p.width)*p.step,x=p.x+i%p.width*p.step;
        data.set([v,v,v,255],4*(width*y+x));
      });
    }
    return {width,height,data};
  };
  const request={...ready,flow:'currency',reviewId:'2'.repeat(24),currency:{version:'4.8',
    season:'Voyage Into the Canvas',goal:{kind:'rank',runMode:'standard'},runMode:'standard',
    pendingChoice:false,finalNode:false}};
  const meta={...binding,replay:false,width:880,height:495,jpegWidth:880,jpegHeight:495,
    capturedAt:100,reviewId:request.reviewId};
  const next={...meta,capturedAt:600},ref=combat(20),bytes=await compressViewport(combat(183),95);
  const check=(r=ref,now=700,req=request)=>createReviewVerifier(meta,r,req,()=>now);
  const result=await check()(next,bytes);
  assert.deepEqual(result,{...ready,readOnly:true});
  await assert.rejects(check()(meta,bytes),/screen-changed/);
  await assert.rejects(check(ref,15101)(next,bytes),/screen-changed/);
  await assert.rejects(check()({...next,epoch:'changed'},bytes),/stale-or-different/);
  await assert.rejects(check(combat(20,false))(next,bytes),/screen-changed/);
  const resume=check(),cut=await compressViewport(combat(184,false));
  assert.deepEqual(await resume(next,cut),{auth:'unknown',blocker:'unknown',screenVerified:false,transition:true});
  assert.equal((await resume({...next,capturedAt:690},bytes)).readOnly,true);
  await assert.rejects(check(ref,16000)(next,cut),/screen-changed/);
  await assert.rejects(check()({...next,jpegHeight:720},bytes),/screen-changed/);
  await assert.rejects(check(ref,700,{...request,flow:'scan'})(next,bytes),/screen-changed/);
});

test('one reviewed window cannot authorize another process, viewport, or a later attempt', async () => {
  const request = { ...ready, reviewId:'1'.repeat(24), flow:'stage' };
  const metadata = { ...binding, ...frame, capturedAt: 100, reviewId:request.reviewId };
  const ref = { width:1280, height:720, data:new Uint8Array(1280 * 720 * 4) };
  assert.throws(() => createReviewVerifier(metadata, ref, { ...request, reviewId:'2'.repeat(24) }), /invalid-native/);
  assert.throws(() => createReviewVerifier(metadata, ref, { ...request, flow:'resume' }), /approved-relic/);
  for (const [patch, age] of [[{ pid:89 }, 1], [{ replay:false }, 2], [{ width:1200 }, 200],
    [{ epoch:'134123456789012349' }, 1], [{}, -100], [{}, 180001]]) {
    const verify = createReviewVerifier(metadata, ref, request, () => 100 + age);
    await assert.rejects(verify({ ...metadata, ...patch }, jpg), /stale-or-different/);
    await assert.rejects(verify(metadata, jpg), /stale-or-different/);
  }
  const verify = createReviewVerifier(metadata, ref, request, () => 101);
  assert.equal((await verify(metadata, jpg)).screenVerified, false);
  await assert.rejects(verify(metadata, jpg), /stale-or-different/);
  const edited = structuredClone(ref);
  const quote = [{ left:920, top:590, width:80, height:40 }];
  assert.equal(matchesDetails(ref, edited, quote), true);
  for (let y = 600; y < 607; y++) edited.data.fill(255, 4*(y*1280+930), 4*(y*1280+933));
  assert.equal(matchesPreview(ref, edited, true), true);
  assert.equal(matchesDetails(ref, edited, quote), false);
  for (let y = 590; y < 625; y++) edited.data.fill(255, 4*(y*1280+930), 4*(y*1280+951));
  assert.equal(matchesPreview(ref, ref, true), true);
  assert.equal(matchesPreview(ref, edited, true), false);
  await assert.rejects(createReviewVerifier(metadata, edited, request, () => 101)(metadata, jpg), /screen-changed/);
});

test('native mission shortcuts require a fresh matching task key and never run in replay', async () => {
  const live = { ...binding, replay: false };
  let taskHotkey;
  const calls = [];
  const tab = createChildAdapter(live, async line => {
    calls.push(line);
    return { ...live, ...(line === 'frame' ? frame : {}) };
  }, { verify: () => ({ ...ready, taskHotkey }) });
  for (const hotkey of ['R', 'J', 'M', 'Space']) {
    taskHotkey = undefined;
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.pressKey(null, hotkey), /unsupported-local-key/);
    taskHotkey = hotkey;
    await tab.getAXStateAndScreenshot();
    await tab.pressKey(null, hotkey);
    assert.equal(calls.at(-1), 'key ' + proof + ' ' + hotkey);
    await assert.rejects(tab.pressKey(null, hotkey), /verification/);
    const replay = fixture({ verify: () => ({ ...ready, taskHotkey }) });
    await replay.read();
    await assert.rejects(replay.tab.pressKey(null, hotkey), /unsupported-local-key/);
  }
  taskHotkey = 'R';
  await tab.getAXStateAndScreenshot();
  await assert.rejects(tab.pressKey(null, 'J'), /unsupported-local-key/);
});

function fixture(options = {}) {
  const calls = [];
  const env = { time: 9000, evidence: ready, payload: frame, target: binding };
  const tab = createChildAdapter(binding, async line => {
    calls.push(line);
    if (env.fail) throw Error('no-ack');
    return { ...env.target, status: 'active', ...(line.startsWith('frame') ? env.payload : {}) };
  }, { now: () => env.time, verify: () => env.evidence, ...options });
  return { calls, env, tab, read: tab.getAXStateAndScreenshot };
}

test('a controller cannot bind itself, a reused identity or an ambiguous endpoint', async () => {
  for (const change of [{ session: 7 }, { pid: 0 }, { parent: -1 }, { epoch: 'expired' }, { replay: undefined }]) {
    assert.throws(() => createChildAdapter({ ...binding, ...change }, () => {}), /invalid-session/);
  }
  await assert.rejects(openNativeSession({}), /核验/);
  await assert.rejects(disconnectChild({ replay: true, closeGame: true }), /invalid-close-mode/);
});

test('a read-only scan cannot issue a ticket and retired modes cannot re-enable navigation',async()=>{
  const base=await readNativeFeatures(new URL('../config/native-features.example.json',import.meta.url));
  assert.deepEqual(base,{lumineTakeover:false,uiObjectAssist:false,pauseAllUserStartup:false});
  await assert.rejects(readNativeFeatures(new URL('../config/profile.example.json',import.meta.url)),/features/);
  for(const mode of ['assist','shadow','autopilot'])
    await assert.rejects(openNativeSession({verify(){},lumineMode:mode}),/invalid-lumine/);
  const request={...ready,reviewId:'2'.repeat(24),flow:'scan'};
  const metadata={...binding,...frame,reviewId:request.reviewId,capturedAt:100};
  const ref={width:1280,height:720,data:new Uint8Array(1280*720*4)};
  const verify=createReviewVerifier(metadata,ref,request,()=>101);
  const evidence=await verify(metadata,jpg);
  assert.equal(evidence.readOnly,true);
  const f=fixture({verify:()=>evidence});
  await f.read();
  await assert.rejects(f.tab.click([3,5]),/verification/);
  assert.deepEqual(f.calls,['frame']);
  assert.throws(()=>createReviewVerifier(metadata,ref,{...request,flow:'shadow'}),/invalid-native-review/);
});

test('a verified screenshot is one-use and the adapter never scales coordinates twice', async () => {
  const { tab, calls, read } = fixture();
  await assert.rejects(tab.click([0,0]), /verification/);
  const shot = await read();
  assert.equal(shot.state.width, 1280);
  assert.equal(shot.state.capturedAt, 9000);
  assert.equal(shot.state.coordinateSpace, 'tab-click');
  await tab.click([1279, 719]);
  await assert.rejects(tab.click([100, 100]), /verification/);
  await read();
  await tab.pressKey(null, 'F4');
  assert.deepEqual(calls, ['frame', 'click ' + proof + ' 1279 719', 'frame', 'key ' + proof + ' F4']);
});

test('an unreviewed, unbound or obstructed preview never grants input', async () => {
  for (const patch of [{ auth:'unknown' }, { blocker:'dialog' }, { cycleId:'' }, { sessionId:1 }, { screenVerified:false }]) {
    const { env, tab, calls, read } = fixture();
    await read();
    env.evidence = { ...ready, ...patch };
    await read();
    await assert.rejects(tab.click([10,10]), /verification/);
    assert.deepEqual(calls, ['frame', 'frame']);
  }
  const { read, tab } = fixture({ verify: undefined });
  await read();
  await assert.rejects(tab.pressKey(null, 'F4'), /verification/);
});

test('authentication stops, account changes and ambiguous acknowledgements latch the adapter closed', async () => {
  for (const auth of ['expired','captcha','remoteLogin']) {
    const { env, read, tab } = fixture();
    env.evidence = { ...ready, auth };
    assert.equal((await read()).state.evidence.auth, auth);
    env.evidence = ready;
    await assert.rejects(read(), /stopped/);
    await assert.rejects(tab.click([0,0]), /stopped/);
  }
  for (const changed of [{ cycleId:'tomorrow' }, { sessionId:'elsewhere' }]) {
    const { env, read } = fixture();
    await read();
    env.evidence = { ...ready, ...changed };
    await assert.rejects(read(), /changed/);
    await assert.rejects(read(), /stopped/);
  }
  const { env, read, tab } = fixture();
  await read();
  env.fail = true;
  await assert.rejects(tab.click([0,0]), /no-ack/);
  env.fail = false;
  await assert.rejects(read(), /stopped/);
});

test('wrong mode, another login epoch, unexpected PID, session or parent invalidate the frame', async () => {
  for (const patch of [{ parent: 9 }, { session: 7 }, { pid: 101 }, { replay:false }, { epoch:'134123456789099999' }]) {
    const { read, env, tab } = fixture();
    env.target = { ...binding, ...patch };
    await assert.rejects(read(), /wrong-native-window/);
    await assert.rejects(tab.getAXState(), /stopped/);
  }
  const { read, env, tab } = fixture();
  await read();
  env.target = { ...binding, session: 3 };
  await assert.rejects(tab.click([10, 10]), /changed-after-input/);
  await assert.rejects(read(), /stopped/);
});

test('malformed captures and invalid or expired actions cannot reach the endpoint', async () => {
  for (const patch of [{ ticket:'x' }, { width:120 }, { height:2401 }, { jpeg:'not-an-image' }]) {
    const { tab, env, read } = fixture();
    env.payload = { ...frame, ...patch };
    await assert.rejects(read(), /invalid-child-frame|not-jpeg/);
    await assert.rejects(tab.click([0,0]), /verification/);
  }
  const { read, env, tab, calls } = fixture();
  for (const pos of [[-1,0], [1280,0], [0,720], [7.9,1], [0,0,1]]) {
    await read();
    await assert.rejects(tab.click(pos), /invalid-client-point/);
  }
  for (const args of [[null,'Enter'], ['wrong','F4'], [null,'F4',{ctrl:true}]]) {
    await read();
    await assert.rejects(tab.pressKey(...args), /unsupported-local-key/);
  }
  for (const delta of [3001,-1,NaN]) {
    env.time = 9000;
    await read();
    env.time += delta;
    await assert.rejects(tab.pressKey(null, 'F4'), /verification/);
  }
  assert.ok(calls.every(call => call === 'frame'));
});

test('concurrent calls fail and a pending verification cannot revive a stopped adapter', async () => {
  let complete;
  const gate = new Promise(resolve => { complete = resolve; });
  const { tab, read } = fixture({ verify: async (metadata, copy) => {
    assert.equal(Object.isFrozen(metadata), true);
    copy.fill(1);
    await gate;
    return ready;
  } });
  const first = read();
  await assert.rejects(read(), /busy/);
  tab.stop();
  complete();
  assert.deepEqual((await first).screenshot, jpg);
  await assert.rejects(tab.pressKey(null, 'F4'), /stopped/);
});

test('native resize verifies JPEG geometry before review and leaves click space unchanged', async () => {
  const small = await sample(960, 540);
  let verified = 0;
  const { tab, read, env, calls } = fixture({ verify: () => { verified++; return ready; } });
  for (const preferredWidth of [0, 767, 900.5, '1200', 4097]) {
    await assert.rejects(read({ preferredWidth }), /invalid-request-width/);
  }
  assert.deepEqual(calls, []);
  env.payload = { ...frame, jpegWidth: 960, jpegHeight: 540 };
  await assert.rejects(read({ preferredWidth: 960 }), /invalid-child-frame/);
  env.payload.jpeg = Buffer.from([255,216,255,217]).toString('base64');
  await assert.rejects(read({ preferredWidth: 960 }), /not-jpeg/);
  assert.equal(verified, 0);
  env.payload.jpeg = small.toString('base64');
  const observe = createTabObserver(tab, state => ({ ...state.evidence, width: state.width, height: state.height }),
    { captureViewport: preferredWidth => read({ preferredWidth }) });
  const capture = await observe({ preferredWidth: 960 });
  assert.equal(verified, 1);
  assert.deepEqual(capture.jpeg, small);
  assert.equal(capture.observation.width, 1280);
  await tab.click([1100, 650]);
  assert.deepEqual(calls.slice(-2), ['frame 960', 'click ' + proof + ' 1100 650']);
});

test('number hints can veto a stage and never fill missing fields or override reviewed terms',async()=>{
  const daily={ordinaryPower:90,quotedCost:80,selectedRuns:2}, selected={maxRuns:6};
  const quote={value:80}, power={value:90}, runs={value:2,maximum:6};
  const ui={readOnly:true,status:'ready',covered:false,amounts:{quote,power,runs}};
  assert.equal(stageConflict(ui,daily,selected),undefined);
  const incomplete=Object.freeze({});
  assert.equal(stageConflict(ui,incomplete,selected),undefined);
  assert.deepEqual(incomplete,{});
  for (const change of [{covered:true},{status:'off'},{readOnly:false},{amounts:{power:{value:0}}},
    {amounts:{quote:{value:10}}},{amounts:{runs:{value:1}}},{amounts:{runs:{maximum:24}}}]) {
    assert.equal(typeof stageConflict({...ui,...change},daily,selected),'string');
  }
  const actions=[];
  const game={
    start:()=>()=>{throw Error('never issue an input');},
    prepareUiDetector:async()=>{actions.push('load');return {status:'ready'};},
    inspect:async()=>({kind:'stageSetup',stageKind:'relic'}),
    inspectUiObjects:async()=>{actions.push('ocr');return ui;},
  };
  const observe=async()=>{actions.push('frame');return {observation:ready,jpeg:jpg};};
  const step=createStageOperator({game,observe},{...ready,plan:{},guardUi:true});
  const result=await step(()=>({action:'daily.startStage',at:[10,10],daily:{...daily,quotedCost:40,
    stages:[{id:'a',kind:'relic',...selected}],selectedStageId:'a'}}));
  assert.equal(result.mode,'agent');
  assert.match(result.reason,/报价/);
  assert.deepEqual(actions,['load','frame','ocr']);
});

test('stage operator binds only the reviewed action to the current native viewport', async () => {
  let state = { kind: 'stageSetup', stageKind: 'relic' };
  const plan = { stageIds: ['a'], maxPowerPerBatch: 40 }, calls = [];
  const observation = { ...ready, width: 1920, height: 1080, coordinateSpace: 'tab-click' };
  const game = {
    start(config) {
      assert.equal(config.flow, 'daily');
      assert.deepEqual(config.plan, plan);
      assert.notEqual(config.plan, plan);
      return async frame => { calls.push(frame); return { mode: 'action' }; };
    },
    async inspect(_image, options) {
      assert.deepEqual(options, { scope: 'stage', screenAssist: false });
      return state;
    },
  };
  const observe = async () => ({ observation, jpeg: jpg });
  const step = createStageOperator({ game, observe }, { ...ready, plan });
  const daily = { stages: [{ id:'a', kind:'relic' }], selectedStageId: 'a', plan: { stageIds: ['override'] } };
  const data = { action:'daily.startStage', params: { stageId:'a', runs:1, cost:40 }, at:[900,620], daily };
  for (const patch of [{ at:[1280,0] }, { at:[1,2.5] }, { action:'daily.enterStage' }, { action:'unknown' },
    { daily: { ...daily, selectedStageId:'b' } }]) {
    assert.equal((await step(() => ({ ...data, ...patch }))).mode, 'agent');
  }
  for (const unknown of [{ kind:'party' }, { kind:'unknown' }, { ...state, assist:{ readOnly:true } },
    { ...state, stageKind:'calyx' }]) {
    state = unknown;
    assert.equal((await step(() => data)).mode, 'agent');
  }
  assert.equal(calls.length, 0);
  state = { kind:'stageSetup', stageKind:'relic' };
  const accepted = await step(({ width, height, jpeg }) => {
    assert.deepEqual([width, height], [1280,720]);
    assert.deepEqual(jpeg, jpg);
    return data;
  });
  assert.equal(accepted.mode, 'action');
  assert.equal(calls.length, 1);
  const sent = calls[0];
  assert.equal(sent.daily.plan, undefined);
  assert.deepEqual(sent.daily.visibleActions, [data.action]);
  assert.deepEqual(sent.controls[0].capture, { width:1280, height:720, left:0, top:0, sourceWidth:1920, sourceHeight:1080 });
  observation.cycleId = 'changed';
  assert.equal((await step(() => assert.fail('unverified'))).mode, 'agent');
});

test('a reviewed short step uses the exact live direction and consumes the frame', async () => {
  const live = { ...binding, replay: false };
  const calls = [];
  let taskStep;
  const tab = createChildAdapter(live, async (line) => {
    calls.push(line);
    return { ...live, ...(line === 'frame' ? frame : {}) };
  }, { verify: () => ({ ...ready, taskStep }) });
  for (const evidence of [undefined, { key: 'D', costFree: true }, { key: 'A', costFree: true, reversible: true }]) {
    taskStep = evidence;
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.step('D'), /unverified-task-step/);
  }
  taskStep = { key: 'D', costFree: true, reversible: true };
  await tab.getAXStateAndScreenshot();
  await tab.step('D');
  await assert.rejects(tab.step('D'), /missing-or-expired-verification/);
  assert.equal(calls.filter(line => line.startsWith('walk ')).length, 1);
  assert.match(calls.at(-1), /^walk [^ ]+ D 165$/);
});

test('a single verified field attack has no caller-controlled key, point or hold', async () => {
  const required = { kind:'basic', costFree:true, objectiveVerified:true, enemyLocked:true, attackIcon:true, inRange:true };
  let now=0;
  let details;
  const commands=[];
  const make = replay => createChildAdapter({...binding,replay}, async line => {
    if (line!=='frame') commands.push(line);
    return { ...binding, replay, ...frame };
  }, { now:()=>now, verify:()=>({...ready,...details}) });
  const tab=make(false);
  for (const patch of [undefined, ...Object.keys(required).map(key=>({...required,[key]:false}))]) {
    details={taskAttack:patch};
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.fieldAttack(), /missing-or-expired|unverified-field/);
  }
  for (const patch of [{navigation:{}},{taskHotkey:'F'},{readOnly:true},{taskStep:{}},{taskDrag:{}},{blocker:'popup'}]) {
    details={taskAttack:required,...patch};
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.fieldAttack(), /missing-or-expired/);
  }
  details={taskAttack:required};
  const replay=make(true);
  await replay.getAXStateAndScreenshot();
  await assert.rejects(replay.fieldAttack(), /missing-or-expired/);
  await tab.getAXStateAndScreenshot({captureOnly:true});
  await assert.rejects(tab.fieldAttack(), /missing-or-expired/);
  await tab.getAXStateAndScreenshot();
  await assert.rejects(tab.click([640,360]), /attack-only-frame/);
  await tab.getAXStateAndScreenshot();
  await assert.rejects(tab.fieldAttack([640,360]), /unverified-field-attack/);
  await tab.getAXStateAndScreenshot();
  now+=651;
  await assert.rejects(tab.fieldAttack(), /unverified-field-attack/);
  await tab.getAXStateAndScreenshot();
  await tab.fieldAttack();
  await assert.rejects(tab.fieldAttack(), /missing-or-expired/);
  assert.deepEqual(commands,['field-attack '+proof+' once']);
});

test('a flight pulse is bound to one fresh, reviewed altitude control and no generic mouse action', async () => {
  const required={direction:'up',costFree:true,reversible:true,objectiveVerified:true,flightHud:true,bothControls:true};
  const commands=[];
  let details, now=0;
  const make=replay=>createChildAdapter({...binding,replay},async line=>{
    if(line!=='frame') commands.push(line);
    return {...binding,replay,...frame};
  },{now:()=>now,verify:()=>({...ready,...details})});
  const tab=make(false);
  for(const k of Object.keys(required)){
    details={taskFlight:{...required,[k]:false}};
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.changeAltitude(),/missing-or-expired/);
  }
  for(const patch of [{taskAttack:{}},{taskDrag:{}},{navigation:{}},{readOnly:true},{taskStep:{}},
    {blocker:'popup'},{taskHotkey:'F'}]){
    details={taskFlight:required,...patch};
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.changeAltitude(),/missing-or-expired/);
  }
  details={taskFlight:required};
  const replay=make(true);
  await replay.getAXStateAndScreenshot();
  await assert.rejects(replay.changeAltitude(),/missing-or-expired/);
  await tab.getAXStateAndScreenshot();
  await assert.rejects(tab.click([640,360]),/altitude-only-frame/);
  await tab.getAXStateAndScreenshot();
  await assert.rejects(tab.changeAltitude('down'),/unverified-flight/);
  await tab.getAXStateAndScreenshot();
  now+=651;
  await assert.rejects(tab.changeAltitude(),/unverified-flight/);
  for(const direction of ['up','down']){
    details={taskFlight:{...required,direction}};
    await tab.getAXStateAndScreenshot();
    await tab.changeAltitude();
    await assert.rejects(tab.changeAltitude(),/missing-or-expired/);
  }
  assert.deepEqual(commands,['altitude '+proof+' up','altitude '+proof+' down']);
});

test('copied equipment coordinates cannot issue a drag, click or a reversible fallback ticket',async()=>{
  const path=[[1230,283],[687,266]],region=[670,245,580,65];
  const currencyTransfer={path,region};
  for(const replay of [true,false])for(const taskDrag of [undefined,{costFree:true,reversible:true,path,region}]){
    const live={...binding,replay};
    const tab=createChildAdapter(live,async line=>{
      assert.ok(line.startsWith('frame'));
      return {...frame,...live,status:'active'};
    },{verify:()=>({...ready,currencyTransfer,taskDrag})});
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.drag(path),/missing-or-expired-verification/);
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.click(path[0]),/missing-or-expired-verification/);
  }
});

test('a puzzle gesture is bound to one verified path, region and live window', async () => {
  const live = { ...binding, replay: false };
  const calls = [];
  const path = [
    [460, 410],
    [471, 380],
    [509, 380],
  ];
  const allowed = { path, region: [400, 300, 200, 200], costFree: true, reversible: true };
  let taskDrag;
  const tab = createChildAdapter(
    live,
    async (line) => {
      calls.push(line);
      return { ...live, ...(line === 'frame' ? frame : {}) };
    },
    { verify: () => ({ ...ready, taskDrag }) }
  );
  for (const patch of [
    null,
    { costFree: false },
    { reversible: false },
    { region: [480, 300, 60, 80] },
    { region: [0, 0, 1500, 800] },
    { path: [[460, 410]] },
    {
      path: [
        [460, 410],
        [461, 410],
      ],
    },
    {
      path: [
        [460, 410],
        [471.1, 380],
      ],
    },
    {
      path: [
        [460, 410],
        [-1, 300],
      ],
    },
    { path: [, path[2]] },
    { path: Array.from({ length: 17 }, (_, i) => [460, 330 + i * 6]) },
    {
      region: [0, 0, 1280, 720],
      path: [
        [50, 30],
        [1220, 40],
        [30, 45],
      ],
    },
  ]) {
    taskDrag = patch && { ...allowed, ...patch };
    await tab.getAXStateAndScreenshot();
    await assert.rejects(tab.drag(taskDrag?.path ?? path), /unverified-task-drag/);
  }
  taskDrag = structuredClone(allowed);
  await tab.getAXStateAndScreenshot();
  taskDrag.path[0][0]++;
  await assert.rejects(tab.drag(taskDrag.path), /unverified-task-drag/);
  taskDrag = allowed;
  await tab.getAXStateAndScreenshot();
  await tab.drag(path);
  await assert.rejects(tab.drag(path), /verification/);
  assert.deepEqual(
    calls.filter((s) => s !== 'frame'),
    ['drag ' + proof + ' 460 410 471 380 509 380']
  );
  const replay = fixture({ verify: () => ({ ...ready, taskDrag }) });
  await replay.read();
  await assert.rejects(replay.tab.drag(path), /unverified-task-drag/);
});

test('capture-only observations discard both the previous and current input tickets', async () => {
  const f = fixture({ verify: () => ready });
  await f.read();
  await f.tab.getAXStateAndScreenshot({ captureOnly: true });
  await assert.rejects(f.tab.click([100, 100]), /missing-or-expired/);
  await f.read();
  await f.tab.click([100, 100]);
});
