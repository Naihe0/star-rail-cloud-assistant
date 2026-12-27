import test from 'node:test';
import assert from 'node:assert/strict';
import codec from 'jpeg-js';
import { battleTemplates, shopLabels, shopPrices } from './battle-templates.mjs';
import { inspectBattleFrame } from './battle-vision.mjs';
import { reviewRegions, scanScreen } from './screen-scan.mjs';
import { calyxTemplates } from './calyx-templates.mjs';
import { fieldTemplates } from './field-templates.mjs';
import { runBattleResume, runCurrencyResults } from './battle-resume.mjs';

function shopImage({ sold = -1, wrongPrice = -1, blank = -1, free = false, narrow = false } = {}) {
  const width = 1920, height = 990, left = 80;
  const data = new Uint8ClampedArray(width * height * 4);
  const pixel = (x,y,c) => {
    const offset = (y * width + x + left) * 4;
    data[offset] = data[offset+1] = data[offset+2] = c;
    data[offset+3] = 255;
  };
  const empty = narrow ? 'cwStoreEmptyEn' : 'cwSoldOut';
  for (const label of ['cwShop','cwDeploy',free ? 'cwFreeRefresh' : 'cwRefresh',...(sold>=0?[empty]:[])]) {
    const p = battleTemplates[label];
    const bytes = Buffer.from(p.pixels,'base64');
    const x0 = Math.round(2*(p.x + (label===empty ? sold * 123.1 : 0)));
    for (let y=0; y<p.height*p.step*2; y++) for (let x=0; x<p.width*p.step*2; x++) {
      pixel(x0+x,2*p.y+y,bytes[Math.floor(y/2/p.step)*p.width+Math.floor(x/2/p.step)]);
    }
  }
  for (const [slot,name] of ['大黑塔','星期日','风堇','飞霄','大黑塔'].entries()) {
    if (slot === sold || slot === blank) continue;
    const [cost, label] = shopLabels[name];
    const digit = shopPrices[slot===wrongPrice ? cost%5 : cost-1];
    for (const [x,n,bytes] of [[173.9,69,Buffer.from(label,'base64')],[265.5,11,Buffer.from(digit,'base64')]]) {
      const x0 = Math.round(2*(x+123.1*slot));
      for (const [i, value] of bytes.entries()) {
        const y0 = 265 + 2*Math.floor(i/n);
        for (let j=0; j<4; j++) pixel(x0+2*(i%n)+j%2,y0+(j>>1),value);
      }
    }
  }
  return {width,height,data};
}

test('a narrow empty shelf in the Chinese shop is distinct from a missing label', () => {
  for(let sold=0;sold<5;sold++) {
    const blank=(sold+1)%5;
    const {shop}=inspectBattleFrame(shopImage({sold,blank,narrow:true}));
    assert.deepEqual(shop.soldOut,['s'+(sold+1)]);
    assert.deepEqual(shop.unresolved,['s'+(blank+1)]);
  }
});

test('shop checks price independently, recognizes sold-out slots, and crops only uncertain labels', () => {
  const full = inspectBattleFrame(shopImage());
  assert.equal(full.shop.complete,true);
  assert.equal(full.shop.freeRefresh,false);
  assert.deepEqual(full.shop.offers.map(o=>o.name),['大黑塔','星期日','风堇','飞霄','大黑塔']);
  const sold = inspectBattleFrame(shopImage({sold:1,free:true}));
  assert.equal(sold.shop.complete,true);
  assert.equal(sold.shop.freeRefresh,true);
  assert.deepEqual(sold.shop.soldOut,['s2']);
  assert.deepEqual(sold.shop.offers.map(o=>o.id),['s1','s3','s4','s5']);
  const frame = shopImage({wrongPrice:2,blank:4,sold:0});
  const partial = inspectBattleFrame(frame);
  assert.equal(partial.shop.complete,false);
  assert.deepEqual(partial.shop.unresolved,['s3','s5']);
  assert.deepEqual(partial.shop.soldOut,['s1']);
  const regions = reviewRegions(partial,frame);
  assert.equal(regions.length,2);
  assert.ok(regions.every(c=>c.width<280 && c.height<230));
  assert.ok(regions[0].left<regions[1].left);
  assert.equal('action' in partial,false);
});

