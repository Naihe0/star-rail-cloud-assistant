import test from 'node:test';
import assert from 'node:assert/strict';
import { adviseCurrency, compareCurrencyShop, inspectCurrencyRoster } from './currency-advisor.mjs';
import { adviseGameChoice } from './game-choices.mjs';
import { compareStrategyFrame } from './strategy-vision.mjs';

const scope = { family: 'currency', version: '4.7', season: 'Voyage Into the Canvas', runMode: 'overclock' };
const options = names => names.map((name, i) => ({ id: String(i + 1), name }));
const invest = (names, investmentGoal) => compareStrategyFrame({
  kind: 'strategy', choiceKind: 'investment', complete: true, candidates: options(names),
}, { ...scope, state: { investmentGoal } });

test('a guaranteed coin comparison ignores refresh triggers, discounts and offered items', () => {
  const cards = ['Combine Like Terms', 'The Joy of Growth', 'Small Copy+'];
  const advice = invest(cards, 'guaranteed-coins');
  assert.deepEqual(advice.preferredIds, ['3']);
  assert.deepEqual(advice.candidates.map(c => c.priority), [0, 0, 13]);
  assert.match(advice.candidates[0].reasons[0], /两个相同角色/);
  assert.match(advice.candidates[1].reasons[0], /8 级/);
  assert.deepEqual(invest(cards, 'free-refreshes').preferredIds, ['1']);
  assert.deepEqual(invest(cards, 'experience').preferredIds, ['2']);
  assert.deepEqual(invest(cards, 'staff-projectors').preferredIds, ['3']);
  const byGold = invest(['Expert Recruitment+', 'Obstinate', 'Small Copy+'], 'guaranteed-coins');
  assert.deepEqual(byGold.candidates.map(c => c.priority), [12, 6, 13]);
  assert.match(byGold.candidates[1].reasons[0], /战败.*5 点伤害/);
  assert.equal(Object.hasOwn(byGold, 'action'), false);
});

test('reads all four recorded investment offers with explicit scoped objectives', () => {
  for (const [cards, criteria] of [
    [['Combine Like Terms', 'Economies of Scale', 'The Joy of Growth'], ['free-refreshes', null, 'experience']],
    [['Role Model: Gold', 'Gift of Twin Stars', 'Expert Recruitment+'], ['role-model', 'random-emblems', 'cost-5-contracts']],
    [['Hit Where It Hurts: Gold', 'Small Copy+', 'Eidolon Ascension'], ['lucky-strike', 'guaranteed-coins', 'on-field-eidolons']],
    [['Obstinate', 'Trauma Team', 'Market Vitality'], ['immediate-coins', 'damage', 'low-cost-upgrades']],
  ]) {
    const review = invest(cards);
    assert.deepEqual(review.preferredIds, []);
    assert.ok(review.missing.length);
    assert.ok(review.candidates.every(c => c.reasons.length && c.evidence.length));
    criteria.forEach((goal, i) => {
      if (goal) assert.deepEqual(invest(cards, goal).preferredIds, [String(i + 1)]);
    });
  }
});

test('incomplete, duplicated and unknown investment cards suppress preference', () => {
  const frame = { ...scope, kind: 'investment', state: { investmentGoal: 'guaranteed-coins' } };
  for (const cards of [['Unknown', 'Small Copy+', 'Obstinate'], ['Small Copy+', 'small-copy-plus', 'Obstinate'],
    ['Small Copy+', 'Obstinate']]) {
    const advice = adviseGameChoice({ ...frame, candidates: options(cards) });
    assert.deepEqual(advice.preferredIds, []);
    assert.ok(advice.missing.length);
  }
});

