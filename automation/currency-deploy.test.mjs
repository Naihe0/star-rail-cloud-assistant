import test from 'node:test';
import assert from 'node:assert/strict';
import { deployFromBench } from './currency-deploy.mjs';

const frame = { screen: 'preparation', auth: 'ready', blocker: 'none', coordinateSpace: 'tab-click',
  version:'4.8', season:'Voyage Into the Canvas', runMode:'standard', name:'飞霄', shopOpen:false,
  capturedAt: 200, width: 600, height: 300, fromBench: [32, 262], toEmptySlot: [200, 100], count: 2, capacity: 3 };
function harness(rejectIndex) {
  const events = [], delays = [], observations = [];
  const cloud = { capabilities: { async get(capability) {
    assert.equal(capability, 'cdp');
    return { async send(method, params) {
      assert.equal(method, 'Input.dispatchMouseEvent');
      events.push(params);
      if (events.length === rejectIndex) throw new Error('interrupted');
    } };
  } } };
  const game = { async getAXState(options) { observations.push(options); } };
  const options = { now: () => 250, wait: async ms => { delays.push(ms); } };
  return { events, delays, observations, drag: f => deployFromBench(cloud, game, f, options) };
}

test('one paced drag releases at the selected slot and requests a fresh formation count', async () => {
  const h = harness();
  assert.deepEqual(await h.drag(frame), { expectedCount: 3 });
  assert.equal(h.events.length, 11);
  assert.equal(h.events[1].type, 'mousePressed');
  assert.ok(h.events.slice(2, -1).every(e => e.type === 'mouseMoved' && e.button === 'left' && e.buttons === 1));
  assert.deepEqual(h.events.at(-1), { type: 'mouseReleased', x: 200, y: 100, button: 'left', buttons: 0, clickCount: 1 });
  assert.deepEqual(h.delays, [150, ...Array(8).fill(18), 90]);
  assert.deepEqual(h.observations, [{ emit: false }]);
});

test('checks screenshot evidence before input and releases on an interrupted drag', async () => {
  for (const change of [{ capturedAt: -20_000 }, { auth: 'expired' }, { count: 3 },
    { blocker: 'dialog' }, { coordinateSpace: 'resized' }, { toEmptySlot: [0, 300] }]) {
    const h = harness();
    await assert.rejects(h.drag({ ...frame, ...change }), /整备/);
    assert.equal(h.events.length, 0);
  }
  const h = harness(5);
  await assert.rejects(h.drag(frame), /interrupted/);
  assert.equal(h.events.at(-1).type, 'mouseReleased');
  assert.notEqual(h.events.at(-1).x, frame.toEmptySlot[0]);
  assert.deepEqual(h.observations, [{ emit: false }]);
});

test('deployment checks the destination before any drag, including a claimed back row with front coordinates',async()=>{
  for(const change of [{name:'真珠'},{name:'珍珠'},{name:'Pearl',row:'back'},{name:'??'},
    {name:''},{name:'飞霄',toEmptySlot:[220,181]},{name:'灵砂',version:'4.7',toEmptySlot:[220,181]},
    {shopOpen:undefined},{shopOpen:true}]) {
    const h=harness();
    await assert.rejects(h.drag({...frame,...change}),/整备/);
    assert.equal(h.events.length,0);
  }
  for(const name of ['Pearl','灵砂']){
    const h=harness();
    await h.drag({...frame,name,toEmptySlot:[220,181]});
    assert.equal(h.events.length,10);
  }
});

test('a single native gesture needs no extra pointer move and a missing reply cannot fall back to another drag',async()=>{
  for(const interrupt of [false,true]){
    const events=[];
    const game={
      drag(a,b){events.push([a,b]);if(interrupt)throw Error('lost')},
      getAXState(){events.push('verify')},
    };
    const run=()=>deployFromBench(null,game,frame,{now:()=>220});
    if(interrupt)await assert.rejects(run,/lost/);
    else assert.equal((await run()).expectedCount,3);
    assert.deepEqual(events,[[frame.fromBench,frame.toEmptySlot],'verify']);
  }
  const h=harness();
  await h.drag({...frame,dragPace:'careful'});
  assert.deepEqual(h.delays,[300,...Array(12).fill(35),180]);
});
