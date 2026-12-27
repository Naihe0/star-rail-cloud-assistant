import test from 'node:test';
import assert from 'node:assert/strict';
import records from './content/local-records.mjs';
import { checkCurrencyPlacement } from './currency-roles.mjs';
import { createCurrencyPlacementCheck } from './currency-placement.mjs';
import { decideCurrency } from './currency.mjs';

const scope={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
const check=(name,row,fields)=>checkCurrencyPlacement({...scope,name,row,...fields});

test('all 60 catalog units have an explicit row without inferring from their role',()=>{
  const entries=records.records.filter(r=>r.mode==='currency_index_voyage'&&r.kind==='lineup-character');
  assert.equal(entries.length,60);
  for (const {zh,en,fields} of entries) {
    for(const name of [zh,en].filter(Boolean)) for(const row of ['front','back']) {
      const out=check(name,row);
      const updated=zh==='灵砂';
      assert.equal(out.status,updated || fields.positions.includes(row)?'compatible':'blocked',name);
      assert.equal(out.readOnly,true);
      assert.equal(out.sourceVersion,updated?'4.8':'4.7');
    }
  }
  for(const name of ['真珠','珍珠','Pearl',' pearl ']) {
    assert.equal(check(name,'front').status,'blocked');
    assert.deepEqual(check(name,'back').positions,['back']);
  }
  assert.equal(check('灵砂','back').status,'compatible');
  assert.equal(check('灵砂','back',{version:'4.7'}).status,'blocked');
  assert.equal(check('灵砂','back',{runMode:'overclock'}).sourceVersion,'4.7');
  assert.equal(check('灵砂','back',{detailVerified:true,currentPositions:['front']}).status,'blocked');
  assert.equal(check('长夜月','back').status,'compatible');
  assert.equal(check('长夜月','front').status,'compatible');
});

test('unknown or ambiguous names require current detail; reviewed positions apply only to that check',()=>{
  for(const x of [{name:''},{row:'bench'},{name:'unlisted'},{version:'5.1'},{season:''},
    {currentPositions:['front']},{detailVerified:true,currentPositions:['front','unknown']}]) {
    assert.equal(check('Pearl','front',x).status,'review');
  }
  const verified={detailVerified:true,currentPositions:['back']};
  assert.equal(check('unlisted','back',verified).status,'compatible');
  assert.equal(check('unlisted','front',verified).status,'blocked');
  assert.equal(check('unlisted','back').status,'review');
  const entry=records.records.find(r=>r.id==='bank-u-39');
  const ambiguous=createCurrencyPlacementCheck({version:'4.7',records:[entry,
    {...entry,fields:{positions:['front']}}]});
  assert.equal(ambiguous({...scope,name:'Pearl',row:'front'}).status,'review');
});

test('an explicit position conflict or visible warning vetoes an otherwise ready board',()=>{
  const frame={...scope,goal:{kind:'rank',runMode:'standard'},screen:'preparation',
    formationReady:true,goalConditionsMet:true,pendingChoice:false,buttons:['start-battle']};
  assert.equal(decideCurrency(frame).action,'currency.startBattle');
  for(const fields of [{placementCheck:check('Pearl','front')},
    {placementCheck:check('new','back')},{placement:{warnings:[{row:'back',slot:1}]}}]){
    assert.equal(decideCurrency({...frame,...fields}).mode,'agent');
  }
});