test('supply screens distinguish a tie, a double fit and a conflicting character observation', () => {
  const candidates = options(['Luocha', 'Trailblazer', 'Evanescia', 'Sparxie', 'Sparkle']);
  const choose = supportingBonds => adviseGameChoice({ ...scope, kind: 'supply', candidates,
    state: { preferredBond: 'Phantasmoon Games', supportingBonds } });
  assert.deepEqual(choose().preferredIds, ['3', '4']);
  assert.deepEqual(choose(['Energy']).preferredIds, ['3']);
  assert.deepEqual(choose(['Elation']).preferredIds, ['4']);
  assert.deepEqual(choose(['Elation']).candidates.map(c => c.priority), [0, 0, 1, 2, 0]);
  assert.ok(choose(['Elation', 'Elation']).missing.length);
  candidates[0].bonds = ['Elation'];
  assert.deepEqual(choose(['Energy']).preferredIds, []);
  assert.ok(choose(['Energy']).missing[0].includes('羁绊'));
});

test('net lineup deltas gain tiers only when all other tracked active tiers survive', () => {
  const state = { preferredBond: 'AoE ATK', bondCounts: { 'AoE ATK': 2, 'Galactic Voyager': 2, 'Phantasmoon Games: Roll-Call': 3 } };
  const change = (id, aoe, voyager, moon) => ({
    id, bondDeltas: { 'AoE ATK': aoe, 'Galactic Voyager': voyager, 'Phantasmoon Games: Roll-Call': moon },
  });
  const candidates = [change('stay', 0, 0, 0), change('gain', 2, 0, 0), change('costly', 4, -1, -1)];
  const actual = adviseCurrency({ ...scope, kind: 'lineup', state, candidates });
  assert.deepEqual(actual.preferredIds, ['gain']);
  assert.deepEqual(actual.candidates.map(c => c.priority), [2, 3, 0]);
  assert.match(actual.candidates[1].reasons.join(''), /达到 4 人档.*距 6 人档还差 2 人/);
  assert.match(actual.candidates[2].reasons.join(''), /失去 2 人档.*失去 3 人档/);
  assert.ok(actual.candidates.every(c => c.evidence.length >= 3));
  assert.deepEqual(adviseCurrency({ ...scope, kind: 'lineup', state, candidates: [candidates[2]] }).preferredIds, []);
});

test('sidebars without thresholds, invalid totals and incomplete swaps require review', () => {
  const state = { preferredBond: 'Counter', bondCounts: { Counter: 3, 'Galactic Voyager': 2 } };
  for (const delta of [{ Counter: 2 }, { Counter: 1, 'Galactic Voyager': -3 },
    { Counter: 1.5, 'Galactic Voyager': 0 }, { Counter: 0, 'Galactic Voyager': 0, Combo: -1 }]) {
    const candidates = [{ id: 'stay', bondDeltas: { Counter: 0, 'Galactic Voyager': 0 } }, { id: 'unknown', bondDeltas: delta }];
    const advice = adviseCurrency({ ...scope, kind: 'lineup', state, candidates });
    assert.deepEqual(advice.preferredIds, []);
    assert.ok(advice.missing.length);
  }
  const known = adviseCurrency({ ...scope, kind: 'lineup', state: { preferredBond: 'Defender', bondCounts: { Defender: 1 } },
    candidates: [{ id: 'defender', bondDeltas: { Defender: 1 } }] });
  assert.deepEqual(known.preferredIds,['defender']);
  assert.match(known.candidates[0].reasons[0],/达到 2 人档/);
  const unknown = adviseCurrency({ ...scope, kind:'lineup', state:{preferredBond:'新羁绊',bondCounts:{新羁绊:1}},
    candidates:[{id:'unknown',bondDeltas:{新羁绊:1}}] });
  assert.deepEqual(unknown.preferredIds, []);
  assert.match(unknown.missing[0], /缺少当季完整档位/);
});

test('4.8 overclock advice stays within the verified season and known offers', () => {
  const frame = { ...scope, version: '4.8', kind: 'investment', state: { investmentGoal: 'damage' },
    candidates: options(['Obstinate', 'Trauma Team', 'Market Vitality']) };
  assert.deepEqual(adviseGameChoice(frame).preferredIds, ['2']);
  for (const change of [{ season: 'unknown' }, { runMode: 'standard' },
    { candidates: options(['unknown', 'Trauma Team', 'Market Vitality']) }]) {
    assert.deepEqual(adviseGameChoice({ ...frame, ...change }).preferredIds, []);
  }
});

