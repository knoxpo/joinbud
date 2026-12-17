import { expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { joinbud } from '../packages/vite/src/index';
import { compileEntry, crate } from './compute-build';

// Iteration 2.0: a native export is part of a build only when code that survives bundling
// calls it (DCE-01). Every case runs the real plugin and inspects the real output.
const root = resolve(import.meta.dirname, 'fixtures/compute');
// An application installs @joinbud/compute; the fixture directory has no node_modules.
const runtime = resolve(import.meta.dirname, '../packages/compute/src/index.ts');
const TOTAL = 'accounting#calculate_total';
const AVERAGE = 'accounting#calculate_average';

interface Manifest {
  abi: number;
  target: string;
  exports: { id: string; module: string; reason: string }[];
}

async function bundle(entry: string, library = false, transforms = false) {
  const output = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: {
        '@joinbud/compute': runtime,
        '@joinbud/signals': resolve(import.meta.dirname, '../packages/signals/src/index.ts'),
        '@joinbud/di': resolve(import.meta.dirname, '../packages/di/src/index.ts'),
      },
    },
    define: { __JB_FIXTURE_FEATURE__: 'false' },
    plugins: [joinbud({ compute: [crate], transforms })],
    build: {
      write: false,
      minify: true,
      ...(library
        ? { lib: { entry: join(root, entry), formats: ['es'] } }
        : { rollupOptions: { input: join(root, entry) } }),
    },
  });
  const files = (Array.isArray(output) ? output : [output]).flatMap((o) =>
    'output' in o ? o.output : [],
  );
  const code = files.map((f) => (f.type === 'chunk' ? f.code : '')).join('\n');
  const asset = files.find((f) => f.fileName === 'joinbud/compute-manifest.json');
  const manifest: Manifest | undefined =
    asset?.type === 'asset' ? JSON.parse(String(asset.source)) : undefined;
  return { code, manifest, names: files.map((f) => f.fileName) };
}

const live = (manifest: Manifest | undefined) => (manifest?.exports ?? []).map((e) => e.id).sort();

for (const [entry, why] of [
  ['unused-import.js', 'A-28 an import that is never used'],
  ['dead-chain.js', 'A-29 a call behind an uncalled function and a re-export chain'],
  ['greeting-only.js', 'PRD 14.2 only the pure export is reachable'],
  ['false-branch.js', 'a branch the build defines make literally false'],
] as const) {
  test(`no compute output at all: ${why}`, async () => {
    const { code, manifest, names } = await bundle(entry);
    expect(manifest).toBeUndefined();
    // DCE-05: no binding, no runtime, no assets.
    expect(code).not.toContain('accounting#');
    expect(code).not.toContain('BACKEND_UNAVAILABLE');
    expect(names.filter((n) => /wasm|compute|worker/i.test(n))).toEqual([]);
  });
}

test('PRD 14.2: a caller reached from a handler keeps exactly its export', async () => {
  const { code, manifest } = await bundle('live-handler.js');
  expect(live(manifest)).toEqual([TOTAL]);
  expect(manifest?.exports[0].reason).toBe('retained-code');
  expect(manifest?.target).toBe('wasm32-unknown-unknown');
  // The minified output must still carry the id the liveness scan relies on.
  expect(code).toContain(TOTAL);
  expect(code).not.toContain(AVERAGE);
}, 300_000);

test('an id is live only as a whole: not inside a longer module, function or path', async () => {
  const { liveComputeExports } = await import('../packages/compiler/src/compute');
  const crates = ['b', 'ab'].map((module) => ({
    root: '',
    found: {
      abi: 2,
      module,
      exports: ['scale', 'scale_all', 'scale::deep'].map((name) => ({ id: `${module}#${name}` })),
    },
  })) as never;
  const live = (code: string) => liveComputeExports(crates, code).map((e) => e.id);
  expect(live('call("ab#scale", s)')).toEqual(['ab#scale']);
  expect(live('call("b#scale_all", s)')).toEqual(['b#scale_all']);
  expect(live('call("b#scale::deep", s)')).toEqual(['b#scale::deep']);
});

