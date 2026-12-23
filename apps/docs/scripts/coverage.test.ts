import { expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describeBlocks, embedBlocks, extractBlocks } from './blocks';
import { checkBrowserAsset } from './check-assets';
import { checkLinks } from './check-links';
import { checkRuntimeExamples, checkSnapshot, inventory, inventorySnapshot } from './coverage';
import {
  codeTabs,
  embedExamples,
  expandPackageManagers,
  publishLinks,
  scrollableTables,
} from './guides';
import { createProgram, entryPoints, root } from './program';
import { exampleRegions, regionUsing, teachingCode, teachingTabs, withoutMarkers } from './regions';

// Construct a separate package for each mutation so failed samples never enter the
// shipped surface or change a contributor's working tree.
function inspect(
  source: string,
  consumer: string = 'import type { Item } from "./api"; export const value: Item = { key: "one" };',
) {
  const dir = mkdtempSync(join(tmpdir(), 'joinbud-docs-'));
  try {
    const entry = join(dir, 'api.ts');
    const example = join(dir, 'example.ts');
    writeFileSync(entry, source);
    writeFileSync(example, consumer);
    return inventory(createProgram([entry, example]), new Map([['@test/item', entry]]), [example]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const documented =
  '/** Identifies an item in the collection. */\nexport interface Item {\n/** Stable collection key. */\nkey: string;\n}';
test('rejects a missing member comment', () => {
  expect(() => inspect(documented.replace('/** Stable collection key. */', ''))).toThrow(
    'Missing TSDoc for key',
  );
});
test('rejects an undocumented callable signature', () => {
  expect(() => inspect(documented.replace('key: string;', 'key: string;\n(): string;'))).toThrow(
    'Missing TSDoc for ()',
  );
});
test('rejects missing parameter documentation and malformed TSDoc', () => {
  expect(() =>
    inspect('/** Finds a matching entry. */\nexport declare function lookup(id: string): string;'),
  ).toThrow('Missing @param id');
  expect(() =>
    inspect(documented.replace('Stable collection key.', 'Stable {@link } key.')),
  ).toThrow();
});
test('reports a renamed symbol link and an example with only an unused import', () => {
  expect(() =>
    checkLinks(
      inspect(documented.replace('Stable collection key.', 'Identifier for {@link Missing}.')),
    ),
  ).toThrow('Unresolved API link');
  expect(() => inspect(documented, 'import type { Item } from "./api";')).toThrow(
    'Missing checked example',
  );
});
test('includes inherited, re-exported, recursive and overloaded contracts', () => {
  const entries = inspect(`${documented}
  /** Recursive collection node. */
  export interface Tree extends Item {
    /** Child entries in traversal order. */
    children: Tree[];
  }
  export { Tree as Branch };
  /** Read one entry. */
  export declare function read(): Item;
  /**
   * Read several entries.
   * @param count - Number of entries requested.
   */
  export declare function read(count: number): Item[];`);
  expect(entries.find((e) => e.name === 'Branch')?.members.map((m) => m.name)).toEqual([
    'children',
    'key',
  ]);
  expect(entries.find((e) => e.name === 'read')?.members).toHaveLength(2);
});

test('traverses nested members of an inferred public return type', () => {
  const surface = `${documented}
  /** Provide a collection handle. */
  export function collection() {
    return {
      /** Collection status. */
      status: {
        /** Number of items currently held. */
        count: 1
      }
    };
  }`;
  const entries = inspect(surface);
  expect(entries.find((e) => e.name === 'collection')?.members.map((m) => m.name)).toEqual([
    'return.status',
    'return.status.count',
  ]);
  expect(() => inspect(surface.replace('/** Number of items currently held. */', ''))).toThrow(
    'Missing TSDoc for return.status.count',
  );
});

test('a covered interface cannot hide an unexercised public function', () => {
  const entries = inspect(
    `${documented}\n/** Clear the collection. */\nexport declare function clear(): void;`,
  );
  expect(() => checkRuntimeExamples(entries)).toThrow('@test/item!clear');
});

test('A-47: rejects a missing type-parameter description', () => {
  expect(() =>
    inspect(
      '/**\n * Wrap a value.\n * @param value - Wrapped value.\n */\nexport declare function wrap<T>(value: T): T;',
    ),
  ).toThrow('Missing @typeParam T');
});

test('A-47: a package without a declared entry cannot be omitted from the inventory', () => {
  const packages = mkdtempSync(join(tmpdir(), 'joinbud-packages-'));
  const write = (name: string, manifest: object) => {
    mkdirSync(join(packages, name));
    writeFileSync(join(packages, name, 'package.json'), JSON.stringify({ name, ...manifest }));
  };
  try {
    write('listed', { exports: { '.': { types: './a.d.ts' }, './tools': { types: './b.d.ts' } } });
    expect([...entryPoints(packages).keys()]).toEqual(['listed', 'listed/tools']);
    write('omitted', {});
    expect(() => entryPoints(packages)).toThrow('Missing public entry point for omitted');
  } finally {
    rmSync(packages, { recursive: true, force: true });
  }
});

test('A-48: guide links reject a missing route and missing anchors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'joinbud-guides-'));
  try {
    const guide = join(dir, 'guide.md');
    const other = join(dir, 'other.md');
    writeFileSync(guide, '');
    writeFileSync(other, '# Other\n\n## Usage\n');
    const links = new Map([
      [guide, '/docs/guides/guide'],
      [other, '/docs/guides/other'],
    ]);
    const publish = (body: string) => publishLinks(`## Local\n\n${body}`, guide, links, dir);
    expect(
      await publish('[a](other.md#usage) [b](/docs/guides/other#usage) [c](#local)'),
    ).toContain('[a](/docs/guides/other#usage)');
    for (const broken of ['/docs/guides/missing', 'other.md#missing', '#missing'])
      await expect(publish(`[x](${broken})`)).rejects.toThrow(`Broken guide link in ${guide}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A-50: a changed comment makes the inventory stale and survives in the shipped .d.ts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'joinbud-comment-'));
  const pkg = join(dir, 'packages/delta');
  const summary = 'Create a writable source value.';
  try {
    cpSync(join(root, 'tsconfig.json'), join(dir, 'tsconfig.json'));
    cpSync(join(root, 'packages/delta'), pkg, {
      recursive: true,
      filter: (path) => !/dist|node_modules|\.test\.ts$/.test(path),
    });
    const example = join(dir, 'counter.ts');
    writeFileSync(
      example,
      readFileSync(join(root, 'apps/docs/examples/counter.ts'), 'utf8').replace(
        "'@joinbud/delta'",
        "'./packages/delta/dist/index.js'",
      ),
    );
    const declarations = join(pkg, 'dist/index.d.ts');
    function build() {
      const tsc = Bun.spawnSync(
        [join(root, 'node_modules/.bin/tsc'), '-p', 'tsconfig.build.json'],
        {
          cwd: pkg,
        },
      );
      expect(tsc.exitCode).toBe(0);
      const entries = inventory(
        createProgram([declarations, example]),
        new Map([['@joinbud/delta', declarations]]),
        [example],
      );
      return inventorySnapshot(entries, (path) => basename(path, '.ts'));
    }
    const shipped = JSON.stringify(build());
    const graph = join(pkg, 'src/graph.ts');
    const changed = 'Creates a signal whose comment changed after generation.';
    writeFileSync(graph, readFileSync(graph, 'utf8').replace(summary, changed));
    const regenerated = build();
    expect(() => checkSnapshot(shipped, regenerated)).toThrow('Stale API inventory');
    checkSnapshot(JSON.stringify(regenerated), regenerated);
    expect(regenerated.find((entry) => entry.name === 'signal')?.description).toBe(changed);
    expect(readFileSync(join(pkg, 'dist/graph.d.ts'), 'utf8')).toContain(changed);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A-52: browser assets reject filesystem and TypeScript program code', () => {
  checkBrowserAsset('assets/index.js', 'const page = await fetch("/reference.json");');
  for (const code of [
    'import { readFileSync } from "node:fs";',
    'const program = ts.createProgram(files, options);',
    'program.getTypeChecker();',
  ])
    expect(() => checkBrowserAsset('assets/index.js', code)).toThrow();
});

test('A-53: callable, generic recursive, remarks, links and braces produce escaped records', () => {
  const entries = inspect(
    `/**
 * Callable value cell; see {@link Tree}. Render \\{value\\} literally.
 * @remarks Writes notify observers in \\{subscription\\} order.
 * @typeParam T - Stored value type.
 */
export interface Cell<T> {
  /** Read the current value. */
  (): T;
  /**
   * Replace the value.
   * @param value - Next value.
   */
  set(value: T): void;
}
/**
 * Recursive tree.
 * @typeParam T - Value type.
 */
export interface Tree<T> {
  /** Node value. */
  value: T;
  /** Child nodes in traversal order. */
  children: Tree<T>[];
}`,
    'import type { Cell, Tree } from "./api"; declare const c: Cell<number>; export const t: Tree<number> = { value: c(), children: [] };',
  );
  checkLinks(entries);
  const cell = entries.find((e) => e.name === 'Cell');
  expect(cell?.description).toBe(
    'Callable value cell; see {@link Tree}. Render {value} literally.',
  );
  expect(cell?.notes).toEqual([
    '@remarks Writes notify observers in {subscription} order.',
    '@typeParam T - Stored value type.',
  ]);
  expect(cell?.members.map((m) => m.name)).toEqual(['()', 'set']);
  expect(entries.find((e) => e.name === 'Tree')?.members.map((m) => m.signature)).toEqual([
    'value: T;',
    'children: Tree<T>[];',
  ]);
  // An unescaped brace is an ambiguous inline tag, so the gate rejects it before publishing.
  expect(() =>
    inspect(documented.replace('Stable collection key.', 'Stable {key} value.')),
  ).toThrow('TSDoc inline tag');
  // Guides are not compiled as MDX: braces stay text and raw HTML is escaped.
  expect(
    Bun.markdown.html('Text {value} <script>x</script>', { noHtmlBlocks: true, noHtmlSpans: true }),
  ).toBe('<p>Text {value} &lt;script&gt;x&lt;/script&gt;</p>\n');
});

test('A-48: guides embed named example regions and reject unknown or malformed ones', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'joinbud-regions-'));
  try {
    const source = [
      "import assert from 'node:assert/strict';",
      "import { computed, signal } from '@joinbud/delta';",
      '// #region basics',
      '  const count = signal(0);',
      '  count.set(1);',
      '// #endregion',
      'assert(count() === 1);',
    ].join('\n');
    writeFileSync(join(dir, 'counter.ts'), source);
    const regions = exampleRegions(source);
    expect(regions.get('basics')).toBe('const count = signal(0);\ncount.set(1);');
    expect(regionUsing(regions, 'signal')?.region).toBe('basics');
    expect(regionUsing(regions, 'assert')).toBeUndefined();
    expect(withoutMarkers(source)).not.toContain('#region');

    const embedded = await embedExamples('::example counter#basics', 'guide.md', dir);
    expect(embedded).toContain('```ts\nconst count = signal(0);\ncount.set(1);\n```');
    expect(embedded).not.toContain('assert');
    expect(embedded).toContain('(/docs/examples/counter)');
    // Whole-example pages and embeds show only the imports the teaching code uses, then the regions.
    expect(teachingCode(source)).toBe(
      "import { signal } from '@joinbud/delta';\n\nconst count = signal(0);\ncount.set(1);",
    );
    expect(await embedExamples('::example counter', 'guide.md', dir)).not.toContain('assert');
    expect(() => teachingCode('const x = 1;')).toThrow('has no #region teaching code');

    // Regions tagged react or plain split an example page into tabs; untagged ones are shared.
    const tagged = [
      'const shared = 1;',
      '// #region state',
      'const cart = shared;',
      '// #endregion',
      '// #region view react',
      'const view = cart;',
      '// #endregion',
      '// #region script plain',
      'const script = cart;',
      '// #endregion',
    ].join('\n');
    expect(teachingTabs(tagged)).toEqual([
      { label: 'React', code: 'const cart = shared;\n\nconst view = cart;' },
      { label: 'Without React', code: 'const cart = shared;\n\nconst script = cart;' },
    ]);
    expect(teachingTabs(source)).toBeUndefined();
    writeFileSync(join(dir, 'tagged.ts'), tagged);
    const tabbed = await embedExamples(
      '::tabs React=tagged#view | Without React=tagged#script',
      'guide.md',
      dir,
    );
    expect(codeTabs(Bun.markdown.html(tabbed))).toMatch(
      /^<!--jb-tabs-->[\s\S]*<!--jb-tab:React-->[\s\S]*const view[\s\S]*<!--jb-tab:Without React-->[\s\S]*const script[\s\S]*<!--jb-end-tabs-->\n$/,
    );
    // `::pm` writes one command per package manager in a remembered tab group.
    const commands = (line: string) =>
      Array.from(
        expandPackageManagers(line, 'guide.md').matchAll(/```sh\n(.+)\n```/g),
        (m) => m[1],
      );
    expect(commands('::pm add @joinbud/delta @joinbud/react')).toEqual([
      'npm install @joinbud/delta @joinbud/react',
      'pnpm add @joinbud/delta @joinbud/react',
      'yarn add @joinbud/delta @joinbud/react',
      'bun add @joinbud/delta @joinbud/react',
    ]);
    expect(commands('::pm add -D @joinbud/vite')).toEqual([
      'npm install -D @joinbud/vite',
      'pnpm add -D @joinbud/vite',
      'yarn add -D @joinbud/vite',
      'bun add -d @joinbud/vite',
    ]);
    expect(commands('::pm add -g @joinbud/cli')).toEqual([
      'npm install -g @joinbud/cli',
      'pnpm add -g @joinbud/cli',
      'yarn global add @joinbud/cli',
      'bun add -g @joinbud/cli',
    ]);
    expect(commands('::pm install')).toEqual([
      'npm install',
      'pnpm install',
      'yarn',
      'bun install',
    ]);
    expect(commands('::pm x vite build')).toEqual([
      'npx vite build',
      'pnpm dlx vite build',
      'yarn dlx vite build',
      'bunx vite build',
    ]);
    expect(codeTabs(Bun.markdown.html(expandPackageManagers('::pm install', 'guide.md')))).toMatch(
      /^<!--jb-tabs:package-manager-->[\s\S]*<!--jb-tab:npm-->[\s\S]*<!--jb-tab:Bun-->[\s\S]*<!--jb-end-tabs-->\n$/,
    );
    expect(() => expandPackageManagers('::pm publish x', 'guide.md')).toThrow(
      'Unknown ::pm command "publish" in guide.md',
    );
    await expect(embedExamples('::tabs React=tagged#view', 'guide.md', dir)).rejects.toThrow(
      '::tabs needs at least two tabs in guide.md',
    );
    await expect(embedExamples('::example counter#missing', 'guide.md', dir)).rejects.toThrow(
      'Unknown region counter#missing in guide.md',
    );
    await expect(embedExamples('::example nothing', 'guide.md', dir)).rejects.toThrow(
      'Unknown example nothing in guide.md',
    );
    for (const broken of [
      '// #region a\n// #region b\n// #endregion',
      '// #endregion',
      '// #region open',
      '// #region\n// #endregion',
    ])
      expect(() => exampleRegions(broken)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guides carry illustrations as data for the page and as text for the Markdown twin', () => {
  const guide = [
    '\x60\x60\x60layers Packages',
    '# * Engine | No dependencies',
    '- [Rules](/docs/features/targeting): Conditions --> and shares',
    '- Graph',
    '\x60\x60\x60',
    '',
    '::demo features-rollout Move the share.',
  ].join('\n');
  const { text, blocks } = extractBlocks(guide, 'guide.md');
  expect(text).toBe('::jb-block 0\n\n::jb-block 1');
  const html = embedBlocks(Bun.markdown.html(text), blocks);
  const data = [...html.matchAll(/<!--jb-block:([^>]*)-->/g)].map(([, json]) =>
    JSON.parse(decodeURIComponent(json)),
  );
  expect(data).toEqual(blocks);
  const twin = describeBlocks(text, blocks);
  expect(twin).toContain('- **Engine**: No dependencies');
  expect(twin).toContain('- [Rules](/docs/features/targeting): Conditions --> and shares');
  expect(twin).toContain('Interactive on the website: Move the share.');
  expect(() => extractBlocks('::demo missing Caption.', 'guide.md')).toThrow('Unknown demo');
  expect(() => extractBlocks('::demo features-rollout', 'guide.md')).toThrow('Malformed');
  expect(() =>
    extractBlocks('\x60\x60\x60steps Order\nfirst this\n\x60\x60\x60', 'guide.md'),
  ).toThrow('Malformed line');
});

test('wraps every guide table in a horizontal scroller', () => {
  const html = scrollableTables(Bun.markdown.html('| a | b |\n| - | - |\n| 1 | 2 |\n'));
  expect(html).toStartWith('<div class="jb-table-scroll"><table>');
  expect(html.trimEnd()).toEndWith('</table></div>');
});
