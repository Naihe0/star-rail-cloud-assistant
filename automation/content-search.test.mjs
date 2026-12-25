import assert from 'node:assert/strict';
import test from 'node:test';
import { contentDetails, contentOverview, searchContent } from './content/search.mjs';

test('Chinese and English search uses stable IDs and distinguishes alternate characters', () => {
  const filter = { family: 'game', kind: 'character' };
  const found = searchContent('银狼', filter);
  assert.equal(found.results[0].id, '710');
  assert.ok(found.results.some(row => row.id === '4997'));
  assert.deepEqual(searchContent('Silver Wolf', { ...filter, exact: true }).results.map(row => row.id), ['710']);
  const [wolf] = contentDetails('4997', filter);
  assert.equal(wolf.fields.stars, 5);
  assert.ok(wolf.verified.some(rule => rule.fields.normalEnemyTechniqueConfirmed));
});

test('equipment discovery is paged and accepts filters in either language', () => {
  const filter = { kind: 'relic-set', fields: { relicType: 'Planar Ornaments' }, limit: 3 };
  const first = searchContent('', filter);
  const next = searchContent('', { ...filter, offset: 3 });
  assert.ok(first.total >= 6);
  assert.equal(next.total, first.total);
  assert.equal(new Set([...first.results, ...next.results].map(row => row.id)).size, 6);
  assert.equal(searchContent('', { ...filter, fields: { relicType: '位面饰品' } }).total, first.total);
  assert.ok(searchContent('', { ...filter, fields: { sources: '差分宇宙' } }).total >= 1);
  assert.throws(() => searchContent('', { limit: 0 }), RangeError);
});

test('machine aliases find the same navigable interactable and its source', () => {
  const [machine] = contentDetails('蓝色游乐机');
  assert.equal(contentDetails('Play Super Dreamy Slots')[0].id, machine.id);
  assert.equal(machine.fields.menuTitle, 'Curio Wheel');
  assert.ok(machine.verified[0].fieldSources.navigationGoal.some(path => path.includes('gameplay-rules.json#')));
  assert.equal(searchContent('', { kind: 'interactable', fields: { navigationGoal: 'wealthMachine' } }).results[0].id, machine.id);
  assert.equal(contentDetails('不存在的查询示例').length, 0);
});

test('coverage reports unique Wiki IDs separately from local observations', () => {
  const result = contentOverview();
  assert.ok(result.wikiEntries >= result.uniqueWikiIds && result.uniqueWikiIds > 3000);
  assert.ok(result.withDetailFields > 0 && result.bilingual <= result.wikiEntries);
  assert.ok(result.localOnly > 0);
});

test('farming stages resolve real drop IDs and show the per-attempt Planar Ornament cost', () => {
  const [cavern] = contentDetails('585', { kind: 'regular-challenge' });
  const stage = cavern.details.en.stages.find(row => row.name === 'Path of Gelid Wind');
  assert.ok(stage.possibleDrops.some(drop => drop.id === '141'));
  assert.ok(contentDetails('141', { kind: 'relic-set' }).length);
  assert.ok(searchContent('', { kind: 'regular-challenge', fields: { 'stages.possibleDrops.id': '141' } })
    .results.some(row => row.id === '585'));
  assert.equal(contentDetails('戏剧中人').find(row => row.id === 'dramatis-personae-planar').fields.powerPerAttempt, 40);
});

test('Currency Wars rules keep the corresponding mode and mechanic', () => {
  const [overclock] = contentDetails('overclock-gambit');
  assert.deepEqual(overclock.verified.map(record => record.mode), ['currency_overclock_voyage']);
  const [armor] = contentDetails('scapegoat', {kind: 'plot-armor'});
  assert.equal(armor.verified[0].fields.enemyDifficultyIncrease, 3);
  const [sunday] = contentDetails('星期日', {family:'currency',kind:'currency-character'});
  const observed = sunday.verified.find(v => v.mode === 'currency_overclock_voyage');
  assert.deepEqual(observed.fields.roles,['support']);
  assert.ok(observed.fields.bondsZh.includes('连击'));
  assert.ok(observed.fieldSources.roles.some(source => source.includes('gameplay-rules.json#')));
});
