import { expect, test } from 'bun:test';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import {
  type ComputeSignature,
  call,
  invoke,
  isComputeError,
  onComputeGeneration,
  provideCompute,
  registerCompute,
} from '../packages/compute/dist/index.js';
import { computeResource } from '../packages/compute/dist/resource.js';
import { createReactiveScope } from '../packages/signals/dist/index.js';
import { joinbud } from '../packages/vite/src/index';
import { compileEntry, variantCrate } from './compute-build';

// Iteration 2.6 (A-39): editing Rust while the application runs. Only the newest complete
// generation is used, a failed rebuild keeps the previous one, results from replaced code
// are not delivered and calls are never replayed.
const SCALE: ComputeSignature = [['i64', 'u32'], 'i64', 'string'];
const SPIN: ComputeSignature = [['u32'], 'u64', null];
const plusOne = (source: string) =>
  source.replace(
    'checked(value, i64::from(factor)).ok_or_else',
    'checked(value, i64::from(factor)).map(|v| v + 1).ok_or_else',
  );
const code = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (error: { code: string }) => error.code,
  );
const settle = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

test('runtime: stable proxies, newest generation wins, stale work is dropped and never replayed', async () => {
  const first = await compileEntry('contract', 'all');
  if (!first) return;
  const second = await compileEntry('hmr-plus-one', 'all', variantCrate('hmr-plus-one', plusOne));
  if (!second) return;
  const signatures = { 'accounting#scale': SCALE, 'accounting#spin': SPIN };
  const generations: number[] = [];
  const stop = onComputeGeneration((_, generation) => generations.push(generation));

  registerCompute('hmr', 1, () => first, signatures);
  // The proxy an importer holds: it names the module and export, not a generation.
  const scale = (value: bigint, factor: number) =>
    invoke('hmr', 'accounting#scale', [value, factor]);
  expect(await scale(2n, 3)).toBe(6n);

  // A query owned by a scope recomputes on a new generation; this counts its runs.
  let queries = 0;
  const owner = createReactiveScope();
  const query = computeResource({
    owner,
    params: () => 5n,
    compute: (value: bigint) => {
      queries++;
      return scale(value, 2) as Promise<bigint>;
    },
  });
  owner.activate();
  query.activate();
  await settle();
  expect([query.value(), queries]).toEqual([10n, 1]);

  // A call in flight when the module is replaced: the old work is stopped, the result is
  // not delivered, and nothing runs it again.
  let mutations = 0;
  const mutate = () => {
    mutations++;
    return invoke('hmr', 'accounting#spin', [4_000_000_000], { background: true });
  };
  const pending = mutate();
  const inFlight = code(pending);
  await settle(50);
  const started = performance.now();
  registerCompute('hmr', 2, () => second, signatures);
  expect(await inFlight).toBe('CANCELLED');
  // The error names the generation the call ran on.
  expect(await pending.catch((error) => [isComputeError(error), error.generation])).toEqual([
    true,
    1,
  ]);
  expect(performance.now() - started).toBeLessThan(1500);
  expect(mutations).toBe(1);

  // The same proxy now reaches the new code, and the query was computed again with it.
  expect(await scale(2n, 3)).toBe(7n);
  await settle(50);
  expect([query.value(), queries]).toEqual([11n, 2]);

  // A slow rebuild finishing late cannot replace a newer generation.
  registerCompute('hmr', 1, () => first, signatures);
  expect(await scale(2n, 3)).toBe(7n);
  expect(generations).toEqual([1, 2]);

  // A signature break: the old caller's arguments are checked against the new contract.
  registerCompute('hmr', 3, () => second, {
    'accounting#scale': [['i64', 'u32', 'bool'], 'i64', 'string'],
  });
  expect(await code(scale(2n, 3))).toBe('INPUT_INVALID');
  // A removed export is reported, not called.
  expect(await code(invoke('hmr', 'accounting#spin', [1]))).toBe('BACKEND_UNAVAILABLE');
  stop();
  owner.dispose();
}, 600_000);

