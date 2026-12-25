import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,readdir,unlink,rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCurrencyMemory } from './currency-memory.mjs';
import { currencyBudget } from './currency-coins.mjs';
import { reviewCurrencyTurn } from './currency-prep.mjs';

const scope={sessionId:'private-alias',runId:'first-run',version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
const interest={maxInterest:10,coinsPerInterest:10};
const facts={...scope,op:'save',interest,verified:true,investments:['Interest Rate Increase'],
  guide:'四召唤',tracking:['遐蝶'],targets:['长夜月'],privateScreen:'never-serialize'};

test('current tier and investment cap are distinct, and a final battle has no need to save',()=>{
  const estimate=(coins,finalNode)=>currencyBudget({...interest,coins,finalNode});
  const boss=estimate(62);
  assert.equal(boss.interest,6);
  assert.equal(boss.principal,60);
  assert.equal(boss.interestCap,100);
  assert.equal(boss.spendWithoutLoss,2);
  assert.equal(boss.choices.at(-1).lostInterest,1);
  assert.equal(estimate(96).untilNext,4);
  assert.equal(estimate(115).spendWithoutLoss,15);
  assert.equal(estimate(62,true).spendWithoutLoss,62);
  assert.equal(currencyBudget({...interest,maxInterest:5,coins:62}).spendWithoutLoss,12);
  assert.throws(()=>currencyBudget({coins:62}));
  const turn=reviewCurrencyTurn({before:{shopOpen:true,shop:{coins:62}},review:{terms:interest,node:'boss'}});
  assert.equal(turn.budget.interest,6);
  assert.equal(turn.surplus,2);
});

test('record a verified opening strategy before the interest terms become visible',async()=>{
  const run=createCurrencyMemory(null);
  await assert.rejects(run({...scope,op:'save',verified:true,interest:null}));
  const opening={...scope,op:'save',verified:true,tradeStrategy:'商店规则改变',effects:['免费刷新一次'],interest:null};
  const r=await run(opening);
  assert.equal(r.interest,null);
  assert.equal(r.tradeStrategy,opening.tradeStrategy);
  assert.equal((await run({...scope,coins:62})).budget,undefined);
  const updated=await run({...opening,interest,coins:62});
  assert.equal(updated.budget.spendWithoutLoss,2);
  assert.deepEqual(updated.effects,opening.effects);
});

test('a saved run survives reload and never supplies facts for another save, user, mode or season',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'rail-currency-'));
  const runs=join(dir,'runs');
  try {
    const first=createCurrencyMemory(dir);
    await assert.rejects(first({...facts,verified:false}));
    assert.equal((await first(scope)).status,'missing');
    await first({...facts,tradeStrategy:'首轮合成返还',effects:['每位面一次']});
    const again=createCurrencyMemory(dir);
    const r=await again({...scope,coins:62});
    assert.equal(r.budget.interest,6);
    assert.equal(r.tradeStrategy,'首轮合成返还');
    assert.deepEqual(r.effects,['每位面一次']);
    assert.deepEqual(r.tracking,['遐蝶']);
    r.tracking.pop();
    assert.deepEqual((await again(scope)).tracking,['遐蝶']);
    for(const change of [{runId:'new'},{sessionId:'separate'},{runMode:'overclock'},{version:'4.7'}]){
      assert.equal((await again({...scope,...change})).status,'missing');
    }
    const [file]=await readdir(runs);
    assert.doesNotMatch((await readFile(join(runs,file),'utf8'))+file,/private-alias|never-serialize|first-run/);
    await again({...facts,tracking:[]});
    assert.equal((await again(scope)).tradeStrategy,undefined);
    assert.deepEqual((await createCurrencyMemory(dir)(scope)).tracking,[]);
  } finally {
    for(const file of await readdir(runs))await unlink(join(runs,file));
    await rmdir(runs);
    await rmdir(dir);
  }
});