// Artificial letterboxed JPEGs contain only the controls being exercised.
function image(kind, variant = 0, enabled = true) {
  const width = 960, height = 495, pad = 40;
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(variant * 64, 0, 40 * 4);
  const put = (x, y, value) => data.set([value, value, value, 255], ((pad + x) + width * y) * 4);
  if (enabled && (['calyx', 'currency', 'relic'].includes(kind) || kind.startsWith('cw'))) {
    const labelY = { cwRankEn:435, cwTeamEn:413, cwDamageEn:413, cwNextOnlyEn:435, cwRaisedZh:435 };
    const [cx, cy] = kind === 'currency' || kind.startsWith('cw') ? [440, labelY[kind] ?? 411] : [328, 447];
    for (let y = -10; y <= 10; y++) {
      for (let x = -77; x <= 77; x++) put(cx + x, cy + y, 225);
    }
  }
  const names = { calyx: ['exit', 'repeat', 'lineup', 'completed', 'cycle', 'build'],
    relic: ['exit', 'repeat', 'changeLineup', 'relicSettings', 'conversion', 'completed'],
    field: ['chat', 'phone'], currency: ['coins', 'completed', 'continueChallenge'],
    preparation: ['battle', 'bench'],
    cwOrdinary:['cwContinue','cwWin','cwCoins','cwStats','cwHealth'],
    cwMarket:['cwMarketTitle','cwMarketRotate','cwMarketSpecial'],
    cwTrail:['cwTrailTitle','cwTrailToken','cwDeploy','cwQuoteZh'],
    cwBattleHud:['cwDamage','cwBondsTab','cwProgressIcon'],
    cwWinPreview:['cwWin','cwTapContinueZh'],
    cwLossPreview:['cwPartial','cwTapBrightZh'],
    cwStandard:['cwContinue','cwWin','cwCoins','cwStats','cwHealth'],
    cwOpenShop:['cwShop','cwRefresh','cwDeploy'],
    cwMiss:['cwContinue','cwPartial','cwStats','cwHealth','cwCoins'],
    cwSurvived:['cwContinue','cwPartial','cwStats','cwHealth','cwCoins'],
    cwMissEn:['continueChallenge','cwEndedEn','coins','cwStatisticsEn'],
    cwBossNotice:['cwWarning','cwWarningIcon','cwAcknowledge'],
    cwSupplyNotice:['cwSupply','cwSupplyBack','cwDetail','cwChoiceCount'],
    cwEncounterNotice:['cwEncounter','cwReturnPrep','cwEncounterWarning'],
    cwPlane3:['cwPlaneThree','cwPlaneBlank'],
    cwPlotNotice:['cwPlotHeader','cwPlotBack','cwPlotSlot'],
    cwSundayEvent:['cwEventIntro','cwEventSunday'],
    cwVictory:['cwSettle','cwWin','cwProgress','cwBoss'],
    cwStreak:['cwSettle','cwWin','cwProgress','cwBoss'],
    cwStreakIncomplete:['cwSettle','cwWin','cwBoss'],
    cwVictoryEn:['cwSettleEn','cwWinEn','cwProgressEn','cwBossEn'],
    cwAnimationEn:['cwRatingEn','cwRatingHpEn','cwWonEn'],
    cwRankEn:['cwNextRankEn','cwIncreasedEn','cwRankFrameEn'],
    cwNextOnlyEn:['cwNextRankEn','cwIncreasedEn'],
    cwNormalEn:['cwPageEn','cwLeftRatingEn','cwCurrentEn','cwWonEn','cwRatingHpEn'],
    cwMissingRankEn:['cwPageEn','cwLeftRatingEn','cwWonEn','cwRatingHpEn'],
    cwNormalTeamEn:['cwPageEn','cwVictoryEn','cwLineupEn','cwBondsEn'],
    cwGateTeamEn:['cwPageEn','cwTriggerEn','cwLineupEn','cwBondsEn'],
    hubEn:['cwHomeEn','cwBookEn','cwStartEn'],
    cwTeamEn:['cwPageEn','cwTeamWinEn','cwLineupEn','cwBondsEn'],
    cwDamageEn:['cwBackEn','cwEconomyEn','cwValueEn','cwHpEn'],
    cwRankRating:['cwNext','cwWon','cwRankRating','cwRankTitle'],
    cwTeamPlayoff:['cwPage','cwTeamPlayoff','cwLineup','cwBonds'],
    cwOpensPlayoff:['cwPage','cwTeamPlayoff','cwLineup','cwBonds','cwRankChangedZh'],
    cwTeamMissing:['cwPage','cwTeamPlayoff','cwLineup'],
    cwEliminated:['cwSettle','cwEndedZh','cwBrokenZh','cwProgress'],
    cwUncertainEnd:['cwSettle','cwEndedZh','cwProgress'],
    cwLossRating:['cwNext','cwFailedZh','cwNoLifeZh'],
    cwLossTeam:['cwPage','cwLineup','cwBonds','cwRankFailedZh'],
    cwRaisedZh:['cwRaisedTitleZh','cwRaisedFrameZh','cwRaisedNextZh'],
    cwRaisingZh:['cwRaisedTitleZh','cwRaisedFrameZh'],
    cwSuccessZh:['cwPage','cwLineup','cwBonds','cwRankSuccessZh','cwRankChangedZh'],
    cwSuccessMissing:['cwPage','cwLineup','cwBonds','cwRankSuccessZh'],
    cwContradictory:['cwPage','cwLineup','cwBonds','cwRankFailedZh','cwRankChangedZh'],
    cwLossTeamMissing:['cwPage','cwLineup','cwRankFailedZh'],
    cwRankUnlit:['cwWon','cwRankRating','cwRankTitle'],
    cwRating:['cwNext','cwRating','cwWon'], cwTeam:['cwPage','cwTeamWin','cwLineup','cwBonds'],
    cwDamage:['cwBack','cwEconomy','cwValue','cwHp'], hub:['cwHubMenu','cwHub','cwHome'],
    cwAmbiguous:['cwNext','cwWon'], cwBad:['cwContinue','cwWin','cwProgress','cwBoss'] };
  const low=['cwLowHp','cwFlatTip','cwNoTip','cwNoAmber','cwBrokenTip'].includes(kind);
  if(low)names[kind]=[...names.cwMiss,...(kind==='cwBrokenTip'?['cwBrokenZh']:[])];
  for (const name of names[kind] ?? []) {
    const p = (kind === 'calyx' ? calyxTemplates : kind === 'field' ? fieldTemplates : battleTemplates)[name];
    const [left, top, w, h] = p.box ?? [p.x, p.y, p.width * p.step, p.height * p.step];
    const [cols, rows] = p.grid ?? [p.width, p.height];
    const pixels = Buffer.from(p.pixels, 'base64');
    const title = name === 'completed' && kind === 'relic';
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const value = pixels[Math.floor(y * rows / h) * cols + Math.floor(x * cols / w)];
        const offset = name === 'cwHealth' && kind === 'cwStandard' ? -10 :
          name==='cwBoss' && kind.startsWith('cwStreak') ? -3 : 0;
        put(left + x + offset, top + y + (title ? 9 : 0), value - (title ? 60 : 0));
      }
    }
  }
  if(kind==='cwSurvived')for(let y=190;y<207;y++)for(let x=343;x<361;x++)
    data.set([252,205,72,255],((pad+x)+width*y)*4);
  if(low)for(let y=186;y<=216;y++)for(let x=333;x<=369;x++){
    const tip=y>202 && y<=210 && (kind==='cwFlatTip' || Math.abs(x-351)<=211-y);
    const color=y<=202 && kind!=='cwNoAmber' ? [145,99,43] :
      tip && kind!=='cwNoTip' ? [255,234,68] : [35,25,18];
    data.set([...color,255],((pad+x)+width*y)*4);
  }
  return codec.encode({ width, height, data }, 97).data;
}

