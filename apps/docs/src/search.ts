import { Index } from 'flexsearch';

/** Restore the prebuilt JavaScript search index alongside its ordered Fumadocs pages. */
export function restoreSearch(parts: Record<string, string>) {
  const index = new Index({ tokenize: 'forward' });
  for (const [key, value] of Object.entries(parts)) index.import(key, value);
  return index;
}
