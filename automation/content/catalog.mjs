import { readFileSync } from 'node:fs';
import observed from './local-records.mjs';

// The tab-bound JS host supports local modules but not JSON import attributes.
const wiki = JSON.parse(readFileSync(new URL('./wiki.json', import.meta.url), 'utf8'));
const normalize = text => String(text ?? '').normalize('NFKC').replaceAll('’', "'").replaceAll('•', '·').trim().toLowerCase();
const wikiById = new Map(wiki.entries.map(row => [row.id, row]));
const localKey = (mode, id) => `${mode}/${id}`;
const localById = new Map();
for (const row of observed.records.filter(row => row.en || row.zh)) {
  const key = localKey(row.mode, row.id);
  const earlier = localById.get(key);
  localById.set(key, { ...earlier, ...row, aliases: [...new Set([...(earlier?.aliases ?? []), ...(row.aliases ?? [])])] });
}
const modes = new Set(['game', ...observed.records.map(row => row.mode)]);
const wikiUrl = id => `https://wiki.hoyolab.com/pc/hsr/entry/${id}?lang=en-us`;

/** Exact ID, English name, or Chinese name in the specified mode and game version. */
export function lookupContent(name, { mode, version, kind } = {}) {
  if (version !== observed.version || version !== wiki.gameVersion || !modes.has(mode) || !normalize(name)) return null;
  const matchesName = row => row && (!kind || kind === row.kind) &&
    [row.id, row.wikiId, row.en, row.zh, ...(row.aliases ?? [])].some(value => value && normalize(value) === normalize(name));
  const observations = observed.records.filter(row => row.mode === mode &&
    matchesName(wikiById.get(row.id) ?? localById.get(localKey(mode, row.id))));
  // An offer and the item it awards can have exactly the same visible name.
  if (new Set(observations.map(row => row.id)).size > 1) return null;
  const official = observations.length ? wikiById.get(observations[0].id) : wiki.entries.find(matchesName);
  if (!observations.length) {
    if (!official || mode.startsWith('currency_')) return null;
    if (official.kind !== 'character' && (mode !== 'arcadian_chronicles' ||
        !(official.fields.expansions?.includes('Arcadian Chronicles') || official.kind === 'tutorial'))) return null;
  }
  const record = official ?? localById.get(localKey(mode, observations[0].id));
  const fields = structuredClone(official?.fields ?? {});
  const wikiSource = official ? wikiUrl(official.id) : null;
  const captures = new Set();
  const fieldSources = Object.fromEntries(Object.keys(fields).map(key => [key, [wikiSource]]));
  const differences = {};
  for (const observation of observations) {
    const files = observation.captures;
    for (const file of files) captures.add(file);
    for (const [key, value] of Object.entries(observation.fields)) {
      const sameValue = JSON.stringify(fields[key]) === JSON.stringify(value);
      if (official && Object.hasOwn(official.fields, key) && JSON.stringify(official.fields[key]) !== JSON.stringify(value)) {
        differences[key] = { wiki: structuredClone(official.fields[key]), inGame: structuredClone(value) };
      } else {
        delete differences[key];
      }
      fields[key] = structuredClone(value);
      const sources = observation.source ? [observation.source] : files;
      fieldSources[key] = [...new Set([...(sameValue ? fieldSources[key] : []), ...sources])];
    }
  }
  return { id: record.id, kind: record.kind, en: record.en ?? record.zh, zh: record.zh ?? null, aliases: record.aliases ?? [], version, mode,
    wikiSource, wikiAsOf: official ? wiki.asOf : null, captures: [...captures], fields, fieldSources, differences };
}