const win = image('calyx'), confirmation = image('calyx', 1), field = image('field');
const node = image('currency'), nextNode = image('currency', 1);
const currency = { version: '4.7', season: 'Voyage Into the Canvas', runMode: 'overclock',
  goal: { kind: 'weekly', runMode: 'overclock' }, finalNode: false, pendingChoice: false };
const scope = { sessionId: 'demo', cycleId: 'today' };

async function replay(frames, options = {}, getAXState = () => {}) {
  const clicks = [], receipts = [], widths = [], samples = [];
  const now = options.now ?? Date.now;
  const tab = { click(point) { clicks.push(point); }, getAXState };
  const run = options.terminal ? runCurrencyResults : runBattleResume;
  const result = await run(tab, { ...scope, intervalMs: 100, family: 'calyx',
    selectedStageId: 'a', plan: { stageIds: ['a'] }, currency,
    observe({ preferredWidth }) {
      const item = frames[widths.length];
      if (!item) throw new Error('missing replay frame');
      options.beforeFrame?.(widths.length);
      widths.push(preferredWidth);
      const [jpeg, changes] = Array.isArray(item) ? item : [item];
      return { jpeg, observation: { ...scope, auth: 'ready', blocker: 'none',
        coordinateSpace: 'tab-click', width: 1920, height: 990, capturedAt: now(), ...changes } };
    },
    onReceipt(receipt, jpeg) { receipts.push([receipt.family, jpeg]); },
    record(sample) { samples.push(sample); },
    ...options,
  });
  assert.notEqual(result.reason, 'missing replay frame');
  return { ...result, clicks, widths, samples, saved: receipts };
}

test('two fresh results bind one Exit to the second capture, then wait for a known destination', async () => {
  const r = await replay([win, confirmation, confirmation, win, field]);
  assert.equal(r.mode, 'done');
  assert.equal(r.next, 'field');
  assert.equal(r.view.kind, 'field');
  assert.deepEqual(r.widths.slice(0, 2), [1120, 1200]);
  assert.deepEqual(r.clicks, [[736, 894]]);
  assert.deepEqual(r.actions, [{ action: 'daily.leaveResult' }]);
  assert.deepEqual(r.saved, [['calyx', confirmation]]);
  assert.equal(r.samples.length, 2);
  assert.equal(r.stats.repeats, 1);
});

const terminal = { terminal:true, family:'currency', currency:{...currency,finalNode:true} };
const pair = name => [image(name),image(name,1)];
test('only ongoing combat extends the default Currency Wars clock, with a hard five minute limit',async()=>{
  const run=(frames,times,options={})=>{
    let time=1000;
    return replay(frames,{family:'currency',...options,now:()=>++time,
      beforeFrame:i=>{if(times[i]!==undefined)time=1000+times[i];}});
  };
  const hud=pair('cwBattleHud');
  const fight=[...hud,...pair('cwOrdinary'),image('preparation')];
  const long=await run(fight,[222000,251000,268000]);
  assert.equal(long.mode,'done',long.reason);
  assert.equal(long.stats.battleExtensionMs,60000);
  assert.equal(long.clicks.length,1);
  for(const opts of [{},terminal]){
    const capped=await run(fight,[221000,246000,301000],opts);
    assert.equal(capped.mode,'agent');
    assert.equal(capped.stats.battleExtensionMs,60000);
    assert.equal(capped.clicks.length,0);
    const explicit=await run(fight,[221000,246000],{...opts,timeoutMs:240000});
    assert.equal(explicit.stats.battleExtensionMs,undefined);
    assert.equal(explicit.clicks.length,0);
  }
  const late=await run(pair('cwOrdinary'),[239000,241000]);
  assert.equal(late.stats.battleExtensionMs,undefined);
  assert.equal(late.clicks.length,0);
});
test('opt-in long combat watches pass five minutes and stop at ten without touching an explicit timeout',async()=>{
  const times=Array.from({length:12},(_,i)=>220000+30000*i);
  const frames=times.map((_,i)=>image('cwBattleHud',i%2));
  const run=(frames,times,opts={})=>{
    let time=1000;
    return replay(frames,{family:'currency',watchLongBattle:true,...opts,now:()=>++time,
      beforeFrame:i=>{if(times[i]!==undefined)time=1000+times[i];}});
  };
  const win=await run([...frames.slice(0,5),...pair('cwOrdinary'),image('preparation')],times.slice(0,5));
  assert.equal(win.mode,'done',win.reason);
  assert.equal(win.stats.battleExtensionMs,150000);
  assert.equal(win.clicks.length,1);
  const end=await run([...frames,image('cwBattleHud')],[...times,601000],terminal);
  assert.equal(end.mode,'agent');
  assert.equal(end.stats.battleExtensionMs,360000);
  assert.equal(end.clicks.length,0);
  const short=await run(frames.slice(0,2),times,{timeoutMs:240000});
  assert.equal(short.stats.battleExtensionMs,undefined);
  assert.equal(short.clicks.length,0);
});