test('Chinese investments distinguish unconditional and conditional returns and goal-specific advice', () => {
  const offers = ['固定理财+', '成本控制', '和平手枪祝福'];
  assert.deepEqual(invest(offers, 'experience').preferredIds, ['1']);
  assert.deepEqual(invest(offers, 'guaranteed-coins').preferredIds, ['2']);
  assert.deepEqual(invest(offers, 'off-field-strength').preferredIds, ['3']);
  assert.deepEqual(invest(['招聘资金','存款回报','榜样的力量•银'], 'free-refreshes').preferredIds, []);
  const cards = ['公司军火更新·金', '打人就打脸•金', '连击星徽'];
  assert.deepEqual(invest(cards, 'lucky-strike').preferredIds, ['2']);
  assert.deepEqual(invest(cards, 'experience').preferredIds, []);
  const frame = { ...scope, kind: 'investment', candidates: options(cards) };
  const state = { investmentGoal:'target-emblem', preferredBond:'连击' };
  assert.deepEqual(adviseCurrency({ ...frame, state }).preferredIds, []);
  assert.deepEqual(adviseCurrency({ ...frame, state:{ ...state, canEquipEmblem:true } }).preferredIds, ['3']);
});

test('Chinese shop labels keep follow-up separate from combo and recompute tiers', () => {
  const pick = adviseCurrency({ ...scope, kind:'supply', state:{ preferredBond:'连击', supportingBonds:['治疗'] },
    candidates:options(['知更鸟','白露','飞霄','星期日']) });
  assert.deepEqual(pick.candidates.map(c => c.priority), [0,2,0,1]);
  const result = adviseCurrency({ ...scope, kind:'lineup', state:{ preferredBond:'连击', bondCounts:{连击:3} },
    candidates:[{ id:'keep', bondDeltas:{连击:0} },{ id:'swap', bondDeltas:{连击:1} }] });
  assert.deepEqual(result.preferredIds,['swap']);
  assert.match(result.candidates[1].reasons[0], /达到 4 人档/);
});

test('a live guide ranks affordable members and protects reserve gold in standard play', () => {
  const guide = { id:'combo', core:['那刻夏','寒鸦'],front:['那刻夏'],back:['寒鸦','白露'] };
  const other = { id:'other', core:['飞霄'],front:['飞霄'],back:['白露'] };
  const standard = { ...scope, runMode:'standard' };
  const choice = adviseCurrency({ ...standard, kind:'guide', state:{roster:['那刻夏','白露']}, candidates:[other,guide] });
  assert.deepEqual(choice.preferredIds,['combo']);
  const shop = { ...standard, kind:'shop', candidates:[
    { id:'core',name:'寒鸦',cost:4,owned:false,upgrades:false },
    { id:'up',name:'白露',cost:2,owned:true,upgrades:true },
  ] };
  const choose = changes => adviseCurrency({ ...shop, state:{guide,gold:54,reserve:50,freeBench:1,...changes} });
  assert.deepEqual(choose().preferredIds,['core']);
  assert.deepEqual(choose({gold:52}).preferredIds,['up']);
  assert.deepEqual(choose({freeBench:0}).preferredIds,['up']);
  assert.deepEqual(choose({gold:51}).preferredIds,[]);
  assert.deepEqual(choose({guide:null}).preferredIds,[]);
});

test('the opening shop favors an immediate tier and groups only interchangeable slots', () => {
  const guide = {core:['大黑塔','寒鸦'],front:['大黑塔','灵砂','那刻夏'],back:['寒鸦','刻律德菈']};
  const state = {guide,gold:11,reserve:10,freeBench:7,openSlots:1,oneShort:['群攻']};
  const slot = (id,name,bonds) => ({id,name,bonds,cost:1,owned:false,upgrades:false});
  const healer = slot('5','灵砂',['治疗','群攻','仙舟舰队']);
  const pair = ['2','4'].map(id=>slot(id,'刻律德菈',['连击','小小巨人']));
  const pick = (candidates,opts={}) => adviseCurrency({...scope,runMode:'standard',kind:'shop',
    candidates,state:{...state,...opts}});
  assert.deepEqual(pick([...pair,healer]).preferredIds,['5']);
  assert.deepEqual(pick(pair).preferredIds,['2']);
  assert.deepEqual(pick([...pair,healer],{openSlots:0}).preferredIds,[]);
  assert.deepEqual(pick([pair[0],{...pair[1],owned:true}]).preferredIds,[]);
  assert.deepEqual(pick([pair[0],{...healer,bonds:undefined}]).preferredIds,[]);
  const star = {...pair[0],owned:true,upgrades:true};
  const anaxa = slot('3','那刻夏',['连击','奇兽花园']);
  assert.deepEqual(pick([star,anaxa],{openSlots:0}).preferredIds,['2']);
});

