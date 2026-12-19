import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, version as viteVersion } from 'vite';

const root = resolve(import.meta.dir, '../..');
interface Scenario {
  name: string;
  entry: string;
  included: string[];
  budgetKiB?: number;
  /** Bundled code must not match: router history listeners, server handler codes, router modules. */
  absent?: RegExp;
  /** Positive control proving the absence check would detect router code. */
  present?: RegExp;
}
// A-74: string literals survive minification, unlike identifiers.
const routerCode =
  /popstate|forbidden-origin|stale-generation|missing-server-generation|history-recovery-required|react-router/;
const routerModule =
  /\/packages\/router\/|\/packages\/react\/dist\/router\.js|\/react-router(?:-dom)?\//;
const scenarios: Scenario[] = [
  {
    name: 'Explicit React ownership',
    entry: 'apps/ownership/src/client.tsx',
    included: ['@joinbud/react', '@joinbud/di', '@joinbud/signals'],
    budgetKiB: 15,
    absent: routerCode,
  },
  {
    name: 'Optional recursive forms',
    entry: 'apps/invoice/src/forms-binding-size.ts',
    included: ['@joinbud/forms'],
    budgetKiB: 20,
  },
  {
    name: 'Invoice router and React outlets',
    entry: 'apps/invoice/src/client.tsx',
    included: ['@joinbud/router', '@joinbud/react/router'],
    present: /popstate/,
    budgetKiB: 12,
  },
];
async function inspect(scenario: Scenario, integrated: boolean) {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'error',
    build: {
      target: 'es2023',
      write: false,
      minify: 'oxc',
      sourcemap: false,
      rolldownOptions: {
        input: resolve(root, scenario.entry),
        preserveEntrySignatures: 'strict',
        output: { format: 'es', entryFileNames: 'entry.js', chunkFileNames: '[name].js' },
        external: (id) =>
          /^(react|react-dom)(\/|$)/.test(id) ||
          (id.startsWith('@joinbud/') &&
            !(integrated && scenario.included.some((p) => id === p || id.startsWith(`${p}/`)))),
      },
    },
  });
  if (!('output' in result)) throw new Error('Expected one bundle result');
  const chunks = result.output.filter((asset) => asset.type === 'chunk');
  assert(chunks.length);
  const packages = new Set<string>();
  const code = chunks.map((chunk) => chunk.code).join('\n');
  if (scenario.absent) {
    assert(
      !scenario.absent.test(code),
      `${scenario.name} bundles router code: ${code.match(scenario.absent)?.[0]}`,
    );
    for (const chunk of chunks)
      for (const id of Object.keys(chunk.modules))
        assert(!routerModule.test(id.replaceAll('\\', '/')), `${scenario.name} bundles ${id}`);
  }
  if (integrated && scenario.present)
    assert(scenario.present.test(code), `${scenario.name} should contain ${scenario.present}`);
  const files = chunks.map((chunk) => {
    for (const id of Object.keys(chunk.modules)) {
      const pkg = id.replaceAll('\\', '/').match(/\/packages\/([^/]+)\/dist\//)?.[1];
      if (pkg) packages.add(`@joinbud/${pkg}`);
    }
    return {
      name: chunk.fileName,
      bytes: Buffer.byteLength(chunk.code),
      gzip: gzipSync(chunk.code, { level: 9 }).length,
      sha256: createHash('sha256').update(chunk.code).digest('hex'),
    };
  });
  assert.deepEqual(
    [...packages].sort(),
    integrated ? scenario.included.map((p) => p.split('/').slice(0, 2).join('/')).sort() : [],
  );
  return {
    packages: [...packages].sort(),
    files,
    bytes: files.reduce((n, f) => n + f.bytes, 0),
    gzip: files.reduce((n, f) => n + f.gzip, 0),
  };
}
const results = [];
for (const scenario of scenarios) {
  const external = await inspect(scenario, false),
    bundled = await inspect(scenario, true);
  const increment = bundled.gzip - external.gzip;
  assert(increment > 0);
  results.push({
    ...scenario,
    external,
    bundled,
    increment,
    withinBudget: scenario.budgetKiB === undefined ? null : increment <= scenario.budgetKiB * 1024,
  });
  console.log(
    `${scenario.name}: ${increment} incremental gzip bytes${scenario.budgetKiB ? ` / ${scenario.budgetKiB} KiB` : ''}`,
  );
}

