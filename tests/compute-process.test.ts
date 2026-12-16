import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { type ComputeSignature, call, provideCompute } from '../packages/compute/dist/index.js';
import { provideComputeProcess } from '../packages/compute/dist/process.js';
import { joinbud } from '../packages/vite/src/index';
import { compileEntry, compileProcess, crate } from './compute-build';

// Iteration 2.5: the optional native server adapter runs the same contract in a separate
// process, with a restart policy, and the server WebAssembly path survives packaging.
const SCALE: ComputeSignature = [['i64', 'u32'], 'i64', 'string'];
const SPIN: ComputeSignature = [['u32'], 'u64', null];
const EXPLODE: ComputeSignature = [['u32'], 'u32', null];
const TOTAL: ComputeSignature = [
  [
    [
      'record',
      [
        ['quantity', 'u32'],
        ['unitPriceMinor', 'i64'],
      ],
    ],
  ],
  ['record', [['totalMinor', 'i64']]],
  'string',
];

const outcome = async (work: Promise<unknown>) => {
  try {
    return { value: await work };
  } catch (error) {
    const { code, message } = error as { code: string; message: string };
    return { code, message: code === 'DOMAIN_ERROR' ? message : undefined };
  }
};
const cases = () =>
  [
    call('accounting#scale', SCALE, [-21n, 2]),
    call('accounting#scale', SCALE, [9223372036854775807n, 2]),
    call('accounting#calculate_total', TOTAL, [{ quantity: 4294967295, unitPriceMinor: 2n }]),
    call('accounting#scale', SCALE, [1, 2]),
    call('accounting#missing', SCALE, [1n, 2]),
  ].map(outcome);

test('native process adapter: same results as WebAssembly, restart policy, interruption', async () => {
  const wasm = await compileEntry('contract', 'all');
  if (!wasm) return;
  const binary = await compileProcess();

  // Parity: values, a domain error, invalid input and an unknown export, on both backends.
  provideCompute(() => wasm);
  const inWasm = await Promise.all(cases());
  const server = provideComputeProcess(binary, { maxRestarts: 2 });
  const inProcess = await Promise.all(cases());
  expect(inProcess).toEqual(inWasm);
  expect(inProcess[0]).toEqual({ value: -42n });
  expect(inProcess[1]).toEqual({ code: 'DOMAIN_ERROR', message: 'overflow' });
  expect(inProcess[4].code).toBe('BACKEND_UNAVAILABLE');
  expect(server.restarts()).toBe(0);

  // The queue is bounded: one call runs, 256 wait and the rest are refused at once.
  const flood = await Promise.all(
    Array.from({ length: 300 }, () => outcome(call('accounting#scale', SCALE, [1n, 1]))),
  );
  expect(flood.filter((o) => o.code === 'BACKEND_UNAVAILABLE').length).toBe(43);
  expect(flood.filter((o) => 'value' in o).length).toBe(257);

  // A running call is interrupted by stopping the process; that is not counted as a crash.
  const stop = new AbortController();
  const started = performance.now();
  const interrupted = outcome(
    call('accounting#spin', SPIN, [4_000_000_000], { signal: stop.signal }),
  );
  setTimeout(() => stop.abort(), 30);
  expect((await interrupted).code).toBe('CANCELLED');
  expect(performance.now() - started).toBeLessThan(2000);
  expect(
    (await outcome(call('accounting#spin', SPIN, [4_000_000_000], { timeoutMs: 30 }))).code,
  ).toBe('TIMEOUT');
  expect(await call('accounting#scale', SCALE, [2n, 2])).toBe(4n);
  expect(server.restarts()).toBe(0);

  // A stopped call's late output must never become the next call's reply. Stop many calls
  // right as they are sent, each followed by a call with a distinct answer.
  for (let n = 1; n <= 40; n++) {
    const quick = new AbortController();
    const dropped = outcome(
      call('accounting#scale', SCALE, [1000n, 1000], { signal: quick.signal }),
    );
    const kept = call('accounting#scale', SCALE, [BigInt(n), 7]);
    quick.abort();
    expect((await dropped).code ?? 'CANCELLED').toBe('CANCELLED');
    expect(await kept).toBe(BigInt(n * 7));
  }
  expect(server.restarts()).toBe(0);

  // A panic ends the process: that call is a trap and the next one starts a new process.
  expect((await outcome(call('accounting#explode', EXPLODE, [1]))).code).toBe('MODULE_TRAP');
  expect(await call('accounting#scale', SCALE, [3n, 3])).toBe(9n);
  expect(server.restarts()).toBe(1);

  // Past the restart limit the process is left down and calls are refused.
  expect((await outcome(call('accounting#explode', EXPLODE, [1]))).code).toBe('MODULE_TRAP');
  expect((await outcome(call('accounting#explode', EXPLODE, [1]))).code).toBe('MODULE_TRAP');
  expect((await outcome(call('accounting#scale', SCALE, [1n, 1]))).code).toBe(
    'BACKEND_UNAVAILABLE',
  );
  server.close();
  expect((await outcome(call('accounting#scale', SCALE, [1n, 1]))).code).toBe('CANCELLED');
}, 600_000);