test('front-only DPS gear excludes Sunday and a back-line carry, even when starred or tracked', () => {
  const equip = { ...scope, kind:'equipment', state:{item:'高周波电锯', guideTarget:'星期日'}, candidates:[
    { id:'support',name:'星期日',position:'front',freeSlots:2,stars:3,recommended:true },
    { id:'front',name:'那刻夏',role:'damage',position:'front',freeSlots:1,recommended:true },
    { id:'back',name:'镜流',role:'damage',position:'back',freeSlots:2,damageRank:1 },
  ] };
  const r = adviseGameChoice(equip);
  assert.deepEqual(r.preferredIds, ['front']);
  assert.equal(r.candidates[0].priority, 0);
  assert.equal(r.candidates[2].priority, 0);
  assert.equal('action' in r, false);
  const run = state => adviseCurrency({ ...equip, state });
  assert.deepEqual(run({item:'火力风暴潮·特权',guideTarget:'镜流'}).preferredIds,['back']);
  assert.deepEqual(run({item:'火力风暴潮·特权'}).preferredIds,[]);
  assert.deepEqual(run({item:'未知'}).preferredIds,[]);
  assert.deepEqual(adviseCurrency({ ...equip, runMode:'standard' }).preferredIds, []);
  assert.deepEqual(adviseCurrency({ ...equip, kind:'plot-armor', state:{item:'天选幸运儿',guideTarget:'那刻夏',
    compatibleVerified:true,compatibleCharacters:['星期日','那刻夏']} }).preferredIds,['front']);
});

const standard = { ...scope, runMode:'standard' };
const team = { core:['大黑塔','寒鸦'],front:['大黑塔','阿格莱雅','缇宝'],back:['寒鸦','星期日'] };

test('standard supply, team and shop use the current mode, including the net gain of a 6th combo unit', () => {
  const state = {preferredBond:'连击',supportingBonds:['奇兽花园']};
  const supply = adviseCurrency({...standard,kind:'supply',state,candidates:options(['阿格莱雅','大黑塔'])});
  assert.deepEqual(supply.preferredIds,['1']);
  assert.equal(supply.candidates[0].priority,2);
  const lineup = adviseCurrency({...standard,kind:'lineup',state:{...state,bondCounts:{连击:5,奇兽花园:1}},
    candidates:[{id:'add',bondDeltas:{连击:1,奇兽花园:1}},{id:'same',bondDeltas:{连击:0,奇兽花园:1}}]});
  assert.deepEqual(lineup.preferredIds,['add']);
  assert.match(lineup.candidates[0].reasons.join(' '),/达到 6 人档/);
  assert.match(lineup.candidates[0].reasons.join(' '),/距 3 人档还差 1 人/);
  assert.doesNotMatch(lineup.candidates[0].reasons.join(' '),/达到 2 人档/);
});

