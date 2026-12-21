// A-57, A-58: pack every Delta package as npm would publish it, install the tarballs into a
// fresh project, and use them there: type-check every entry under two module resolutions,
// run the core in Node, and check that a scalar-only import bundles no collection code.
//
//   bun scripts/delta/pack-smoke.ts
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '../..');
const PACKAGES = ['delta', 'delta-react', 'delta-angular', 'delta-preact', 'delta-vue'];
const scratch = mkdtempSync(join(tmpdir(), 'delta-pack-'));
const run = (cwd: string, ...command: string[]) => {
  const result = Bun.spawnSync(command, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const out = result.stdout.toString() + result.stderr.toString();
  assert.equal(result.exitCode, 0, `${command.join(' ')} failed in ${cwd}:\n${out}`);
  return out;
};
const versionOf = (dir: string) =>
  JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8'));

// 1. Pack.
const tarballs: Record<string, string> = {};
for (const dir of PACKAGES) {
  run(join(root, 'packages', dir), 'bun', 'run', 'build');
  const out = run(
    join(root, 'packages', dir),
    'bun',
    'pm',
    'pack',
    '--quiet',
    '--ignore-scripts',
    '--destination',
    scratch,
  );
  const name = out.trim().split('\n').at(-1)?.trim() as string;
  const tarball = name.startsWith('/') ? name : join(scratch, name);
  const listing = run(scratch, 'tar', '-tzf', tarball).trim().split('\n');
  const unexpected = listing.filter(
    (file) => !/^package\/(dist\/|README\.md$|LICENSE-(MIT|APACHE)$|package\.json$)/.test(file),
  );
  assert.deepEqual(
    unexpected,
    [],
    `${dir}: tarball holds only dist, README, licences and package.json`,
  );
  assert(
    !listing.some((file) => /\.test\.|fixture|bench/.test(file)),
    `${dir}: no tests, fixtures or benchmarks`,
  );
  const manifest = JSON.parse(run(scratch, 'tar', '-xOzf', tarball, 'package/package.json'));
  assert(
    !JSON.stringify(manifest).includes('workspace:'),
    `${dir}: workspace: ranges are resolved`,
  );
  assert.equal(manifest.dependencies, undefined, `${dir}: no runtime dependencies`);
  tarballs[manifest.name] = tarball;
}
assert.equal(
  versionOf('delta').private,
  true,
  'still private: publishing is the owner decision (ADR-33)',
);

// 2. A fresh consumer project.
const app = join(scratch, 'consumer');
run(scratch, 'mkdir', 'consumer');
const pins = JSON.parse(
  readFileSync(join(root, 'packages/delta-angular/package.json'), 'utf8'),
).devDependencies;
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify(
    {
      name: 'delta-consumer',
      private: true,
      type: 'module',
      dependencies: {
        ...Object.fromEntries(
          Object.entries(tarballs).map(([name, file]) => [name, `file:${file}`]),
        ),
        react: '19.3.1',
        'react-dom': '19.3.1',
        preact: '11.3.0',
        vue: '3.5.48',
        '@angular/core': pins['@angular/core'],
        rxjs: pins.rxjs,
        typescript: '7.0.2',
        '@types/react': '19.3.3',
      },
    },
    null,
    2,
  ),
);
run(app, 'bun', 'install');

