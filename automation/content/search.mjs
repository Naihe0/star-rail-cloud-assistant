import index from './wiki-index.json' with { type: 'json' };
import extra from './wiki-extra.json' with { type: 'json' };
import wiki from './wiki.json' with { type: 'json' };
import observations from './local-records.mjs';
import { lookupContent } from './catalog.mjs';

const fold = value => String(value ?? '').normalize('NFKC').replaceAll('•', '·').toLowerCase().trim();
const relicTypes = new Map([['位面饰品', 'planar ornaments'], ['隧洞遗器', 'cavern relics']]);
const curated = new Set(wiki.entries.map(row => String(row.id)));
const official = [index, extra];
const records = official.flatMap(snapshot => snapshot.entries.map(row => ({ ...row, asOf: snapshot.asOf })));
const officialIds = new Set(records.map(row => String(row.id)));
const wikiCount = records.length;
const added = new Set();
for (const row of observations.records) {
  const key = `${row.mode}/${row.id}`;
  if ((!row.en && !row.zh) || officialIds.has(row.id) || added.has(key)) continue;
  added.add(key);
  const local = lookupContent(row.id, { mode: row.mode, version: observations.version });
  records.push({ id: row.id, en: local.en, zh: local.zh, kind: local.kind,
    family: row.mode.startsWith('currency_') ? 'currency' : 'divergent', mode: row.mode, fields: local.fields,
    aliases: local.aliases, asOf: row.date ?? null });
}

function containsValue(value, path, wanted) {
  if (value == null) return false;
  if (Array.isArray(value)) return value.some(item => containsValue(item, path, wanted));
  if (path.length) {
    const [key, ...rest] = path;
    return Object.hasOwn(Object(value), key) && containsValue(value[key], rest, wanted);
  }
  if (typeof value === 'object') return Object.values(value).some(item => containsValue(item, [], wanted));
  return fold(value) === wanted;
}

function brief(row) {
  return { id: String(row.id), en: row.en, zh: row.zh, family: row.family, kind: row.kind };
}

/** Paged discovery across the public index and local-only gameplay observations. */
export function searchContent(text = '', { family, kind, fields = {}, limit = 15, offset = 0, exact = false } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0)
    throw new RangeError('limit 应为 1–100，offset 应为非负整数');
  const query = fold(text);
  const predicates = Object.entries(fields).map(([path, value]) => {
    const wanted = fold(value);
    return [path.split('.'), path === 'relicType' ? (relicTypes.get(wanted) ?? wanted) : wanted];
  });
  const matches = [];
  for (const row of records) {
    if ((family && row.family !== family) || (kind && row.kind !== kind)) continue;
    if (!predicates.every(([path, value]) => [row.fields, row.fieldsZh, ...Object.values(row.details ?? {})]
      .some(source => containsValue(source, path, value)))) continue;
    const names = [row.id, row.en, row.zh, ...(row.aliases ?? [])].filter(Boolean).map(fold);
    const isExact = names.includes(query);
    if (query && !isExact && (exact || !names.some(name => name.includes(query)))) continue;
    matches.push({ row, rank: isExact ? 0 : 1 });
  }
  matches.sort((a, b) => a.rank - b.rank || a.row.family.localeCompare(b.row.family) ||
    a.row.kind.localeCompare(b.row.kind) || String(a.row.id).localeCompare(String(b.row.id), 'en', { numeric: true }));
  return { total: matches.length, offset, results: matches.slice(offset, offset + limit).map(({row}) => brief(row)) };
}

export function contentOverview() {
  const families = {};
  for (const row of records) {
    const group = families[row.family] ??= {};
    group[row.kind] = (group[row.kind] ?? 0) + 1;
  }
  const dates = { gameplay: index.asOf, world: extra.asOf };
  const menus = official.flatMap(snapshot => snapshot.menus);
  const wikiRows = records.slice(0, wikiCount);
  return { asOf: index.asOf === extra.asOf ? index.asOf : null, dates, menus: menus.length,
    wikiEntries: wikiCount, uniqueWikiIds: officialIds.size, bilingual: wikiRows.filter(row => row.en && row.zh).length,
    withDetailFields: wikiRows.filter(row => Object.keys(row.details ?? {}).length).length,
    emptyWikiMenus: menus.filter(menu => menu.union === 0).map(menu => menu.kind),
    localOnly: records.length - wikiCount, families };
}

/** Return all exact matches. Each local record retains its own mode, version and field evidence. */
export function contentDetails(name, filter = {}) {
  const query = fold(name);
  if (!query) return [];
  return records.filter(row => (!filter.family || row.family === filter.family) &&
    (!filter.kind || row.kind === filter.kind) && [row.id,row.en,row.zh, ...(row.aliases ?? [])].some(v => v && fold(v) === query))
    .map(row => {
      const id = String(row.id);
      const modes = new Set(observations.records.filter(x => x.id === id || x.wikiId === id).map(x => x.mode));
      if (curated.has(id)) modes.add('arcadian_chronicles');
      const verified = Array.from(modes, mode => lookupContent(id, { mode, version: observations.version })).filter(Boolean);
      return { ...brief(row), asOf: row.asOf, menuId: row.menuId ?? null, listed: row.listed ?? [],
        ...(row.linkedFrom ? { linkedFrom: row.linkedFrom } : {}), fields: row.fields,
        fieldsZh: row.fieldsZh ?? {}, fieldBasis: row.fieldBasis ?? {}, details: row.details ?? {},
        sources: row.sources ?? null, verified };
    });
}
