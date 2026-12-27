import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyActions, decideCurrency, isCurrencyIntermission, isCurrencyOutcome } from './currency.mjs';

test('post-win destination hints never become results or actionable prompts',()=>{
  for(const page of [{kind:'bossPreview'},{kind:'planeTransition'},
    {kind:'choice',choiceKind:'hacker',readOnly:true},
    {kind:'choice',choiceKind:'duet',readOnly:true},
    {kind:'choice',choiceKind:'black-market',readOnly:true}]){
    const v={...page,family:'currency'};
    assert.equal(isCurrencyIntermission(v),true);
    assert.equal(isCurrencyOutcome(v),false);
    assert.equal(isCurrencyIntermission({...v,assist:{readOnly:true}}),false);
    assert.equal(isCurrencyIntermission({...v,family:'other'}),false);
  }
  for(const page of [{kind:'choice',choiceKind:'hacker'},{kind:'battleResult'},
    {kind:'choice',choiceKind:'duet'},
    {kind:'choice',choiceKind:'black-market'},{kind:'currencyResult'},{kind:'choice',readOnly:true}])
    assert.equal(isCurrencyIntermission({...page,family:'currency'}),false);
});

const current = { version: '4.7', season: 'Voyage Into the Canvas' };
const playing = { ...current, goal: { kind: 'rank', runMode: 'standard' }, runMode: 'standard' };
const resume = {
  ...playing, screen: 'mode-select', buttons: ['resume'], savedNode: '2-1', savedMode: 'standard',
};
const prepared = {
  ...playing, screen: 'preparation', buttons: ['start-battle'],
  formationReady: true, pendingChoice: false, goalConditionsMet: true,
};
const claim = {
  ...current, screen: 'rewards', buttons: ['claim'],
  goal: { kind: 'season', rewardPage: 'bond', rewardIds: ['level-10', 'plot-armor'] },
  claim: { page: 'bond', ids: ['level-10', 'plot-armor'], claimable: true, free: true },
};

function expectAgent(frame) {
  assert.equal(decideCurrency(frame).mode, 'agent');
}

test('4.8 Voyage requires the existing save, ready formation and exact free claim', () => {
  const current = frame => ({ ...frame, version: '4.8' });
  assert.equal(decideCurrency(current(resume)).action, 'currency.resume');
  assert.equal(decideCurrency(current(prepared)).action, 'currency.startBattle');
  assert.equal(decideCurrency(current(claim)).action, 'currency.claim');
  expectAgent(current({ ...resume, savedMode: 'overclock' }));
  expectAgent(current({ ...resume, season: 'unknown' }));
  expectAgent(current({ ...prepared, pendingChoice: true }));
  expectAgent(current({ ...claim, claim: { ...claim.claim, free: false } }));
});

test('only resume a visible matching save in the chosen mode', () => {
  assert.equal(decideCurrency(resume).action, 'currency.resume');
  for (const override of [
    { savedNode: '' }, { savedMode: 'overclock' }, { buttons: ['new-run'] },
    { goal: { kind: 'rank' } }, { version: '4.9' }, { season: 'Different Season' },
    { goal: { kind: 'rank', runMode: 'overclock' }, runMode: 'overclock', savedMode: 'overclock' },
  ]) expectAgent({ ...resume, ...override });
  assert.equal(decideCurrency({
    ...resume, goal: { kind: 'weekly', runMode: 'overclock' }, runMode: 'overclock', savedMode: 'overclock',
  }).action, 'currency.resume');
});

test('battle starts only with final formation and objective checks', () => {
  assert.equal(decideCurrency(prepared).action, 'currency.startBattle');
  for (const override of [
    { formationReady: false }, { goalConditionsMet: false }, { pendingChoice: undefined },
    { pendingChoice: true }, { buttons: ['shop'] },
  ]) expectAgent({ ...prepared, ...override });
  const battle = { ...playing, screen: 'battle', autoBattle: true };
  assert.deepEqual(decideCurrency(battle).params, { milliseconds: 3000 });
  expectAgent({ ...battle, autoBattle: false });
});

test('read the node result and control together before continuing or settling', () => {
  const result = { ...playing, screen: 'node-result', victory: true, buttons: ['continue-node', 'settle'] };
  assert.equal(decideCurrency({ ...result, finalNode: false }).action, 'currency.continueNode');
  assert.equal(decideCurrency({ ...result, finalNode: true }).action, 'currency.settleRun');
  expectAgent(result);
  expectAgent({ ...result, finalNode: false, victory: false });
  expectAgent({ ...result, finalNode: true, buttons: ['continue-node'] });
  const final = { ...playing, screen: 'run-result', buttons: ['return-to-hub'] };
  expectAgent(final);
  assert.equal(decideCurrency({ ...final, resultRecorded: true }).action, 'currency.returnToHub');
});

test('matching free reward rows may be claimed together and actual award is checked by agent', () => {
  const step = decideCurrency(claim);
  assert.equal(step.action, 'currency.claim');
  assert.deepEqual(step.params.rewardIds, ['level-10', 'plot-armor']);
  for (const override of [
    { page: 'weekly' }, { ids: ['level-10', 'other'] }, { ids: [] }, { free: false }, { claimable: false },
  ]) expectAgent({ ...claim, claim: { ...claim.claim, ...override } });
  expectAgent({ ...claim, goal: { ...claim.goal, kind: 'weekly' } });
  expectAgent({ ...claim, screen: 'reward-receipt', goalSatisfied: true });
});

test('unrecognized and decision screens yield control; a completed goal stops', () => {
  for (const screen of ['shop', 'upgrade', 'route', 'plot-armor', 'team', 'unknown']) {
    expectAgent({ ...prepared, screen });
  }
  expectAgent(undefined);
  assert.equal(decideCurrency({ ...resume, goalSatisfied: true }).mode, 'done');
  assert.equal(new Set(currencyActions).size, currencyActions.length);
});
