import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReferencePage } from '../src/model';
import { restoreSearch } from '../src/search';
import { docsDir } from './program';

const dist = join(docsDir, 'dist');
const paths = await readdir(dist, { recursive: true, withFileTypes: true });
for (const item of paths.filter((item) => item.isFile())) {
  const path = join(item.parentPath, item.name);
  assert.doesNotMatch(path, /\.wasm$/i);
  if (/\.(js|mjs|html)$/.test(path)) {
    const script = await readFile(path, 'utf8');
    assert.doesNotMatch(script, /WebAssembly\.(instantiate|compile)|application\/wasm|AGFzbQ/);
  }
}
const published = JSON.parse(await readFile(join(dist, 'reference.json'), 'utf8')) as {
  pages: ReferencePage[];
  search: Record<string, string>;
};
assert.ok(
  published.pages
    .find((page) => page.title === 'SignalOptions')
    ?.properties?.some(
      (property) => property.name === 'equal' && !property.required && property.type,
    ),
);
const diagrams = published.pages.find((page) => page.title === 'Architecture diagrams');
assert.equal(diagrams?.html?.match(/<img /g)?.length, 14);
for (const match of diagrams?.html?.matchAll(/src="(\/figures\/[^"]+\.svg)"/g) ?? [])
  assert.ok((await readFile(join(dist, match[1]), 'utf8')).includes('<svg'));
const index = restoreSearch(published.search);
assert.ok(index.search('signal').some((id) => published.pages[Number(id)].title === 'signal'));
assert.equal(index.search('thereisnosuchsymbol').length, 0);
assert.ok(
  published.pages
    .filter((p) => p.section !== 'Guides')
    .every((p) => new Set(p.code.map((t) => t.color).filter(Boolean)).size > 1),
);
console.log(
  `Verified static search, highlighted TypeScript and JS-only assets for ${published.pages.length} pages.`,
);
