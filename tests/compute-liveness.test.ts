import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { createCompilerHost } from '../packages/compiler/src/index';
import { joinbud } from '../packages/vite/src/index';

// Iteration 2.0: a native export is part of a build only when code that survives bundling
// calls it (DCE-01). Every case runs the real plugin and inspects the real output.
const root = resolve(import.meta.dirname, 'fixtures/compute');
const crate = resolve(import.meta.dirname, '../compute/fixtures/accounting');
const TOTAL = 'accounting#calculate_total';
const AVERAGE = 'accounting#calculate_average';

interface Manifest {
  abi: number;
  target: string;
  exports: { id: string; module: string; reason: string }[];
}

async function bundle(entry: string, library = false) {
  const output = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    define: { __JB_FIXTURE_FEATURE__: 'false' },
    plugins: [joinbud({ compute: [crate] })],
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
});

test('A-32: dynamic access keeps everything that could be called', async () => {
  expect(live((await bundle('escaped.js')).manifest)).toEqual([AVERAGE, TOTAL]);
});

test('a lazy route keeps the exports only it calls', async () => {
  expect(live((await bundle('lazy.js')).manifest)).toEqual([AVERAGE]);
});

test('a runtime flag keeps both branches', async () => {
  expect(live((await bundle('runtime-flag.js')).manifest)).toEqual([AVERAGE, TOTAL]);
});

test('A-33: a library build keeps its public compute exports', async () => {
  const { manifest } = await bundle('library.js', true);
  expect(live(manifest)).toEqual([AVERAGE, TOTAL]);
  expect(manifest?.exports.every((e) => e.reason === 'public-library-export')).toBe(true);
});

test('an unknown compute module fails the build with a hint', async () => {
  const attempt = build({
    root,
    configFile: false,
    logLevel: 'silent',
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
});

// The generated entry is compiled for WebAssembly and its export list read back. This needs
// the wasm32 target that compute/rust-toolchain.toml declares; without it the test says so
// and passes, so the default toolchain job stays free of any WASM target (PH-01).
test('A-34, A-35: the linked artifact exports the live set and nothing else', async () => {
  const proof = resolve(crate, '../../target/entry-proof');
  mkdirSync(join(proof, 'src'), { recursive: true });
  const host = createCompilerHost();
  try {
    const source = await host.computeEntry(crate, [TOTAL], host.beginBuild());
    writeFileSync(join(proof, 'src/lib.rs'), source);
  } finally {
    host.close();
  }
  writeFileSync(
    join(proof, 'Cargo.toml'),
    `[workspace]\n\n[package]\nname = "entry-proof"\nversion = "0.0.0"\nedition = "2024"\n\n[lib]\ncrate-type = ["cdylib"]\n\n[dependencies]\naccounting = { path = ${JSON.stringify(crate)} }\n`,
  );
  try {
    execFileSync(
      'cargo',
      ['build', '--release', '--target', 'wasm32-unknown-unknown', '--target-dir', 'target'],
      { cwd: proof, stdio: 'pipe' },
    );
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? error);
    if (
      /can't find crate for `(?:core|std)`|rustup target add|is not installed|could not download/.test(
        stderr,
      )
    ) {
      console.warn('Skipped: the wasm32-unknown-unknown target is not installed.');
      return;
    }
    throw new Error(stderr);
  }
  const wasm = readFileSync(join(proof, 'target/wasm32-unknown-unknown/release/entry_proof.wasm'));
  const exported = WebAssembly.Module.exports(new WebAssembly.Module(wasm))
    .filter((e) => e.kind === 'function')
    .map((e) => e.name);
  // One wrapper for the one live binding. The other eligible function, the private helper it
  // would have needed and the ineligible public function are not exports.
  expect(exported).toEqual([TOTAL]);
}, 300_000);