test('dev server: served module, rebuild on save, failure keeps the last good generation, rapid saves', async () => {
  const probe = await compileEntry('contract', 'all');
  if (!probe) return;
  const crate = variantCrate('hmr-dev');
  const source = join(crate, 'src/lib.rs');
  // A Windows checkout may hold CRLF; the replacements below match LF.
  const original = readFileSync(source, 'utf8').replaceAll('\r\n', '\n');
  const events: { generation: number; error?: string }[] = [];
  let overlays = 0;
  const server = await createServer({
    root: resolve(import.meta.dirname, 'fixtures/compute'),
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: {
        '@joinbud/compute': resolve(import.meta.dirname, '../packages/compute/dist/index.js'),
      },
    },
    plugins: [joinbud({ compute: [crate] })],
    server: { port: 0, host: '127.0.0.1', watch: { usePolling: true, interval: 50 } },
  });
  const send = server.ws.send.bind(server.ws);
  server.ws.send = ((payload: {
    event?: string;
    data?: { generation: number; error?: string };
  }) => {
    if (payload?.event === 'joinbud:compute' && payload.data) events.push(payload.data);
    if ((payload as { type?: string }).type === 'error') overlays++;
    return (send as (p: unknown) => void)(payload);
  }) as typeof server.ws.send;
  await server.listen();
  const address = server.httpServer?.address();
  const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  const bindings = async () =>
    (await server.environments.client.transformRequest('virtual:joinbud/compute/accounting'))
      ?.code ?? '';
  // What the browser would run: fetch the current module and call `scale(2, 3)` in it.
  const scaleNow = async (extra: unknown[] = []) => {
    const generation = Number(/registerCompute\("accounting", (\d+)/.exec(await bindings())?.[1]);
    const response = await fetch(`${origin}/@joinbud/compute/accounting.wasm?g=${generation}`);
    expect(response.headers.get('content-type')).toBe('application/wasm');
    const bytes = new Uint8Array(await response.arrayBuffer());
    provideCompute(() => bytes);
    const signature: ComputeSignature = [
      ['i64', 'u32', ...(extra.map(() => 'i64') as 'i64'[])],
      'i64',
      'string',
    ];
    return { generation, value: await call('accounting#scale', signature, [2n, 3, ...extra]) };
  };
  const until = async (done: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 1200; i++) {
      if (await done()) return;
      await settle(100);
    }
    throw new Error(`Timed out; events: ${JSON.stringify(events)}`);
  };
  try {
    expect(await bindings()).toContain('import.meta.hot.accept()');
    expect(await scaleNow()).toEqual({ generation: 1, value: 6n });

    // Save a change: a new generation is published and the served module is the new code.
    writeFileSync(source, plusOne(original));
    await until(() => events.some((e) => e.generation === 2 && !e.error));
    expect(await scaleNow()).toEqual({ generation: 2, value: 7n });

    // Save something that does not compile: reported, and generation 2 stays in service.
    writeFileSync(source, plusOne(original).replace('pub fn scale(', 'pub fn scale(('));
    await until(() => events.some((e) => e.error));
    expect(events.at(-1)?.generation).toBe(2);
    expect(overlays).toBe(1);
    expect(await scaleNow()).toEqual({ generation: 2, value: 7n });

    // Fix it with a different signature: the bindings carry the new contract.
    writeFileSync(
      source,
      original.replace(
        'pub fn scale(value: i64, factor: u32) -> Result<i64, String> {\n    checked(value, i64::from(factor))',
        'pub fn scale(value: i64, factor: u32, bonus: i64) -> Result<i64, String> {\n    checked(value, i64::from(factor)).map(|v| v + bonus)',
      ),
    );
    await until(() => events.some((e) => e.generation === 3 && !e.error));
    expect(await bindings()).toContain('"accounting#scale":[["i64","u32","i64"],"i64","string"]');
    expect(await scaleNow([100n])).toEqual({ generation: 3, value: 106n });

    // Rapid saves: whatever is published last is the last save, without one publish per save.
    for (const bonus of [10, 20, 30]) {
      writeFileSync(
        source,
        original.replace(
          'checked(value, i64::from(factor)).ok_or_else',
          `checked(value, i64::from(factor)).map(|v| v + ${bonus}).ok_or_else`,
        ),
      );
      await settle(120);
    }
    // Until the last save is published, the served module may still be the three-argument
    // one, which refuses this two-argument call.
    await until(() =>
      scaleNow().then(
        (now) => now.value === 36n,
        () => false,
      ),
    );
    const final = await scaleNow();
    expect(final.value).toBe(36n);
    expect(final.generation).toBeLessThanOrEqual(6);
    expect(events.at(-1)).toEqual({ generation: final.generation });
    // Replaced modules are deleted: at most the current one and the one before it remain.
    const kept = readdirSync(
      resolve(import.meta.dirname, 'fixtures/compute/.joinbud/compute/dev'),
    ).filter((name) => /^accounting-\d+\.wasm$/.test(name));
    expect(kept.length).toBeLessThanOrEqual(2);
    expect(kept).toContain(`accounting-${final.generation}.wasm`);
  } finally {
    await server.close();
  }
}, 900_000);