test('a must-win shop distinguishes an upgrade now from an unaffordable second copy',()=>{
  const cards=['知更鸟','真珠','风堇','云璃','符玄'];
  const guide={front:['飞霄'],back:['真珠','风堇','知更鸟'],core:['飞霄','风堇']};
  const state={guide,reserve:0,freeBench:1,owned:['飞霄','真珠','风堇'],
    starReady:[],chasing:['风堇'],powerNow:{field:['飞霄','真珠','风堇'],twoAway:['风堇']}};
  const opts={...standard,version:'4.8'};
  const offers=cards.map((name,i)=>({id:'s'+(i+1),name,cost:[2,1,4,2,3][i]}));
  const shop={coins:8,complete:true,refreshCost:2,freeRefresh:false,unresolved:[],offers};
  const view={kind:'preparation',family:'currency',shopOpen:true};
  const compare=(change={},board={})=>compareCurrencyShop({...view,shop:{...shop,...board}},
    {...opts,state:{...state,...change}});
  assert.deepEqual(compare({powerNow:undefined}).preferredIds,['s3']);
  const r=compare();
  assert.equal(r.noPurchase,true);
  assert.deepEqual(r.preferredIds,[]);
  assert.equal(r.candidates[2].impact,'bench');
  assert.match(r.candidates[2].reasons.join(' '),/4 金.*6 金/);
  assert.match(compare({},{freeRefresh:true}).candidates[2].reasons.join(' '),/4 金.*4 金/);
  assert.deepEqual(compare({starReady:['真珠']}).preferredIds,['s2']);
  assert.deepEqual(compare({powerNow:{field:state.owned,deploy:['知更鸟']}}).preferredIds,['s1']);
  const alternate={front:['飞霄'],back:['真珠'],core:['飞霄']};
  assert.equal(compare({guide:alternate}).noPurchase,true);
  assert.match(compare({guide:alternate}).candidates[2].reasons.join(' '),/临场调整.*4 金.*6 金/);
  assert.deepEqual(compare({guide:alternate,starReady:['风堇'],powerNow:{field:state.owned}}).preferredIds,['s3']);
  assert.ok(compare({guide:alternate,powerNow:undefined}).missing.length);
  const paired={offers:offers.map((v,i)=>i===3?{...offers[2],id:'s4'}:v)};
  const pair=compare({},paired);
  assert.deepEqual(pair.preferredIds,['s3']);
  assert.deepEqual(pair.candidates[2].pair,{otherId:'s4',cost:8});
  assert.equal(compare({reserve:1},paired).noPurchase,true);
  assert.equal(compare({freeBench:0},paired).noPurchase,true);
  for(const change of [{powerNow:true},{powerNow:{field:['未持有']}},
    {powerNow:{field:['飞霄'],deploy:['飞霄']}},{powerNow:{field:[],twoAway:['真珠']}},
    {starReady:['风堇']},{powerNow:{field:state.owned,twoAway:'风堇'}}]) {
    const invalid=compare(change);
    assert.deepEqual(invalid.preferredIds,[]);
    assert.ok(invalid.missing.length);
  }
});

test('shop scores only a complete frame and respects per-run stop and chase targets', () => {
  const offers = ['大黑塔','星期日','缇宝','阿格莱雅','阿格莱雅'].map((name,i) =>
    ({id:'s'+(i+1),name,cost:[2,2,4,5,5][i]}));
  const view = {kind:'preparation',family:'currency',shopOpen:true,shop:{complete:true,offers,unresolved:[]}};
  const state = {guide:team,gold:55,reserve:50,freeBench:1,owned:offers.slice(0,4).map(o=>o.name),
    finished:['大黑塔','星期日','缇宝'],starReady:[],chasing:['阿格莱雅']};
  const choose = (overrides={},frame={}) => compareCurrencyShop({...view,...frame},{...standard,state:{...state,...overrides}});
  assert.deepEqual(choose().preferredIds,['s4']);
  const frameCoins = coins => ({ shop: { ...view.shop, coins } });
  assert.deepEqual(choose({gold:undefined},frameCoins(55)).preferredIds,['s4']);
  assert.equal(choose({gold:undefined},frameCoins(54)).noPurchase,true);
  assert.match(choose({},frameCoins(54)).missing[0],/金币/);
  assert.match(choose({},frameCoins(null)).missing[0],/金币/);
  assert.equal(choose({starReady:['阿格莱雅']}).candidates[3].priority,12);
  assert.equal(choose({gold:54}).noPurchase,true);
  assert.deepEqual(choose({gold:54}).missing,[]);
  assert.deepEqual(choose({freeBench:0}).preferredIds,[]);
  assert.deepEqual(choose({freeBench:0,starReady:['阿格莱雅']}).preferredIds,['s4']);
  for (const invalid of [choose({finished:['阿格莱雅']}),choose({starReady:['缇宝']}),
    choose({owned:undefined}),choose({},{shopOpen:false}),
    choose({},{shop:{...view.shop,complete:false}}),choose({},{shop:{...view.shop,unresolved:['s1']}}),
    choose({},{shop:{...view.shop,offers:[...offers].reverse()}})]) {
    assert.deepEqual(invalid.preferredIds,[]);
    assert.ok(invalid.missing.length);
    assert.equal(invalid.noPurchase,undefined);
  }
});

