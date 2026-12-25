import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { lookupContent } from './content/catalog.mjs';
import { resolveObservationEvidence } from './content/local-records.mjs';
import wiki from './content/wiki.json' with { type: 'json' };
import rules from './content/gameplay-rules.json' with { type: 'json' };
import { adviseGameChoice } from './game-choices.mjs';

const du = { mode: 'arcadian_chronicles', version: '4.7' };
const cw = { ...du, mode: 'currency_overclock_voyage' };

test('a Currency Wars investment and its similarly named item keep independent effects', () => {
  assert.equal(lookupContent('连击星徽', cw), null);
  const offer = lookupContent('连击星徽', { ...cw, kind:'investment' });
  const gear = lookupContent('连击星徽', { ...cw, kind:'currency-equipment' });
  assert.equal(offer.fields.grantCharacter, '那刻夏');
  assert.equal(gear.fields.grantCharacter, undefined);
  assert.equal(gear.fields.comboTurnDamagePercent, 50);
  assert.equal(lookupContent('打人就打脸•金', cw).id, lookupContent('打人就打脸·金', cw).id);
  assert.equal(lookupContent('连击星徽', { ...du, kind:'investment' }), null);
});

test('wiki entry IDs connect Chinese and English without merging alternate characters or modes', () => {
  const wolf = lookupContent('银狼LV.999', du);
  assert.equal(wolf.id, '4997');
  assert.deepEqual(wolf, lookupContent('Silver Wolf Lv.999', du));
  assert.deepEqual([wolf.fields.path, wolf.fields.combatType, wolf.fields.stars], ['Elation', 'Imaginary', 5]);
  assert.equal(wolf.fields.summonInputCost, 0);
  assert.equal(wolf.fields.normalEnemyDefeatCost, 1);
  assert.equal(lookupContent('Silver Wolf', du), null);
  assert.equal(lookupContent('4997', { ...du, kind: 'investment' }), null);
  assert.equal(lookupContent('4997', { ...du, version: '4.8' }), null);
  assert.equal(lookupContent('4997', cw), null);
  assert.equal(lookupContent('Counter', du), null);
  assert.deepEqual(lookupContent('Counter', cw).fields.thresholds, [2, 4, 6]);
});

