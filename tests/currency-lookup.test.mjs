import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCurrencyIndex,currencyIndexFile} from '../automation/currency-index.mjs';

const cli=fileURLToPath(new URL('../tools/currency-lookup.mjs',import.meta.url));
test('the offline checkout can read older plugin homes without running setup or writing observations',async t=>{
  const home=await mkdtemp(join(tmpdir(),'rail-offline-'));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{windowsHide:true,encoding:'utf8',
    cwd:home,env:{...process.env,STAR_RAIL_ASSISTANT_HOME:home}});
  for(const args of [['4.7','standard','角色/灵砂'],['4.8','overclock','装备/轮滑鞋'],
      ['4.8','standard','未定义/轮滑鞋'],['4.8','standard','角色/123456'],
      ['4.8','standard','角色/../data'],['4.8','standard']]){
    const invalid=run(...args);
    assert.equal(invalid.status,1);
    assert.match(invalid.stderr,/用法/);
    assert.doesNotMatch(invalid.stderr,/123456/);
    assert.equal(invalid.stdout,'');
  }
  const lookup=()=>run('4.8','standard','消耗品/投影测试','角色/测试队员','商店/一鼓作气','词缀/一鼓作气');
  const first=lookup();
  assert.equal(first.status,0,first.stderr);
  assert.equal(JSON.parse(first.stdout)[0],null);
  assert.deepEqual(await readdir(home),[]);
  const file=currencyIndexFile(undefined,home,'4.8'),q=createCurrencyIndex(file,'4.8');
  const scope={version:'4.8',runMode:'standard',season:'Voyage Into the Canvas',confirmed:true};
  await q({...scope,op:'record',entries:[{kind:'lineup-character',name:'测试队员',source:'data-bank',fields:{shopCost:3}}]});
  await q({...scope,op:'recordEffects',entries:[{kind:'consumable',name:'投影测试',effect:'获得角色复制。'},
    {kind:'node-rule',name:'一鼓作气',effect:'敌人先动。'}]});
  const snapshot=async()=>Promise.all([file,file.replace('.json','.effects.json')].map(f=>readFile(f,'utf8')));
  const before=await snapshot(),result=lookup();
  assert.equal(result.status,0,result.stderr);
  const rows=JSON.parse(result.stdout);
  assert.equal(rows[0].effect,'获得角色复制。');
  assert.equal(rows[1].shopCost,3);
  assert.match(rows[2].effect,/我方|前台/);
  assert.equal(rows[3].effect,'敌人先动。');
  assert.deepEqual(await snapshot(),before);
  assert.deepEqual(await readdir(home),['currency']);
});
