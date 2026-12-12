import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createHighlighterCore } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import typescript from '@shikijs/langs/typescript';
import githubLight from '@shikijs/themes/github-light';
import { Index } from 'flexsearch';
import { loader, type StaticSource } from 'fumadocs-core/source';
import type { ReferencePage } from '../src/model';
import { checkLinks } from './check-links';
import { checkRuntimeExamples, inventory } from './coverage';
import { guidePages } from './guides';
import {
  contextualExamples,
  createProgram,
  docsDir,
  entryPoints,
  examplePaths,
  root,
} from './program';

const packages = entryPoints();
const program = createProgram([...packages.values(), ...examplePaths]);
const entries = inventory(program, packages, examplePaths);
checkLinks(entries);
checkRuntimeExamples(entries);
const tableRequests = entries
  .filter((entry) => entry.interfaceTable)
  .map((entry) => ({
    key: `${entry.packageName}/${entry.name}`,
    path: packages.get(entry.packageName),
    name: entry.name,
  }));
const worker = Bun.spawnSync(['node', 'scripts/type-tables.mjs'], {
  cwd: docsDir,
  stdin: Buffer.from(JSON.stringify(tableRequests)),
  stdout: 'pipe',
  stderr: 'inherit',
});
if (worker.exitCode !== 0) throw new Error('Fumadocs property table generation failed');
const tables = JSON.parse(worker.stdout.toString()) as Record<
  string,
  NonNullable<ReferencePage['properties']>
>;
const shiki = await createHighlighterCore({
  langs: [typescript],
  themes: [githubLight],
  engine: createJavaScriptRegexEngine(),
});

function highlight(code: string) {
  const lines = shiki.codeToTokens(code.trimEnd(), {
    lang: 'typescript',
    theme: 'github-light',
  }).tokens;
  return lines.flatMap((line, index) => [
    ...(index ? [{ text: '\n', color: '' }] : []),
    ...line.map((token) => ({ text: token.content, color: token.color ?? '' })),
  ]);
}

const files: StaticSource<{
  pageData: Omit<ReferencePage, 'url'>;
  metaData: { title: string };
}>['files'] = [];
for (const { slug, ...data } of await guidePages())
  files.push({ type: 'page', path: `guides/${slug}.md`, data });
const exampleSlug = (path: string) => contextualExamples.get(path)?.slug ?? basename(path, '.ts');
const exampleUrl = (path: string) => `/docs/examples/${exampleSlug(path)}`;
for (const path of examplePaths) {
  const title = exampleSlug(path);
  const code = await readFile(path, 'utf8');
  const description =
    contextualExamples.get(path)?.summary ?? /^\/\*\* ([^\n]+) \*\//.exec(code)?.[1];
  if (!description) throw new Error(`Missing example summary on ${title}`);
  files.push({
    type: 'page',
    path: `examples/${title}.md`,
    data: {
      title,
      section: 'Examples',
      description,
      code: highlight(code),
      members: [],
      examples: [],
      notes: [],
    },
  });
}
for (const entry of entries) {
  files.push({
    type: 'page',
    path: `api/${entry.packageName.replace('@joinbud/', '')}/${entry.name}.md`,
    data: {
      title: entry.name,
      description: entry.description,
      notes: entry.notes,
      members: entry.members,
      section: entry.packageName,
      properties: tables[`${entry.packageName}/${entry.name}`],
      code: highlight(entry.signature),
      examples: entry.examples.map(exampleUrl),
    },
  });
}
shiki.dispose();
const source = loader({ source: { files }, baseUrl: '/docs' });
const pages = source.getPages().map((page) => ({ ...page.data, url: page.url }));
const urls = new Set(pages.map((page) => page.url));
if (urls.size !== pages.length) throw new Error('Two reference pages have the same URL');
for (const page of pages) {
  for (const link of page.examples) {
    if (!urls.has(link)) throw new Error(`Broken example link in ${page.title}: ${link}`);
  }
}
const index = new Index({ tokenize: 'forward' });
for (const [id, page] of pages.entries()) {
  index.add(
    id,
    [
      page.title,
      page.section,
      page.description,
      page.searchText ?? '',
      ...page.members.map((m) => `${m.name} ${m.description}`),
    ].join(' '),
  );
}
const search: Record<string, string> = {};
await index.export((key, data) => {
  search[key] = data;
});
const output = join(docsDir, '.source');
await mkdir(output, { recursive: true });
await writeFile(join(output, 'reference.json'), JSON.stringify({ pages, search }));
const snapshotPath = join(docsDir, 'api-inventory.json');
const snapshot = entries.map(({ examples, ...entry }) => ({
  ...entry,
  examples: examples.map(exampleUrl),
}));
if (process.argv.includes('--check')) {
  if (JSON.stringify(JSON.parse(await readFile(snapshotPath, 'utf8'))) !== JSON.stringify(snapshot))
    throw new Error('Stale API inventory. Run bun run docs:generate and review the change.');
} else {
  // Use the same formatter as CI so regenerating a checked-in inventory is byte-idempotent.
  const formatted = Bun.spawnSync(
    [process.execPath, 'run', 'biome', 'format', '--stdin-file-path', snapshotPath],
    {
      cwd: root,
      stdin: Buffer.from(JSON.stringify(snapshot)),
      stderr: 'inherit',
    },
  );
  if (formatted.exitCode !== 0) throw new Error('Could not format API inventory');
  await writeFile(snapshotPath, formatted.stdout);
}
console.log(
  `${entries.length} API pages, ${examplePaths.length} checked example sources and ${urls.size} Fumadocs routes.`,
);