test('equipment accounts for an effective breakpoint, consecutive results, slots and actual role', () => {
  const build = {name:'缇宝',source:'owned',position:'front',verified:true,eidolon:1,requiredEidolon:1};
  const candidates = [
    {id:'full',name:'大黑塔',position:'front',freeSlots:0,damageRank:1,recommended:true},
    {id:'fit',name:'阿格莱雅',position:'front',freeSlots:2,recommended:true},
    {id:'observed',name:'缇宝',role:'damage',position:'front',freeSlots:1,damageRank:2,previousDamageRank:2},
    {id:'support',name:'星期日',position:'back',freeSlots:1,recommended:true,damageRank:1},
  ];
  const score = builds => adviseCurrency({...standard,kind:'equipment',candidates,
    state:{item:'火力风暴潮',positions:['front','back'],purpose:'damage',effectVerified:true,builds}});
  assert.deepEqual(score([build]).candidates.map(x=>x.priority),[0,4,7,0]);
  assert.deepEqual(score([build]).preferredIds,['observed']);
  for(const patch of [{verified:false},{source:'trial'},{position:'back'},{eidolon:0},{requiredEidolon:undefined},
    {eidolon:7},{requiredEidolon:0},{eidolon:'1'}]) assert.deepEqual(score([{...build,...patch}]).preferredIds,[]);
  assert.deepEqual(score([build,build]).preferredIds,[]);
  assert.deepEqual(score([{...build,source:'mapped',eidolon:0,traceLevel:10,trialTraceLevel:8}]).preferredIds,['observed']);
  assert.deepEqual(score([{...build,source:'mapped',eidolon:0,traceLevel:8,trialTraceLevel:8}]).preferredIds,[]);
  assert.deepEqual(score().candidates.map(x=>x.priority),[0,4,5,0]);
});

test('status overlap and disabling energy require specific checks', () => {
  const pick = (state,option={},kind='equipment') => adviseCurrency({...standard,kind,
    state:{item:'行星钻地弹',positions:['front','back'],purpose:'damage',effectVerified:true,guideTarget:'大黑塔',...state},
    candidates:[{id:'main',name:'大黑塔',position:'front',freeSlots:1,...option}]});
  assert.deepEqual(pick({activeStatuses:['虚弱']}).preferredIds,['main']);
  assert.deepEqual(pick({activeStatuses:[]}).preferredIds,['main']);
  assert.deepEqual(pick({activeStatuses:['脆弱'],statusStacksVerified:true}).preferredIds,['main']);
  assert.match(pick({activeStatuses:['脆弱']}).missing[0],/「脆弱」/);
  assert.deepEqual(pick({}).preferredIds,[]);
  const plot={item:'枯海行者',compatibleVerified:true,compatibleCharacters:['大黑塔']};
  assert.deepEqual(pick(plot,{needsEnergy:true},'plot-armor').preferredIds,[]);
  assert.deepEqual(pick(plot,{},'plot-armor').preferredIds,[]);
  assert.deepEqual(pick(plot,{needsEnergy:false},'plot-armor').preferredIds,['main']);
});

