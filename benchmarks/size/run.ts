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
}
const scenarios: Scenario[] = [
  {
    name: 'Explicit React ownership',
    entry: 'apps/ownership/src/client.tsx',
    included: ['@joinbud/react', '@joinbud/di', '@joinbud/signals'],
    budgetKiB: 15,
  },
  {
    name: 'Optional recursive forms',
    entry: 'apps/invoice/src/Editor.tsx',
    included: ['@joinbud/forms'],
    budgetKiB: 20,
  },
  {
    name: 'Invoice router and React outlets',
    entry: 'apps/invoice/src/client.tsx',
    included: ['@joinbud/router', '@joinbud/react/router'],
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
const git = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root });
assert.equal(git.exitCode, 0);
await mkdir(resolve(root, 'test-results'), { recursive: true });
await writeFile(
  resolve(root, 'test-results/size.json'),
  `${JSON.stringify({ head: git.stdout.toString().trim(), bun: Bun.version, vite: viteVersion, method: 'Identical production fixture built twice using Vite/Rolldown, minified ES2023 ESM. React/DOM and unmeasured Joinbud packages are external. Subtract the external build from the integrated build after gzip level 9 per chunk. No source maps or external library bytes.', results }, null, 2)}\n`,
);
if (results.some((r) => r.withinBudget === false))
  throw new Error(
    'A provisional browser size budget was exceeded; review the result before release',
  );