writeFileSync(
  join(app, 'use.ts'),
  `import { batch, computed, createReactiveScope, effect, flushEffects, observe, signal, type ReadonlySignal } from '@joinbud/delta';
import { atom, createAtomStore } from '@joinbud/delta/atoms';
import { collection, joinKey } from '@joinbud/delta/collections';
import { graph, inspect, whyUpdated } from '@joinbud/delta/devtools';
import { resource } from '@joinbud/delta/resources';
import { store } from '@joinbud/delta/store';
import { transaction } from '@joinbud/delta/transaction';
import { useDeltaRow, useDeltaValue } from '@joinbud/delta-react';
import { fromAngularSignal, toAngularSignal } from '@joinbud/delta-angular';
import { useDeltaValue as usePreactValue } from '@joinbud/delta-preact';
import { toVueRef, toVueRow } from '@joinbud/delta-vue';

interface Line { id: string; quantity: number; unitPriceMinor: number }
const invoice = store({ taxBasisPoints: 1800 });
const items = collection({ key: (line: Line) => line.id, initial: [{ id: 'A', quantity: 2, unitPriceMinor: 5000 }, { id: 'B', quantity: 1, unitPriceMinor: 10000 }] });
const discount = signal(0);
const subtotal = items.sum((line) => line.quantity * line.unitPriceMinor);
const base = computed(() => subtotal() - discount());
const tax = computed(() => Math.round((base() * invoice.field('taxBasisPoints')()) / 10000));
const total: ReadonlySignal<number> = computed(() => base() + tax());
batch(() => {
  items.patch('A', { quantity: 3 });
  discount.set(500);
});
transaction(() => items.insert({ id: 'C', quantity: 1, unitPriceMinor: 0 }));
const count = createAtomStore().bind(atom(1));
const scope = createReactiveScope();
scope.activate();
let seen = 0;
scope.run(() => {
  effect(() => void (seen = total()));
  resource({ source: () => 'x', load: (x) => x });
});
flushEffects(scope);
const stop = observe(total, () => {});
stop();
const log: string[] = [];
whyUpdated(total, (reason) => log.push(...reason.changed))();
// Type-level checks: adapters are callable with Delta values.
type Unused = [typeof useDeltaRow, typeof useDeltaValue, typeof fromAngularSignal, typeof toAngularSignal, typeof usePreactValue, typeof toVueRef, typeof toVueRow];
scope.dispose();
export const result = { total: total(), seen, count: count(), key: joinKey('a', 'b'), connected: graph([total]).length > 3, observed: inspect(total).observed };
export type { Unused };
`,
);
writeFileSync(
  join(app, 'run.mjs'),
  "import { result } from './use.js';\nconsole.log(JSON.stringify(result));\n",
);
for (const moduleResolution of ['bundler', 'nodenext']) {
  const module = moduleResolution === 'bundler' ? 'esnext' : 'nodenext';
  run(
    app,
    'bunx',
    'tsc',
    '--noEmit',
    '--strict',
    '--skipLibCheck',
    'false',
    '--target',
    'es2023',
    '--lib',
    'es2023,dom',
    '--module',
    module,
    '--moduleResolution',
    moduleResolution,
    '--types',
    '',
    'use.ts',
  );
}
// 3. Run it in Node from compiled JavaScript.
run(
  app,
  'bunx',
  'tsc',
  '--strict',
  '--skipLibCheck',
  '--target',
  'es2023',
  '--lib',
  'es2023,dom',
  '--module',
  'nodenext',
  '--moduleResolution',
  'nodenext',
  '--types',
  '',
  'use.ts',
);
const output = JSON.parse(run(app, 'node', 'run.mjs').trim());
assert.deepEqual(output, {
  total: 28910,
  seen: 28910,
  count: 1,
  key: '["a","b"]',
  connected: true,
  observed: false,
});

// 4. Bundle isolation: a scalar import carries no collection, store or transaction code.
writeFileSync(
  join(app, 'scalar.ts'),
  "export { signal, computed, batch } from '@joinbud/delta';\n",
);
const built = await Bun.build({ entrypoints: [join(app, 'scalar.ts')], minify: true, root: app });
assert(built.success, 'scalar bundle builds');
const code = await (built.outputs[0] as Blob).text();
for (const marker of ['Duplicate key', 'Transactions cannot be nested', 'A store requires'])
  assert(!code.includes(marker), `scalar bundle contains "${marker}"`);

console.log(
  `delta pack smoke: ${Object.keys(tarballs).length} packages packed, installed, type-checked twice, run in Node, scalar bundle isolated`,
);