test('a current in-game value can override a wiki value with both readings preserved', () => {
  const leather = lookupContent('Antique Leather', du);
  assert.deepEqual(leather.differences.affectedItems, { wiki: 'curios', inGame: 'blessings' });
  assert.equal(leather.fields.affectedItems, 'blessings');
  assert.match(leather.fieldSources.affectedItems[0], /gameplay-rules\.json#/);
  assert.match(leather.wikiSource, /10276\?/);
  const cog = lookupContent('9967', du);
  assert.deepEqual(cog.differences.fragmentLoss, { wiki: 'all', inGame: 750 });
  const snow = lookupContent('10274', du);
  assert.deepEqual([snow.fields.obtainCost, snow.fields.discardGain], [200, 500]);
  assert.ok(snow.fieldSources.obtainCost.includes(snow.wikiSource));
  assert.ok(snow.fieldSources.obtainCost.some(item => item.includes('gameplay-rules.json#')));
});

test('free-leave advice for Collab Product requires the observed option semantics', () => {
  const gold = lookupContent('联名产品', du);
  assert.equal(gold.fields.landmark, 'goldEvent');
  const candidates = gold.fields.offersSeen.map((item, i) => ({ id: String(i), ...item }));
  const frame = { version: '4.7', family: 'divergent', expansion: du.mode, kind: 'event',
    state: { eventName: gold.en, avoidPulls: true }, candidates };
  assert.deepEqual(adviseGameChoice(frame).preferredIds, ['2']);
  assert.deepEqual(adviseGameChoice({ ...frame, state: { eventName: gold.zh } }).preferredIds, []);
  assert.deepEqual(adviseGameChoice({ ...frame, candidates: [candidates[0], { ...candidates[2], cost: 50 }] }).preferredIds, []);
  assert.equal(adviseGameChoice({ ...frame, candidates: [candidates[0], candidates[1]] }).preferredIds.length, 0);
  assert.equal(adviseGameChoice({ ...frame, candidates: [candidates[2]] }).preferredIds.length, 0);
  assert.equal(Object.hasOwn(adviseGameChoice(frame), 'action'), false);
});

test('a route shows the current Cogwheel loss rule only above the entry threshold', () => {
  const frame = { version: '4.7', family: 'divergent', expansion: du.mode, kind: 'route',
    candidates: [{ id: 'selected', domain: 'wealth' }] };
  const state = { preferredDomain: 'wealth', curios: ['Rubert Empire Mechanical Cogwheel'] };
  const read = balance => adviseGameChoice({ ...frame, state: { ...state, fragments: balance } });
  assert.ok(read(701).candidates[0].reasons.some(reason => reason.includes('扣 750')));
  assert.ok(read(700).candidates[0].reasons.every(reason => !reason.includes('扣 750')));
  assert.ok(read(751).candidates[0].reasons.some(reason => reason.includes('当前余额 751 已超过')));
  assert.deepEqual(read(701).preferredIds, ['selected']);
  const info = lookupContent('财富', du);
  assert.equal(info.fields.chestsContain, 'cosmic-fragments');
  assert.equal(info.fields.documentedLevel, 1);
  assert.ok(info.fieldSources.chestsContain[0].includes('gameplay-rules.json#'));
  const chest = lookupContent(info.fields.observedChestId, du);
  assert.equal(chest.fields.interactionPrompt, 'Precious Treasure');
  assert.equal(chest.fields.interactionKey, 'F');
  assert.equal(chest.fields.domain, info.id);
  const levelOne = adviseGameChoice({ ...frame, state: {}, candidates: [{ id: 'w', domain: 'wealth', level: 1 }] });
  assert.ok(levelOne.candidates[0].evidence.includes(info.fieldSources.chestsContain[0]));
});

test('every shared rule and curated official ID is resolvable', () => {
  const ids = wiki.entries.map(row => row.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const { id, en, zh } of wiki.entries) {
    assert.equal(lookupContent(zh, du).id, id);
    assert.equal(lookupContent(id, du).en, en);
  }
  for (const row of rules.records) {
    const record = lookupContent(row.id, { version: rules.version, mode: row.mode });
    assert.equal(record.id, row.id);
    for (const key of Object.keys(row.fields)) assert.ok(record.fieldSources[key].length);
  }
});

test('private session fields require explicit opt-in; a shared entity appears just once', t => {
  const dir = mkdtempSync(join(tmpdir(), 'game-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'session.json'), JSON.stringify({ version: du.version, asOf: '2000-01-01', records: [
    { id: 'wealth-blue-machine', en: 'Curio Wheel', kind: 'interactable', mode: du.mode,
      fields: { exampleBalance: 123 }, evidence: ['example.jpg'] },
  ] }));
  const cli = fileURLToPath(new URL('./content/query.mjs', import.meta.url));
  const query = (...args) => JSON.parse(execFileSync(process.execPath, [cli, '--get', 'Curio Wheel', ...args], {
    env: { ...process.env, STAR_RAIL_CATALOG_LOCAL: '0', STAR_RAIL_CATALOG_DIR: dir }, encoding: 'utf8',
  }));
  assert.equal(query().fields.exampleBalance, undefined);
  const result = query('--local');
  assert.equal(result.fields.exampleBalance, 123);
  assert.deepEqual(result.verified[0].fieldSources.exampleBalance, ['.local/receipts/2000-01-01/example.jpg']);
});

test('new receipts take priority while earlier evidence still resolves by file', t => {
  const root = mkdtempSync(join(tmpdir(), 'game-evidence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const date = '2000-01-01';
  for (const folder of ['.local/receipts', '凭证']) mkdirSync(join(root, folder, date), { recursive: true });
  writeFileSync(join(root, '凭证', date, 'example.jpg'), '');
  assert.equal(resolveObservationEvidence(date, 'example.jpg', root), '凭证/2000-01-01/example.jpg');
  writeFileSync(join(root, '.local/receipts', date, 'example.jpg'), '');
  assert.equal(resolveObservationEvidence(date, 'example.jpg', root), '.local/receipts/2000-01-01/example.jpg');
});

test('choice comparison imports in a browser agent host without a global process', () => {
  const choices = new URL('./game-choices.mjs', import.meta.url).href;
  execFileSync(process.execPath, ['--input-type=module', '-e',
    'const url = process.argv[1]; delete globalThis.process; const mod = await import(url); mod.adviseGameChoice({});', choices]);
});
