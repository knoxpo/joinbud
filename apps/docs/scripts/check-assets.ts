import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReferencePage } from '../src/model';
import { restoreSearch } from '../src/search';
import { galleryAdditions, galleryCount } from './figures';
import { docsDir } from './program';

/** Browser output must not initialize WASM or carry build-time extraction and filesystem code. */
export function checkBrowserAsset(path: string, text: string) {
  assert.doesNotMatch(path, /\.wasm$/i);
  if (!/\.(js|mjs|html)$/.test(path)) return;
  assert.doesNotMatch(text, /WebAssembly\.(instantiate|compile)|application\/wasm|AGFzbQ/);
  assert.doesNotMatch(
    text,
    /\bnode:fs\b|\breadFileSync\b|\bcreateProgram\b|\bgetTypeChecker\b|\bTSDocParser\b/,
    `Build-time extraction or filesystem code in ${path}`,
  );
}

if (import.meta.main) await verify();

async function verify() {
  const dist = join(docsDir, 'dist');
  const paths = await readdir(dist, { recursive: true, withFileTypes: true });
  for (const item of paths.filter((item) => item.isFile())) {
    const path = join(item.parentPath, item.name);
    checkBrowserAsset(path, /\.(js|mjs|html)$/.test(path) ? await readFile(path, 'utf8') : '');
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
  assert.ok(diagrams?.html);
  assert.equal(diagrams.html.match(/<img class="jb-figure-light"/g)?.length, galleryCount);
  assert.equal(diagrams.html.match(/<img class="jb-figure-dark"/g)?.length, galleryCount);
  for (const title of galleryAdditions)
    assert.ok(diagrams.html.includes(`alt="${title}"`), `Missing diagram ${title}`);
  // The source hash in the asset name identifies the verbatim diagram in the v1.4 design announcement.
  assert.ok(diagrams.html.includes('/figures/figure-fce9f9ee1178.svg'));
  for (const match of diagrams?.html?.matchAll(/src="(\/figures\/[^"]+\.svg)"/g) ?? []) {
    const svg = await readFile(join(dist, match[1]), 'utf8');
    assert.ok(svg.includes('<svg') && svg.includes('<title ') && svg.includes('aria-labelledby='));
  }
  // Section overviews are card lists, not code.
  for (const url of ['/docs/api', '/docs/examples'])
    assert.ok(published.pages.find((p) => p.url === url)?.cards?.length, `Missing overview ${url}`);
  // Agents read llms.txt instead of the JavaScript site: every page is listed and every link resolves.
  const llms = await readFile(join(dist, 'llms.txt'), 'utf8');
  const base = (process.env.DOCS_URL || process.env.DOCS_BASE || '').replace(/\/$/, '');
  const listed = [...llms.matchAll(/\]\(([^)]+\.md)\)/g)].map((match) => match[1]);
  assert.equal(listed.length, published.pages.length);
  for (const link of listed)
    assert.ok(await Bun.file(join(dist, link.slice(base.length))).exists(), `Broken ${link}`);
  assert.ok((await readFile(join(dist, 'llms-full.txt'), 'utf8')).includes('# Quick start'));
  const index = restoreSearch(published.search);
  assert.ok(index.search('signal').some((id) => published.pages[Number(id)].title === 'signal'));
  assert.equal(index.search('thereisnosuchsymbol').length, 0);
  assert.ok(
    published.pages
      .filter((p) => !p.html && !p.cards)
      .every((p) => new Set(p.code.map((t) => t.color).filter(Boolean)).size > 1),
  );
  console.log(
    `Verified static search, highlighted TypeScript and JS-only assets for ${published.pages.length} pages.`,
  );
}
