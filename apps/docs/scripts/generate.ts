import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Index } from 'flexsearch';
import { loader, type StaticSource } from 'fumadocs-core/source';
import type { ReferencePage } from '../src/model';
import { checkLinks } from './check-links';
import { checkRuntimeExamples, inventory } from './coverage';
import { type GuideFile, guideFiles } from './guides';
import { disposeHighlighter, highlightTokens } from './highlight';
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
const highlight = highlightTokens;

const files: GuideFile[] = await guideFiles();
files.push({
  type: 'meta',
  path: 'examples/meta.json',
  data: { title: 'Examples', defaultOpen: false },
});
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
      source: path.slice(root.length + 1),
      code: highlight(code),
      members: [],
      examples: [],
      notes: [],
    },
  });
}
const apiFolders = new Set<string>();
for (const entry of entries) {
  const folder = `api/${entry.packageName.replace('@joinbud/', '')}`;
  for (let at = folder.indexOf('/', 4); ; at = folder.indexOf('/', at + 1)) {
    const prefix = at === -1 ? folder : folder.slice(0, at);
    apiFolders.add(prefix);
    if (at === -1) break;
  }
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
files.push({
  type: 'meta',
  path: 'api/meta.json',
  data: { title: 'API reference', defaultOpen: true },
});
for (const folder of apiFolders)
  files.push({
    type: 'meta',
    path: `${folder}/meta.json`,
    data: { title: `@joinbud/${folder.slice(4)}`, defaultOpen: false },
  });
disposeHighlighter();
const source = loader({
  source: {
    files: files as StaticSource<{
      pageData: Omit<ReferencePage, 'url'>;
      metaData: GuideFile['data'];
    }>['files'],
  },
  baseUrl: '/docs',
});
const tree = source.getPageTree();
const pages = source.getPages().map((page) => ({ ...page.data, url: page.url }));
const urls = new Set(pages.map((page) => page.url));
if (urls.size !== pages.length) throw new Error('Two reference pages have the same URL');
for (const page of pages) {
  for (const link of page.examples) {
    if (!urls.has(link)) throw new Error(`Broken example link in ${page.title}: ${link}`);
  }
  for (const [, link] of page.html?.matchAll(/href="(\/docs[^"#]*)/g) ?? [])
    if (!urls.has(link.replace(/\/$/, '')))
      throw new Error(`Broken documentation link in ${page.source}: ${link}`);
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
await writeFile(join(output, 'reference.json'), JSON.stringify({ pages, search, tree }));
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