test('a Chinese HP animation stops the battle clock, with no click before an independent result button',async()=>{
  const out=await replay([image('cwWinPreview',0,false),...pair('cwOrdinary'),image('preparation')],{family:'currency'});
  assert.equal(out.mode,'done',out.reason);
  assert.equal(out.stats.outcome.phase,'outcome-animation');
  assert.ok(out.stats.outcome.animationMs>0);
  assert.ok(out.stats.outcome.toActionMs>=out.stats.outcome.animationMs);
  assert.equal(out.actions.length,1);
  const missed=await replay([image('cwLossPreview',0,false),image('cwMiss')],{family:'currency'});
  assert.equal(missed.mode,'agent');
  assert.equal(missed.stats.outcome.phase,'outcome-animation');
  assert.deepEqual(missed.actions,[]);
  for(const settings of [terminal,{family:'currency'}]){
    let clock=0;
    const frame=image('cwWinPreview',0,false);
    const frozen=await replay(Array(13).fill(frame),{...settings,now:()=>clock+=300});
    assert.equal(frozen.mode,'agent');
    assert.match(frozen.reason,/战果动画|重复/);
    assert.equal(frozen.actions.length,0);
  }
});

test('the last battle HUD, first outcome and dispatch are separate timestamps',async()=>{
  let time=1000;
  const out=await replay([image('cwBattleHud'),...pair('cwOrdinary'),image('preparation')],
    {family:'currency',now:()=>++time});
  assert.equal(out.mode,'done',out.reason);
  assert.equal(out.stats.outcome.observation,2);
  assert.equal(out.stats.outcome.phase,'victory');
  assert.equal(out.stats.outcome.transitionMs,out.stats.outcome.capturedAt-out.stats.lastBattleAt);
  assert.ok(out.stats.outcome.toActionMs>=0);
  assert.ok(out.stats.outcome.capturedAt<out.receipts[0].capturedAt);
  const missed=await replay([image('cwMiss')],{family:'currency'});
  assert.equal(missed.stats.outcome.phase,'incomplete');
  assert.equal(missed.stats.outcome.toActionMs,undefined);
  assert.equal(missed.stats.outcome.transitionMs,undefined);
});
test('standard rank play recognizes the shifted HP line and shop covering the guide icon', async () => {
  const standard = { ...currency, runMode:'standard', goal:{kind:'rank',runMode:'standard'} };
  const out = await replay([...pair('cwStandard'),image('cwOpenShop')], {family:'currency',currency:standard});
  assert.equal(out.mode, 'done');
  assert.deepEqual(out.actions, [{action:'currency.continueNode'}]);
  assert.ok(out.view.shopOpen);
});
test('a delegated live rank node can continue a surviving loss exactly once, recording no victory',async()=>{
  const c={...currency,version:'4.8',goal:{runMode:'standard',kind:'rank'},runMode:'standard',
    startBattle:true,afterBattle:'collect'};
  const opts={family:'currency',currency:c,verifiedBattleEntry:true};
  const miss=pair('cwSurvived');
  const out=await replay([...miss,image('cwSurvived',2),image('preparation')],opts);
  assert.equal(out.mode,'done',out.reason);
  assert.equal(out.stats.outcome.phase,'incomplete');
  assert.equal(out.receipts[0].outcome,'incomplete');
  assert.equal(out.clicks.length,1);
  const low=await replay([...pair('cwLowHp'),image('preparation')],opts);
  assert.equal(low.receipts[0]?.outcome,'incomplete');
  assert.equal(low.clicks.length,1);
  for(const kind of ['cwNoTip','cwFlatTip','cwNoAmber','cwBrokenTip']){
    assert.equal((await replay(pair(kind),opts)).clicks.length,0,kind);
    assert.equal((await replay([image('cwLowHp'),image(kind,1)],opts)).clicks.length,0,kind);
  }
  for(const override of [{version:'4.7'},{finalNode:true},{startBattle:false},{afterBattle:undefined},
      {pendingChoice:true},{goal:{kind:'weekly',runMode:'standard'}}]){
    assert.equal((await replay(miss,{...opts,currency:{...c,...override}})).clicks.length,0);
  }
  for(const frames of [[image('cwMiss')],[image('cwSurvived',1,false)],
    [miss[0],image('cwStandard')],[[miss[0],{readOnly:true}]], [miss[0],image('cwMiss')]]){
    assert.equal((await replay(frames,opts)).clicks.length,0);
  }
  assert.equal((await replay(miss,{...opts,verifiedBattleEntry:false})).clicks.length,0);
});

test('a partial clear never confirms a victory and the next node never receives a second click', async () => {
  const options = {family:'currency', currency:{...currency,runMode:'standard',goal:{kind:'rank',runMode:'standard'}}};
  const miss = await replay([...pair('cwMiss'),image('cwMiss',2)],options);
  assert.deepEqual(miss.clicks, []);
  assert.equal(miss.mode,'agent');
  assert.equal(miss.view.phase,'incomplete');
  const missedEn=await replay(pair('cwMissEn'),{...options,currency:{...options.currency,version:'4.8'}});
  assert.equal(missedEn.mode,'agent');
  assert.equal(missedEn.view.phase,'incomplete');
  assert.deepEqual(missedEn.clicks,[]);
  assert.deepEqual(missedEn.receipts,[]);
  for (const [name,phase] of [['cwBossNotice','boss'],['cwSupplyNotice','supply'],
    ['cwEncounterNotice','encounter'],['cwPlane3','plane'],['cwPlotNotice','plot-armor'],['cwSundayEvent','event']]) {
    const r = await replay([...pair('cwStandard'),image(name)],options);
    assert.equal(r.mode,'agent',name);
    assert.equal(r.next,'currency',name);
    assert.equal(r.view.phase,phase);
    assert.deepEqual(r.actions,[{action:'currency.continueNode'}]);
    assert.equal(r.clicks.length,1);
  }
});

