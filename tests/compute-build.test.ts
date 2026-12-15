import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { joinbud } from '../packages/vite/src/index';
import { crate } from './compute-build';

// Iteration 2.2 (A-35, A-36, DCE-04, DCE-05): the production build compiles one module for
// exactly the bindings the final bundle calls, and publishes nothing when they disagree.
const root = resolve(import.meta.dirname, 'fixtures/compute');
const runtime = resolve(import.meta.dirname, '../packages/compute/src/index.ts');
const dist = resolve(crate, '../../target/tests/dist');
const TOTAL = 'accounting#calculate_total';
const AVERAGE = 'accounting#calculate_average';

async function produce(
  name: string,
  entry: string,
  extra: { ssr?: boolean; plugins?: Plugin[] } = {},
) {
  const outDir = join(dist, name);
  rmSync(outDir, { recursive: true, force: true });
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@joinbud/compute': runtime } },
    plugins: [joinbud({ compute: [crate] }), ...(extra.plugins ?? [])],
    build: {
      outDir,
      emptyOutDir: true,
      ...(extra.ssr ? { ssr: join(root, entry) } : { rollupOptions: { input: join(root, entry) } }),
    },
  });
  const files = (readdirSync(outDir, { recursive: true }) as string[]).map((f) =>
    f.replaceAll('\\', '/'),
  );
  const manifestPath = join(outDir, 'joinbud/compute-manifest.json');
  const manifest = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, 'utf8'))
    : undefined;
  return { outDir, files, manifest };
}

const functions = (wasm: BufferSource) =>
  WebAssembly.Module.exports(new WebAssembly.Module(wasm))
    .filter((e) => e.kind === 'function')
    .map((e) => e.name)
    .sort();

test('a production build compiles one module for the live set and the built app calls it', async () => {
  const { outDir, files, manifest } = await produce('app', 'app.js');
  expect(manifest.exports.map((e: { id: string }) => e.id)).toEqual([TOTAL]);
  const { file, sha256, bytes, toolchain } = manifest.artifact;
  expect(files.filter((f) => f.endsWith('.wasm'))).toEqual([file]);
  const wasm = readFileSync(join(outDir, file));
  // The manifest describes the artifact that was written.
  expect(createHash('sha256').update(wasm).digest('hex')).toBe(sha256);
  expect(wasm.length).toBe(bytes);
  expect(toolchain).toStartWith('rustc ');
  // A-35: one artifact. `scale` was imported but only an uncalled function used it.
  expect(functions(wasm)).toEqual([TOTAL, 'jb_alloc', 'jb_free']);
  // The bundle refers to that exact file, so both belong to one build.
  // The output also holds the compute worker script; the application is the other chunk.
  const chunk = files.find(
    (f) => f.endsWith('.js') && readFileSync(join(outDir, f), 'utf8').includes('joinbudFixture'),
  ) as string;
  const code = readFileSync(join(outDir, chunk), 'utf8');
  expect(code).toContain(file.split('/').pop() as string);
  expect(code).not.toContain('accounting#scale');

  // Run the built application. It fetches its module by URL; serve that from the output.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | string) => {
    const path = new URL(String(input)).pathname;
    return new Response(readFileSync(join(outDir, path)));
  }) as typeof fetch;
  try {
    await import(join(outDir, chunk));
    const app = (globalThis as { joinbudFixture?: { total(i: unknown): Promise<unknown> } })
      .joinbudFixture;
    expect(await app?.total({ quantity: 3, unitPriceMinor: 400n })).toEqual({ totalMinor: 1200n });
  } finally {
    globalThis.fetch = realFetch;
  }

  // Building again yields the same artifact.
  const again = await produce('app-again', 'app.js');
  expect(again.manifest.artifact.sha256).toBe(sha256);
}, 300_000);

test('DCE-05: with no live binding the output directory has no compute files', async () => {
  const { files, manifest } = await produce('none', 'greeting-only.js');
  expect(manifest).toBeUndefined();
  // No module, no manifest, and no compute worker script either.
  expect(files.filter((f) => /wasm|compute|worker/.test(f))).toEqual([]);
}, 300_000);

test('DCE-04: browser and server builds of one source carry only their own bindings', async () => {
  const client = await produce('split-client', 'split.js');
  const server = await produce('split-server', 'split.js', { ssr: true });
  expect(client.manifest.exports.map((e: { id: string }) => e.id)).toEqual([TOTAL]);
  expect(client.manifest.environment).toBe('client');
  expect(server.manifest.exports.map((e: { id: string }) => e.id)).toEqual([AVERAGE]);
  expect(server.manifest.environment).toBe('ssr');
  // The server-only function is not an export of the browser module.
  const wasm = readFileSync(join(client.outDir, client.manifest.artifact.file));
  expect(functions(wasm)).toEqual([TOTAL, 'jb_alloc', 'jb_free']);
  // The server build carries its own module inside the bundle and runs it without a fetch.
  expect(server.manifest.artifact.file).toBeNull();
  expect(server.files.filter((f) => f.endsWith('.wasm'))).toEqual([]);
  const entry = server.files.find((f) => /^split\.m?js$/.test(f)) as string;
  await import(join(server.outDir, entry));
  const run = (globalThis as { joinbudSplit?: () => Promise<unknown> }).joinbudSplit;
  expect(await run?.()).toBe(2);
}, 300_000);

test('A-36: a final build whose live set differs from the analysis build publishes nothing', async () => {
  // The module is linked for the analysis pass's set. This plugin makes the second pass
  // call an extra binding, which that module would not export.
  let loads = 0;
  const flip: Plugin = {
    name: 'flip',
    resolveId: (id) => (id === 'virtual:flip' ? '\0flip' : undefined),
    load(id) {
      if (id !== '\0flip') return;
      const extra = loads++ ? 'globalThis.b = () => calculateAverage([1]);' : '';
      return `import { calculateAverage, calculateTotal } from 'virtual:joinbud/compute/accounting';
        globalThis.a = () => calculateTotal({ quantity: 1, unitPriceMinor: 1n }); ${extra}`;
    },
  };
  const entry: Plugin = {
    name: 'entry',
    resolveId: (id) => (id.endsWith('flip-entry.js') ? '\0flip-entry' : undefined),
    load: (id) => (id === '\0flip-entry' ? "import 'virtual:flip';" : undefined),
  };
  const attempt = produce('flip', 'flip-entry.js', { plugins: [flip, entry] });
  await expect(attempt).rejects.toThrow('The compute live set changed between the analysis build');
  expect(existsSync(join(dist, 'flip/joinbud/compute-manifest.json'))).toBe(false);
}, 300_000);
