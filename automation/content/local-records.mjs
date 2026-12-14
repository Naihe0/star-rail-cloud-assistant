import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const rules = JSON.parse(readFileSync(new URL('./gameplay-rules.json', import.meta.url), 'utf8'));
const records = rules.records.map((row, index) => ({
  ...row, source: `automation/content/gameplay-rules.json#/records/${index}`, captures: [],
}));
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const env = globalThis.process?.env;

export function resolveObservationEvidence(date, file, root = projectRoot) {
  const current = `.local/receipts/${date}/${file}`;
  if (existsSync(join(root, current))) return current;
  const legacy = `凭证/${date}/${file}`;
  return existsSync(join(root, legacy)) ? legacy : current;
}

// Public rules work offline. A caller opts in before importing the catalog.
if (env?.STAR_RAIL_CATALOG_LOCAL === '1') {
  const directory = env.STAR_RAIL_CATALOG_DIR ||
    fileURLToPath(new URL('../../.local/catalog/', import.meta.url));
  let files;
  try {
    files = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    files = [];
  }
  for (const file of files.filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const snapshot = JSON.parse(readFileSync(join(directory, file.name), 'utf8'));
    if (snapshot.version !== rules.version) continue;
    for (const row of snapshot.records) {
      const date = row.date ?? snapshot.asOf;
      records.push({ ...row, date, captures: row.evidence.map(file => resolveObservationEvidence(date, file)) });
    }
  }
}

export default { version: rules.version, records };