test('Chinese ordinary results and terminal receipts cannot be interchanged', async () => {
  const normal = await replay([...pair('cwOrdinary'),image('preparation')],{family:'currency'});
  assert.deepEqual(normal.actions,[{action:'currency.continueNode'}]);
  assert.equal(normal.mode,'done');
  for (const [name,options] of [['cwVictory',{family:'currency'}],['cwOrdinary',terminal],
    ['cwRating',terminal],['cwTeam',terminal],['cwDamage',terminal]]) {
    const out = await replay(pair(name),options);
    assert.equal(out.mode,'agent');
    assert.deepEqual(out.clicks,[]);
  }
  for (const [name,options] of [['cwAmbiguous',terminal],['cwBad',{family:'currency'}]]) {
    const out = await replay([...pair(name), image('preparation')], options);
    assert.deepEqual(out.clicks,[]);
    assert.deepEqual(out.saved,[]);
  }
});

test('terminal receipts follow four distinct ordered pages and never click the hub', async () => {
  const out = await replay([...pair('cwVictory'),image('cwVictory',2), ...pair('cwRating'),
    ...pair('cwTeam'), ...pair('cwDamage'),image('hub')],terminal);
  assert.equal(out.mode,'done');
  assert.deepEqual(out.actions.map(x=>x.action),['currency.settleRun','currency.nextRating',
    'currency.nextTeam','currency.returnToHub']);
  assert.deepEqual(out.receipts.map(x=>x.source),['currency-victory','currency-rating','currency-team','currency-damage']);
  assert.deepEqual(out.clicks,Array(4).fill([960,822]));
});

test('a Trailblazer store after victory always requires a decision',async()=>{
  const result=await replay([...pair('cwOrdinary'),image('cwTrail')],{family:'currency'});
  assert.equal(result.mode,'agent');
  assert.equal(result.clicks.length,1);
  assert.equal(result.view?.choiceKind,'trailblazer-store');
  assert.match(result.reason,/开拓商店/);
});
test('an ordinary victory hands the black market to the agent without a purchase',async()=>{
  const result=await replay([...pair('cwOrdinary'),image('cwMarket')],{family:'currency'});
  assert.equal(result.mode,'agent');
  assert.equal(result.clicks.length,1);
  assert.equal(result.view?.choiceKind,'black-market');
  assert.match(result.reason,/黑市/);
});

test('Chinese promotion uses the lower Next and a separate success banner, never the loss receipt',async()=>{
  const resume=resumeAt=>({...terminal,currency:{...currency,version:'4.8',runMode:'standard',
    goal:{runMode:'standard',kind:'rank'},finalNode:true,resumeAt}});
  const run=await replay([...pair('cwVictory'),image('cwRaisingZh',0,false),...pair('cwRaisedZh'),
    ...pair('cwSuccessZh'),...pair('cwDamage'),image('hub')],resume());
  assert.equal(run.mode,'done',run.reason);
  assert.deepEqual(run.clicks,[[960,822],[960,870],[960,822],[960,822]]);
  assert.equal(run.stats.promotionFrames,1);
  assert.deepEqual(run.receipts.map(r=>r.source),
    ['currency-victory','currency-rating','currency-team','currency-damage']);
  const opening=await replay([...pair('cwOpensPlayoff'),...pair('cwDamage'),image('hub')],resume('team'));
  assert.equal(opening.mode,'done',opening.reason);
  assert.deepEqual(opening.receipts.map(v=>v.source),['currency-team','currency-damage']);
  for(const [label,step] of [['cwRaisedZh','loss-rating'],['cwSuccessZh','loss-team'],
      ['cwContradictory','loss-team'],['cwSuccessMissing','team'],['cwSuccessZh','rating'],
      ['cwLossTeam','team']]){
    const result=await replay([...pair(label),image('hub')],resume(step));
    assert.deepEqual(result.clicks,[],label);
  }
  const dark=await replay([image('cwRaisedZh',0,false),image('cwRaisedZh',1,false)],resume('rating'));
  assert.deepEqual(dark.clicks,[]);
});

test('rank promotion waits for Next and resumes only the explicit, fresh terminal page', async () => {
  const resume = (resumeAt) => ({...terminal,currency:{...terminal.currency,runMode:'standard',
    goal:{runMode:'standard',kind:'rank'},resumeAt}});
  const result = await replay([...pair('cwVictory'),image('cwRankUnlit'),...pair('cwRankRating'),
    ...pair('cwTeam'),...pair('cwDamage'),image('hub')],resume(undefined));
  assert.equal(result.mode,'done');
  assert.equal(result.actions.length,4);
  assert.equal(result.stats.promotionFrames,1);
  for (const opts of [terminal, resume('rating'), resume(undefined)]) {
    const unlit = await replay(pair('cwRankUnlit'), opts);
    assert.deepEqual(unlit.clicks,[]);
    assert.deepEqual(unlit.saved,[]);
  }
  const partial = await replay([...pair('cwRankRating'),...pair('cwTeam'),...pair('cwDamage'),image('hub')],resume('rating'));
  assert.equal(partial.mode,'done');
  assert.deepEqual(partial.actions.map(x=>x.action),['currency.nextRating','currency.nextTeam','currency.returnToHub']);
  assert.equal(partial.receipts.length,3);
  for (const [name,phase] of [['cwRankRating','team'],['cwTeam','rating'],['cwVictory','rating'],['cwTeam','invalid']]) {
    const out = await replay(pair(name),resume(phase));
    assert.deepEqual(out.clicks,[]);
    assert.deepEqual(out.saved,[]);
  }
});

