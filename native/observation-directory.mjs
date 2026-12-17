// Optional local workspace for the previews and receipts of one observation.
export function observationDirectory(name) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name) ||
      /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(name))
    throw Error('invalid-observation-directory');
  return new URL('../.local/observation/' + name + '/', import.meta.url);
}
