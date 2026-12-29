import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type PageEntry, pageFile, type ReferencePage } from '../src/model';
import { restoreSearch } from '../src/search';
import { galleryAdditions, galleryCount } from './figures';
import { fileLimit, publicSite, site } from './llms';
import { docsDir, root } from './program';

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
  };
  assert.ok(
    published.pages
      .find((page) => page.title === 'SignalOptions')
      ?.properties?.some(
        (property) => property.name === 'equal' && !property.required && property.type,
      ),
  );
  const diagrams = published.pages.find((page) => page.title === 'Architecture');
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
  // Agents read llms.txt instead of the JavaScript site. Every page is listed in it or in
  // llms-api.txt, every link is https or root-relative and resolves, and no full-text file is
  // too large for one context.
  const text = (name: string) => readFile(join(dist, name), 'utf8');
  const linksOf = (markdown: string) =>
    [...markdown.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
  const llms = await text('llms.txt');
  const listed = [...linksOf(llms), ...linksOf(await text('llms-api.txt'))];
  assert.ok(!listed.some((link) => link.startsWith('http://')), 'llms.txt has an http:// link');
  for (const link of listed)
    assert.ok(await Bun.file(join(dist, link.slice(site.length))).exists(), `Broken ${link}`);
  const pagesListed = new Set(listed.filter((link) => link.endsWith('.md')));
  // The two overview pages are card lists of pages that are themselves listed.
  assert.equal(pagesListed.size, published.pages.filter((page) => !page.cards).length);
  assert.match(llms, /## Start here\n\n- \[Agent guide\]/);
  for (const name of await readdir(join(dist, 'llms')))
    assert.ok(Bun.file(join(dist, 'llms', name)).size <= fileLimit, `llms/${name} is too large`);
  // Markdown pages carry drawings as text and examples as code.
  const signals = await text('docs/signals.md');
  assert.ok(signals.includes('- quantity signal → total computed'));
  assert.doesNotMatch(await text('llms-full.txt'), /^::|!\[.*\]\(\/figures\//m);
  // A new project's AGENTS.md links to the published site, where each linked page must exist.
  const agents = await readFile(join(root, 'crates/joinbud-cli/templates/app/AGENTS.md'), 'utf8');
  for (const link of linksOf(agents))
    assert.ok(
      link.startsWith(`${publicSite}/`) &&
        (await Bun.file(join(dist, link.slice(publicSite.length).split('#')[0])).exists()),
      `AGENTS.md links to ${link}`,
    );
  // The site loads a small index, then only the page it shows.
  const { pages: entries }: { pages: PageEntry[] } = JSON.parse(await text('pages.json'));
  assert.deepEqual(
    entries.map((entry) => entry.url),
    published.pages.map((page) => page.url),
  );
  assert.ok((await text('pages.json')).length < 1_000_000, 'pages.json carries page content');
  for (const page of published.pages)
    assert.equal(JSON.parse(await text(pageFile(page.url))).url, page.url);
  const index = restoreSearch(JSON.parse(await text('search.json')).index);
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