test('a battle scan returns the first verified outcome even while looking for a different page', async () => {
  for(const [label,kind,next] of [
    ['cwVictoryEn','currencyResult','result'], ['cwVictory','currencyResult','result'],
    ['cwOrdinary','battleResult','result'], ['cwMiss','currencyNotice','currency'],
    ['cwAnimationEn','currencyNotice','currency'], ['cwWinPreview','currencyNotice','currency'],
    ['cwLossPreview','currencyNotice','currency']
  ]) {
    let calls=0;
    const r=await scanScreen({...scope,scope:'battle',expect:'choice',intervalMs:100,
      observe(){
        if(++calls>1)throw Error('polled past result');
        return {jpeg:image(label),observation:{...scope,auth:'ready',blocker:'none',
          coordinateSpace:'tab-click',width:1920,height:990,capturedAt:Date.now()}};
      }});
    assert.equal(calls,1,label);
    assert.equal(r.matched,false);
    assert.equal(r.next,next,label);
    assert.equal(r.interruptedBy,kind);
    assert.equal(r.stats.observations,1);
    assert.equal(r.view.kind,kind);
  }
});

test('the old result cannot interrupt a fresh transition after clicking continue',async()=>{
  const frames=[image('cwOrdinary'),image('preparation')];
  const r=await scanScreen({...scope,scope:'battle',expect:'preparation',maxFrames:2,intervalMs:100,
    now:()=>1500,afterInputAt:1000,observe:()=>({jpeg:frames.shift(),observation:{...scope,
      auth:'ready',blocker:'none',coordinateSpace:'tab-click',width:1920,height:990,capturedAt:1300-frames.length}})});
  assert.equal(r.matched,true);
  assert.equal(r.view.kind,'preparation');
  assert.equal(r.interruptedBy,undefined);
});

test('4.8 English ascension-match lineup continues through the damage report',async()=>{
  const opts={...terminal,currency:{...terminal.currency,version:'4.8',runMode:'standard',
    goal:{runMode:'standard',kind:'rank'}}};
  const out=await replay([...pair('cwVictoryEn'),image('cwAnimationEn'),...pair('cwNormalEn'),
    ...pair('cwGateTeamEn'),...pair('cwDamageEn'),image('hubEn')],opts);
  assert.equal(out.mode,'done',out.reason);
  assert.equal(out.stats.unknown,0);
  assert.equal(out.stats.outcome.observation,1);
  assert.equal(out.stats.outcome.kind,'currencyResult');
  assert.ok(out.stats.outcome.toActionMs>=0);
  assert.deepEqual(out.receipts.map(x=>x.source),['currency-victory','currency-rating','currency-team','currency-damage']);
  assert.deepEqual(out.clicks,[[960,822],[960,822],[960,826],[960,826]]);
});

test('4.8 English ordinary rank report, lineup, and hub need separate evidence', async () => {
  const opts = { ...terminal, currency:{...terminal.currency, version:'4.8', runMode:'standard',
    goal:{runMode:'standard',kind:'rank'}} };
  const out = await replay([...pair('cwVictoryEn'),image('cwAnimationEn'),...pair('cwNormalEn'),
    ...pair('cwNormalTeamEn'),...pair('cwDamageEn'),image('hubEn')],opts);
  assert.equal(out.mode,'done', out.reason);
  assert.equal(out.stats.promotionFrames,1);
  assert.equal(out.receipts.length,4);
  assert.deepEqual(out.clicks,[[960,822],[960,822],[960,826],[960,826]]);
  const rank = {...opts,currency:{...opts.currency,resumeAt:'rating'}};
  for (const frames of [[image('cwRankEn'),image('cwNormalEn',1)],
    [image('cwMissingRankEn'),image('hubEn')],pair('cwNormalTeamEn'),pair('hubEn')]) {
    const r = await replay(frames,rank);
    assert.equal(r.mode,'agent');
    assert.deepEqual(r.clicks,[]);
  }
});

test('4.8 standard English promotion clicks the lower Next only after the rating animation', async () => {
  const opts = { ...terminal, currency:{...terminal.currency, version:'4.8', runMode:'standard',
    goal:{runMode:'standard',kind:'rank'}} };
  const out = await replay([...pair('cwVictoryEn'),image('cwAnimationEn'),...pair('cwRankEn'),
    ...pair('cwTeamEn'),...pair('cwDamageEn'),image('hub')],opts);
  assert.equal(out.mode,'done', out.reason);
  assert.equal(out.stats.promotionFrames,1);
  assert.deepEqual(out.clicks,[[960,822],[960,870],[960,826],[960,826]]);
  assert.deepEqual(out.receipts.map(x=>x.source),['currency-victory','currency-rating','currency-team','currency-damage']);
  const rank = {...opts,currency:{...opts.currency,resumeAt:'rating'}};
  for (const [frames,settings] of [
    [pair('cwVictoryEn'),terminal],
    [pair('cwVictoryEn'),{...opts,currency:{...opts.currency,version:'4.7'}}],
    [pair('cwVictoryEn'),{...terminal,currency:{...terminal.currency,version:'4.8'}}],
    [pair('cwRankEn'),opts],
    [[image('cwNextOnlyEn'),image('preparation')],rank],
    [[image('cwRankEn',0,false)],rank],
    [[image('cwRankRating'),image('cwRankEn',1)],rank],
  ]) {
    const r = await replay(frames,settings);
    assert.equal(r.mode,'agent');
    assert.deepEqual(r.clicks,[]);
    assert.deepEqual(r.saved,[]);
  }
});