test('a successful drag and shared bonds do not replace a verified plot armor list',()=>{
  const pick=(state={},extra={})=>adviseCurrency({...standard,kind:'plot-armor',
    state:{item:'当前测试光环',purpose:'tempo',effectVerified:true,positions:['front','back'],
      guideTarget:'昔涟',...state},
    candidates:[{id:'cyrene',name:'昔涟',position:'front',role:'support',...extra},
      {id:'castorice',name:'遐蝶',position:'back',role:'damage'}]});
  const full={compatibleCharacters:['遐蝶'],compatibleVerified:true};
  assert.match(pick().missing[0],/Compatible Character/);
  for(const state of [{...full,compatibleVerified:false},{...full,compatibleCharacters:[]},
    {...full,compatibleCharacters:['遐蝶',' 遐蝶 ']}])assert.deepEqual(pick(state).preferredIds,[]);
  assert.deepEqual(pick(full,{recommended:true}).preferredIds,[]);
  assert.deepEqual(pick(full).preferredIds,['castorice']);
  assert.equal(pick(full).candidates[0].priority,0);
  assert.deepEqual(pick({...full,compatibleCharacters:['镜流']}).preferredIds,[]);
});

test('wrong versions, modes, repeated IDs and malformed data never produce an input', () => {
  const frame = { ...scope, kind: 'supply', candidates: options(['Sparkle', 'Sparxie']), state: { preferredBond: 'Elation' } };
  for (const item of [null, { ...frame, version: '4.9' }, { ...frame, runMode: 'unknown' },
    { ...frame, family: 'divergent' }, { ...frame, season: undefined }, { ...frame, candidates: [null] },
    { ...frame, candidates: [frame.candidates[0], frame.candidates[0]] }]) {
    const advice = adviseCurrency(item);
    assert.deepEqual(advice.preferredIds, []);
    assert.ok(advice.missing.length);
    assert.equal(Object.hasOwn(advice, 'action'), false);
  }
});

test('private roster projects only the requested form, checks six stats and keeps trial separate', () => {
  const base={hp:5010,atk:1500,def:1100,spd:168,cr:14.2,cd:77};
  const name='银狼 LV.999';
  const unit={name,...base,eidolon:2,level:80,uid:'private',imgs:['private'],skillsList:['private'],
    cone:{name:'示例',rank:2,level:80,extra:'private'},gear:[{details:'private'}]};
  const roster={characters:[unit,{name:'银狼',eidolon:6}],version:'4.7',observed:'2026-01-23'};
  const live={name:'银狼LV.999',source:'mapped',position:'front',verified:true,eidolon:2,requiredEidolon:2,base};
  const opts={version:'4.7',accountVerified:true,names:[name],current:[live]};
  const out=inspectCurrencyRoster(roster,opts);
  assert.equal(out.builds.length,1);
  assert.equal(out.characters[0].gearCount,1);
  assert.equal(out.characters[0].cone.rank,2);
  assert.equal(JSON.stringify(out).includes('private'),false);
  assert.deepEqual(out.missing,[]);
  for (const change of [{accountVerified:false},{version:'4.8'},{names:[name,live.name]},
    {names:new Array(1)},{current:[]},{current:[live,live]},{current:[{...live,source:'trial'}]},
    {current:[{...live,base:{...base,cr:19}}]},{current:[{...live,eidolon:6}]},{current:[{...live,verified:false}]}]) {
    assert.deepEqual(inspectCurrencyRoster(roster,{...opts,...change}).builds,[]);
  }
  assert.deepEqual(inspectCurrencyRoster({...roster,characters:[unit,unit]},opts).builds,[]);
  assert.deepEqual(inspectCurrencyRoster(roster,{...opts,current:[{...live,source:'trial'}]}).characters,[{name,source:'trial'}]);
});

test('a sold-out slot has no price, and an unresolved or overlapping slot prevents advice', () => {
  const view={family:'currency',kind:'preparation',shopOpen:true};
  const state={guide:team,gold:14,reserve:10,owned:[],freeBench:1,starReady:[]};
  const frame={...standard,state};
  const shop={complete:true,offers:[{id:'s2',name:'大黑塔',cost:2}],soldOut:['s1','s3','s4','s5'],unresolved:[]};
  assert.deepEqual(compareCurrencyShop({...view,shop},frame).preferredIds,['s2']);
  for (const soldOut of [['s2','s3','s4','s5'],['s1','s1','s3','s4'],['s1','s3','s4','s6'],new Array(4)]) {
    assert.ok(compareCurrencyShop({...view,shop:{...shop,soldOut}},frame).missing.length);
  }
  assert.equal(compareCurrencyShop({...view,shop:{...shop,offers:[],soldOut:['s1','s2','s3','s4','s5']}},frame).noPurchase,true);
});

