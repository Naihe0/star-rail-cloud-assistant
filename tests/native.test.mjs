import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChildAdapter, disconnectChild, openNativeSession, readNativeFeatures } from '../native/client.mjs';
import { createStageOperator, stageConflict } from '../native/stage.mjs';
import { createReviewVerifier, matchesDetails, matchesPreview } from '../native/review.mjs';
import { compressViewport, createTabObserver } from '../automation/tab-observer.mjs';
import { captureCurrencyEntry } from '../native/currency-prep.mjs';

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