test('standard Chinese playoff streak, rank, and team report settle exactly once in sequence',async()=>{
  const opts={...terminal,currency:{...terminal.currency,version:'4.8',runMode:'standard',
    goal:{runMode:'standard',kind:'rank'}}};
  const r=await replay([...pair('cwStreak'),image('cwRankUnlit'),...pair('cwRankRating'),
    ...pair('cwTeamPlayoff'),...pair('cwDamage'),image('hub')],opts);
  assert.equal(r.mode,'done',r.reason);
  assert.equal(r.stats.promotionFrames,1);
  assert.equal(r.clicks.length,4);
  assert.deepEqual(r.receipts.map(row=>row.source),['currency-victory','currency-rating','currency-team','currency-damage']);
  for(const key of ['cwStreakIncomplete','cwTeamMissing']) {
    const v=inspectBattleFrame(codec.decode(image(key),{useTArray:true}));
    assert.notEqual(v?.kind,'currencyResult');
  }
});

test('a verified exhausted rank squad settles once and never counts an early defeat as a victory',async()=>{
  const plan={...currency,version:'4.8',runMode:'standard',goal:{kind:'rank',runMode:'standard'},
    startBattle:true,afterBattle:'collect'};
  const frames=()=>[...pair('cwEliminated'),...pair('cwLossRating'),...pair('cwLossTeam'),
    ...pair('cwDamage'),image('hub')];
  for(const finalNode of [false,true]){
    const r=await replay(finalNode?frames():[image('cwEliminated',2),...frames()],{
      family:'currency',currency:finalNode?{...plan,finalNode:true}:{...plan},
      terminal:finalNode,verifiedBattleEntry:true});
    assert.equal(r.mode,'done',r.reason);
    assert.equal(r.clicks.length,4);
    assert.deepEqual(r.actions.map(a=>a.action),['currency.settleRun','currency.nextRating',
      'currency.nextTeam','currency.returnToHub']);
    assert.deepEqual(r.receipts.map(a=>a.source),['currency-eliminated','currency-loss-rating',
      'currency-loss-team','currency-damage']);
    assert.ok(r.receipts.every(a=>a.outcome==='eliminated'));
    assert.equal(r.stats.outcome.phase,'eliminated');
    assert.equal(r.saved.length,4);
  }
});

test('loss settlement cannot be entered by an unscoped watch, a partial result or a changed screen',async()=>{
  const plan={...currency,version:'4.8',runMode:'standard',goal:{kind:'rank',runMode:'standard'}};
  for(const k of ['cwUncertainEnd','cwLossTeamMissing'])
    assert.notEqual(inspectBattleFrame(codec.decode(image(k),{useTArray:true}))?.kind,'currencyResult');
  for(const options of [
    {family:'currency',currency:plan},
    {family:'currency',currency:{...plan,startBattle:true,afterBattle:'collect'},verifiedBattleEntry:false},
    {family:'currency',currency:{...plan,startBattle:true,afterBattle:'collect'},verifiedBattleEntry:true,onReceipt:undefined},
    {...terminal,currency:{...plan,finalNode:true,version:'4.7',resumeAt:'eliminated'}},
    {...terminal,currency:{...plan,finalNode:true,goal:{kind:'weekly',runMode:'standard'},resumeAt:'eliminated'}},
    {...terminal,currency:{...plan,finalNode:true,resumeAt:'rating'}}
  ]){
    const r=await replay(pair('cwEliminated'),options);
    assert.equal(r.mode,'agent');
    assert.equal(r.clicks.length,0);
  }
  const opts={...terminal,currency:{...plan,finalNode:true,resumeAt:'eliminated'}};
  for(const seq of [[image('cwEliminated'),image('cwVictory')],[image('cwEliminated',0,false)],
    [[image('cwEliminated'),{readOnly:true}]]]){
    const r=await replay(seq,opts);
    assert.equal(r.mode,'agent');
    assert.equal(r.clicks.length,0);
  }
  const stale=await replay([...pair('cwEliminated'),image('cwRating')],opts);
  assert.equal(stale.mode,'agent');
  assert.equal(stale.clicks.length,1);
});

test('terminal flow requires an archive, ordered screens, fresh matching views and a lit button', async () => {
  const win = pair('cwVictory');
  for (const opts of [{onReceipt:undefined},{onReceipt(){throw Error('disk')}},{currency},
    {currency:{...terminal.currency,pendingChoice:true}},{currency:{...terminal.currency,version:'stale'}},
    {currency:{...terminal.currency,goal:{kind:'rank',runMode:'overclock'}}}]) {
    const r = await replay(win,{...terminal,...opts});
    assert.equal(r.mode,'agent');
    assert.equal(r.clicks.length,0);
    assert.equal(r.saved.length,0);
  }
  for (const second of [image('cwVictory',1,false),image('cwTeam',1),[win[1],{auth:'captcha'}],
    [win[1],{blocker:'payment'}],[win[1],{width:960,height:495}],[win[1],{readOnly:true}]]) {
    const r = await replay([win[0],second],terminal);
    assert.equal(r.clicks.length,0);
    assert.equal(r.mode,Array.isArray(second) && second[1].auth ? 'stop' : 'agent');
  }
  const skip = await replay([...win,image('cwDamage')],terminal);
  assert.equal(skip.mode,'agent');
  assert.equal(skip.clicks.length,1);
  const stale = await replay([...win,...pair('cwRating')],terminal,()=>{throw Error('no ack')});
  assert.equal(stale.clicks.length,1);
  assert.equal(stale.mode,'agent');
});

