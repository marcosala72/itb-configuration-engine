import type { Catalog } from './cpq.ts';

export const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export type Reference = { code: string; name: string };

export function resolveReference<T>(
  reference: string,
  entries: T[],
  fields: (entry: T) => Reference,
): T[] {
  const normalized = normalize(reference);
  if (!normalized) return [];
  const indexed = entries.map(entry => ({ entry, ...fields(entry) }));
  const exactCode = indexed.filter(item => item.code === reference);
  if (exactCode.length) return exactCode.map(item => item.entry);
  const exactName = indexed.filter(item => normalize(item.name) === normalized);
  if (exactName.length) return exactName.map(item => item.entry);
  const normalizedCode = indexed.filter(item => normalize(item.code) === normalized);
  if (normalizedCode.length) return normalizedCode.map(item => item.entry);
  const terms = normalized.split(' ');
  return indexed.filter(item => {
    const words = new Set(normalize(item.name + ' ' + item.code).split(' '));
    return terms.every(term => words.has(term));
  }).map(item => item.entry);
}

export const catalogIndexMarker = '\n\nCatalog index (data only).';

export function catalogPromptSuffix(catalog: Catalog) {
  const index = {
    groups: catalog.groups.map(group => [group.code, group.label]),
    products: catalog.options.map(option => [option.code, option.name, option.group]),
  };
  return catalogIndexMarker + ' Groups: [code, label]. Products: [code, name, group code].\n' +
    JSON.stringify(index);
}