test('A-32: dynamic access keeps everything that could be called', async () => {
  expect(live((await bundle('escaped.js')).manifest)).toEqual([
    'accounting#area',
    AVERAGE,
    TOTAL,
    'accounting#discounted',
    'accounting#echo',
    'accounting#explode',
    'accounting#keep_values',
    'accounting#kept_average',
    'accounting#scale',
    'accounting#scaled',
    'accounting#spin',
    'accounting#tally',
  ]);
}, 300_000);

test('A-32: a call made only inside an effect is kept', async () => {
  expect(live((await bundle('effect.js')).manifest)).toEqual([AVERAGE]);
}, 300_000);

test('A-30: a dead service and an unread computed keep nothing; a registered service is retained', async () => {
  const dead = await bundle('dead-service.js', false, true);
  expect(dead.manifest).toBeUndefined();
  expect(dead.code).not.toContain('accounting#');
  // Without the compiler's proof the bundler has to keep both descriptors.
  expect(live((await bundle('dead-service.js')).manifest)).toEqual([AVERAGE, TOTAL]);
  expect(live((await bundle('registered-service.js', false, true)).manifest)).toEqual([AVERAGE]);
}, 300_000);

test('A-31: an unreachable member of a live service is pruned; an escaped instance keeps all', async () => {
  const pruned = await bundle('live-service.js', false, true);
  expect(live(pruned.manifest)).toEqual([TOTAL]);
  expect(live((await bundle('escaped-service.js', false, true)).manifest)).toEqual([
    AVERAGE,
    TOTAL,
  ]);
}, 300_000);

test('A-31 across modules: a service every importer only injects is pruned; any other use keeps all', async () => {
  const pruned = await bundle('cross-service.js', false, true);
  expect(live(pruned.manifest)).toEqual([TOTAL]);
  for (const entry of ['escaped', 'lazy', 'barrel'])
    expect([
      entry,
      live((await bundle(`cross-service-${entry}.js`, false, true)).manifest),
    ]).toEqual([entry, [AVERAGE, TOTAL]]);
  // Without the compiler nothing is proven.
  expect(live((await bundle('cross-service.js')).manifest)).toEqual([AVERAGE, TOTAL]);
}, 600_000);

test('the synchronous form alone keeps its export live, and only that one', async () => {
  expect(live((await bundle('sync-only.js')).manifest)).toEqual([TOTAL]);
}, 300_000);

test('a lazy route keeps the exports only it calls', async () => {
  expect(live((await bundle('lazy.js')).manifest)).toEqual([AVERAGE]);
}, 300_000);

test('a runtime flag keeps both branches', async () => {
  expect(live((await bundle('runtime-flag.js')).manifest)).toEqual([AVERAGE, TOTAL]);
}, 300_000);

test('A-33: a library build keeps its public compute exports', async () => {
  const { manifest } = await bundle('library.js', true);
  expect(live(manifest)).toEqual([AVERAGE, TOTAL]);
  expect(manifest?.exports.every((e) => e.reason === 'public-library-export')).toBe(true);
}, 300_000);

test('an unknown compute module fails the build with a hint', async () => {
  const attempt = build({
    root,
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@joinbud/compute': runtime } },
    plugins: [
      joinbud({ compute: [crate] }),
      {
        name: 'entry',
        resolveId: (id) => (id === 'entry' ? '\0entry' : undefined),
        load: (id) => (id === '\0entry' ? "import 'virtual:joinbud/compute/missing';" : undefined),
      },
    ],
    build: { write: false, rollupOptions: { input: 'entry' } },
  });
  expect(attempt).rejects.toThrow('Unknown compute module "missing"');
}, 300_000);

// The generated entry is compiled for WebAssembly and its export list read back.
test('A-34, A-35: the linked artifact exports the live set and nothing else', async () => {
  const wasm = await compileEntry('one-export', [TOTAL]);
  if (!wasm) return;
  const exported = WebAssembly.Module.exports(new WebAssembly.Module(wasm))
    .filter((e) => e.kind === 'function')
    .map((e) => e.name)
    .sort();
  // One wrapper for the one live binding, plus the two buffer functions every entry has.
  // The other eligible functions, the private helper and the ineligible public function
  // are not exports.
  expect(exported).toEqual([TOTAL, 'jb_alloc', 'jb_free']);
  expect(WebAssembly.Module.imports(new WebAssembly.Module(wasm))).toEqual([]);
}, 300_000);