test('alternating unknown and recognized results stop after three failed confirmations', async () => {
  const incomplete = image('unknown');
  const result = await replay([incomplete, win, incomplete, win, incomplete, win, incomplete]);
  assert.equal(result.mode, 'agent');
  assert.equal(result.stats.unconfirmedResults, 3);
  assert.equal(result.stats.observations, 7);
  assert.deepEqual(result.saved, []);
  assert.deepEqual(result.clicks, []);
  const transient = await replay([win, incomplete, win, confirmation, field]);
  assert.equal(transient.mode, 'done');
  assert.equal(transient.stats.unconfirmedResults, 1);
  assert.equal(transient.clicks.length, 1);
});

test('a verified entry tolerates a bounded load animation, never an intervening blocker', async () => {
  const load = Array.from({ length: 6 }, (_, i) => image('unknown', i % 3));
  const opts = { verifiedBattleEntry: true };
  const r = await replay([...load, win, confirmation, field], opts);
  assert.equal(r.mode, 'done');
  assert.equal(r.stats.transitionPolls, 3);
  assert.deepEqual(r.clicks, [[736, 894]]);
  const blocked = await replay([...load, [win, { blocker: 'refill' }]], opts);
  assert.equal(blocked.clicks.length, 0);
  const stale = await replay([...load, ...load], opts);
  assert.equal(stale.stats.observations, 9);
  assert.equal(stale.clicks.length, 0);
});

for (const version of ['4.7', '4.8']) test(`Currency Wars ${version} only continues an approved intermediate win`, async () => {
  const r = await replay([node, nextNode, image('preparation')], { family: 'currency', currency: { ...currency, version } });
  assert.equal(r.mode, 'done');
  assert.equal(r.next, 'currency');
  assert.deepEqual(r.clicks, [[960, 822]]);
  assert.deepEqual(r.actions, [{ action: 'currency.continueNode' }]);
  for (const change of [{ pendingChoice: true }, { finalNode: true }, { finalNode: undefined },
    { version: 'unknown' }, { goalSatisfied: true }, { runMode: 'standard' }]) {
    const blocked = await replay([node, nextNode], { family: 'currency', currency: { ...currency, version, ...change } });
    assert.equal(blocked.mode, 'agent');
    assert.deepEqual(blocked.clicks, []);
  }
});

test('unknown images, missing authorization, unlit button and a different family never click', async () => {
  for (const [frames, options] of [
    [Array(4).fill(image('unknown'))], [Array(5).fill(win)], [[win, confirmation], { selectedStageId: 'b' }],
    [[win, confirmation], { plan: undefined }], [[image('calyx', 0, false)]], [[win, node]],
    [[win], { family: 'ornament' }], [[win, [confirmation, { width: 960, height: 495 }]]],
  ]) {
    const r = await replay(frames, options);
    assert.equal(r.mode, 'agent');
    assert.deepEqual(r.clicks, []);
    assert.deepEqual(r.saved, []);
  }
});

test('every confirmation rechecks scope, freshness, blockers and login, even on duplicate bytes', async () => {
  for (const change of [{ cycleId: 'another' }, { sessionId: 'other' }, { blocker: 'refill' },
    { capturedAt: 2 }, { screenVerified: false }, { auth: 'captcha' }, { auth: 'remoteLogin' }]) {
    const r = await replay([win, [win, change]]);
    assert.equal(r.mode, change.auth ? 'stop' : 'agent');
    assert.deepEqual(r.clicks, []);
  }
  const expired = await replay([win, confirmation, [confirmation, { auth: 'expired' }]]);
  assert.equal(expired.mode, 'stop');
  assert.equal(expired.view, undefined);
  assert.equal(expired.clicks.length, 1);
});

test('a slow or failed archive and an aborted operation prevent the click', async () => {
  let time = 100;
  const controller = new AbortController();
  for (const onReceipt of [() => { time += 16_000; }, () => { throw new Error('storage'); }, () => controller.abort()]) {
    const r = await replay([win, confirmation], { onReceipt, now: () => ++time, signal: controller.signal });
    assert.equal(r.mode, 'agent');
    assert.deepEqual(r.clicks, []);
  }
});

test('no second action after unexpected results, a frozen page or an unknown transition', async () => {
  for (const tail of [[node], Array(4).fill(confirmation), Array(4).fill(image('unknown'))]) {
    const r = await replay([win, confirmation, ...tail]);
    assert.equal(r.mode, 'agent');
    assert.equal(r.next, 'review');
    assert.equal(r.clicks.length, 1);
  }
});

test('an AX failure after the relic Exit still reports the one attempted click', async () => {
  const r = await replay([image('relic'), image('relic', 1)], { family: 'relic' },
    () => { throw new Error('AX unavailable'); });
  assert.equal(r.mode, 'agent');
  assert.equal(r.reason, 'AX unavailable');
  assert.deepEqual(r.clicks, [[736, 894]]);
  assert.deepEqual(r.actions, [{ action: 'daily.leaveResult' }]);
});

test('standard 4.8 battle entry waits through cut-ins without extending input authorization', async () => {
  const load = Array.from({ length: 10 }, (_, i) => image('unknown', i % 3));
  const opts = { family: 'currency', verifiedBattleEntry: true, currency: { ...currency, version: '4.8',
    runMode: 'standard', goal: { kind: 'rank', runMode: 'standard' } } };
  const r = await replay([...load, node, nextNode, image('preparation')], opts);
  assert.equal(r.stats.transitionPolls, 7);
  assert.equal(r.next, 'currency');
  assert.deepEqual(r.actions, [{ action: 'currency.continueNode' }]);
  const blocked = await replay([...load, [node, { auth: 'captcha' }]], opts);
  assert.equal(blocked.mode, 'stop');
  assert.deepEqual(blocked.clicks, []);
  assert.equal((await replay([...load, ...load.slice(1)], opts)).stats.observations, 17);
});