test('the server WebAssembly bundle runs under Node and inside a Bun single-file executable', async () => {
  const root = resolve(import.meta.dirname, 'fixtures/compute');
  const outDir = resolve(crate, '../../target/tests/dist/packaging');
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: {
        '@joinbud/compute': resolve(import.meta.dirname, '../packages/compute/dist/index.js'),
      },
    },
    plugins: [joinbud({ compute: [crate] })],
    build: { outDir, emptyOutDir: true, ssr: join(root, 'split.js') },
  });
  const runner = join(outDir, 'run.mjs');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    runner,
    "await import('./split.js');\nconsole.log(String(await globalThis.joinbudSplit()));\n",
  );
  // The module is inside the bundle, so nothing but the JavaScript files is needed.
  expect(execFileSync('node', [runner], { encoding: 'utf8' }).trim()).toBe('2');
  // A-42: the output alone, copied outside the repository and run with an empty environment,
  // so nothing is resolved from this checkout's node_modules or configuration.
  const clean = mkdtempSync(join(tmpdir(), 'joinbud-compute-'));
  try {
    cpSync(outDir, clean, { recursive: true });
    expect(
      execFileSync(process.execPath, [join(clean, 'run.mjs')], {
        encoding: 'utf8',
        cwd: clean,
        env: {},
      }).trim(),
    ).toBe('2');
  } finally {
    rmSync(clean, { recursive: true, force: true });
  }
  const binary = join(outDir, process.platform === 'win32' ? 'server.exe' : 'server');
  execFileSync('bun', ['build', '--compile', runner, '--outfile', binary], { stdio: 'pipe' });
  // Run from another directory: the executable must not depend on files next to it.
  expect(execFileSync(binary, [], { encoding: 'utf8', cwd: '/' }).trim()).toBe('2');
}, 600_000);

test('stray standard output stops the process with an explanation; signals are not left with listeners', async () => {
  const wasm = await compileEntry('contract', 'all');
  if (!wasm || process.platform === 'win32') return;
  // Count the listeners calls leave on a signal that outlives them, like a shutdown signal.
  const controller = new AbortController();
  let attached = 0;
  const { signal } = controller;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = ((...args: Parameters<typeof add>) => {
    attached++;
    add(...args);
  }) as typeof add;
  signal.removeEventListener = ((...args: Parameters<typeof remove>) => {
    attached--;
    remove(...args);
  }) as typeof remove;

  const server = provideComputeProcess(await compileProcess());
  for (let i = 0; i < 20; i++)
    expect(await call('accounting#scale', SCALE, [2n, 3], { signal })).toBe(6n);
  server.close();
  provideCompute(() => wasm);
  for (let i = 0; i < 20; i++)
    expect(await call('accounting#scale', SCALE, [2n, 3], { signal, background: true })).toBe(6n);
  expect(attached).toBe(0);
  provideCompute(() => wasm);

  // A program that prints a line and then waits, as a compute function with a `println!` would.
  const dir = join(crate, '../../target/tests/stray');
  mkdirSync(dir, { recursive: true });
  const noisy = join(dir, 'noisy.sh');
  writeFileSync(noisy, '#!/bin/sh\necho "debug: here"\nsleep 30\n');
  chmodSync(noisy, 0o755);
  const stray = provideComputeProcess(noisy, { maxRestarts: 0 });
  const started = performance.now();
  const error = (await call('accounting#scale', SCALE, [2n, 3]).catch((e) => e)) as {
    code: string;
    message: string;
  };
  expect(error.code).toBe('MODULE_TRAP');
  expect(error.message).toContain('eprintln!');
  expect(performance.now() - started).toBeLessThan(5000);
  stray.close();
}, 600_000);