test('assign support gear to eligible ally skills and keep back-line weapons off front units', () => {
  const state={item:'信心注入器',effectVerified:true,purpose:'support',positions:['front','back']};
  const candidates=[
    {id:'d',name:'大黑塔',position:'front',recommended:true,freeSlots:2},
    {id:'s',name:'星期日',position:'back',recommended:true,freeSlots:1}];
  const run = (a,b) => adviseCurrency({...standard,kind:'equipment',state:{...state,...a},candidates:b??candidates});
  assert.deepEqual(run({guideTarget:'大黑塔'}).preferredIds,['s']);
  assert.deepEqual(run({},[candidates[0],{...candidates[1],targetsAlly:false}]).preferredIds,[]);
  assert.deepEqual(run({item:'天基轨道炮',purpose:'damage'}).preferredIds,[]);
  assert.deepEqual(run({item:'绝对热量',purpose:'sustain'},[candidates[0],
    {id:'h',name:'风堇',role:'sustain',position:'back',recommended:true,freeSlots:2}]).preferredIds,['h']);
});

test('exact team sizes, confirmed bonuses and tier loss use different rules', () => {
  const build={name:'风堇',source:'mapped',position:'back',verified:true,eidolon:2,requiredEidolon:2};
  const state={preferredBond:'治疗',bondCounts:{少女乐队:1,治疗:1},builds:[build]};
  const candidates=[
    {id:'drop',name:'风堇',position:'back',bondDeltas:{少女乐队:1,治疗:1}},
    {id:'keep',name:'白露',position:'back',bondDeltas:{少女乐队:0,治疗:1}},
    {id:'best',name:'风堇',position:'back',bondDeltas:{少女乐队:0,治疗:1}}];
  const compare=state=>adviseCurrency({...standard,kind:'lineup',state,candidates});
  assert.deepEqual(compare(state).preferredIds,['best']);
  assert.equal(compare(state).candidates[0].priority,0);
  assert.match(compare(state).candidates[0].reasons.join(' '),/失去 1 人档/);
  assert.deepEqual(compare({...state,builds:[]}).preferredIds,['keep','best']);
  const guides=[{id:'a',core:['风堇'],front:[],back:['风堇']},{id:'b',core:['白露'],front:[],back:['白露']}];
  assert.deepEqual(adviseCurrency({...standard,kind:'guide',state:{roster:['风堇','白露'],builds:[build]},candidates:guides}).preferredIds,['a']);
});

test('4.8 standard investments use verified names and explicit objectives only', () => {
  const request = { ...scope, version: '4.8', runMode: 'standard', kind: 'investment',
    candidates: options(['All-Out Arms', 'Renegotiation: Gold', 'Delayed Returns']),
    state: { investmentGoal: 'delayed-damage' } };
  assert.deepEqual(adviseGameChoice(request).preferredIds, ['3']);
  for (const change of [{ version: '4.7' }, { season: 'unknown' }, { state: {} },
    { candidates: options(['unknown', 'All-Out Arms', 'Delayed Returns']) },
    { candidates: options(['All-Out Arms', 'All-Out Arms', 'Delayed Returns']) }]) {
    assert.deepEqual(adviseGameChoice({ ...request, ...change }).preferredIds, []);
  }
});

test('standard rank investment offers are identified by name independently of card position', () => {
  for (const [cards, investmentGoal, preferred] of [
    [['Complimentary Upgrade', 'Sucker Punch', 'Grassroots Contribution'], 'wave-vulnerability', '2'],
    [['Role Model: Gold', '4-Cost Promotion', 'Lucky Star Blessing'], 'role-model', '1'],
  ]) {
    const advice = adviseCurrency({ ...scope, version: '4.8', runMode: 'standard', kind: 'investment',
      candidates: options(cards), state: { investmentGoal } });
    assert.deepEqual(advice.preferredIds, [preferred]);
    assert.equal(Object.hasOwn(advice, 'action'), false);
  }
});