const formBaselineGzip = 9141;
// React and react-dom are part of these audit bundles, so the figure is not an increment.
const formUITextBudget = 16_250;
const formBundles = [];
for (const [kind, entry] of [
  ['core', 'apps/invoice/src/forms-size.ts'],
  ['binding', 'apps/invoice/src/forms-binding-size.ts'],
  ['ui', 'apps/invoice/src/Editor.tsx'],
  ['ui-text', 'apps/invoice/src/forms-ui-text-size.tsx'],
] as const) {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'error',
    build: {
      target: 'es2023',
      write: false,
      minify: 'oxc',
      sourcemap: false,
      rolldownOptions: { input: resolve(root, entry) },
    },
  });
  assert('output' in result);
  const chunks = result.output.filter((asset) => asset.type === 'chunk');
  const modules = chunks.flatMap((chunk) =>
    Object.keys(chunk.modules).map((id) => id.replaceAll('\\', '/')),
  );
  const ui = modules.filter((id) => /\/packages\/forms\/dist\/ui\//.test(id));
  const css = result.output.filter((asset) => asset.fileName.endsWith('.css'));
  const usesUI = kind === 'ui' || kind === 'ui-text';
  assert.equal(ui.length > 0, usesUI, `Unexpected Forms UI modules in ${kind}`);
  assert.equal(css.length > 0, kind === 'ui', `Unexpected CSS assets in ${kind}`);
  if (kind === 'core') {
    assert(!modules.some((id) => /\/packages\/react\/|(?:^|\/)react(?:-dom)?(?:[@/]|$)/.test(id)));
  }
  const gzip = chunks.reduce((sum, chunk) => sum + gzipSync(chunk.code, { level: 9 }).length, 0);
  // Code loaded with the page: the entry chunk and every chunk it imports statically. Widgets
  // that load on first use are in the remaining chunks.
  const initial = new Set(chunks.filter((chunk) => chunk.isEntry));
  for (const chunk of initial)
    for (const name of chunk.imports) {
      const imported = chunks.find((candidate) => candidate.fileName === name);
      if (imported) initial.add(imported);
    }
  const initialGzip = [...initial].reduce(
    (sum, chunk) => sum + gzipSync(chunk.code, { level: 9 }).length,
    0,
  );
  if (kind === 'ui-text') {
    const eager = [...initial].flatMap((chunk) => Object.keys(chunk.modules));
    const deferred = /\/forms\/dist\/ui\/widgets\/(?:input\/date|rich-text|matrix|choice\/select)/;
    assert(!eager.some((id) => deferred.test(id.replaceAll('\\', '/'))), 'Deferred widget loaded');
    assert(
      initialGzip <= formUITextBudget,
      `Text-only Form UI loads ${initialGzip} gzip bytes; the budget is ${formUITextBudget}`,
    );
    console.log(`Form UI, text fields only: ${initialGzip} gzip bytes / ${formUITextBudget}`);
  }
  formBundles.push({
    kind,
    gzip,
    initialGzip,
    css: css.map((asset) => asset.fileName),
    uiModules: ui.length,
  });
  if (kind === 'core')
    console.log(`Forms core: ${gzip} gzip bytes (${gzip - formBaselineGzip} vs pre-UI fixture)`);
}
const git = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root });
assert.equal(git.exitCode, 0);
await mkdir(resolve(root, 'test-results'), { recursive: true });
await writeFile(
  resolve(root, 'test-results/size.json'),
  `${JSON.stringify({ head: git.stdout.toString().trim(), bun: Bun.version, vite: viteVersion, method: 'Identical production fixture built twice using Vite/Rolldown, minified ES2023 ESM. React/DOM and unmeasured Joinbud packages are external for the incremental checks. Forms entry audits include their runtime dependencies. No source maps.', results, formBaselineGzip, formBundles }, null, 2)}\n`,
);
if (results.some((r) => r.withinBudget === false))
  throw new Error(
    'A provisional browser size budget was exceeded; review the result before release',
  );
