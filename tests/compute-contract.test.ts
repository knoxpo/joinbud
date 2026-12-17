import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { joinbud } from '../packages/vite/src/index';
import { compileEntry, crate } from './compute-build';

// Iteration 2.1 (A-37, A-38): TypeScript calls real Rust through the generated bindings.
// Values must cross exactly, bad input must fail before the call, and the module must be
// instantiated once however many calls arrive first.
const root = resolve(import.meta.dirname, 'fixtures/compute');
// An application installs @joinbud/compute; the fixture directory has no node_modules.
const runtime = resolve(import.meta.dirname, '../packages/compute/src/index.ts');
const out = resolve(crate, '../../target/tests/contract');

const CONSUMER = `// Typechecked against the generated declarations; never run.
import {
  area,
  calculateTotal,
  echo,
  type Figure,
  type Sample,
  scale,
  scaled,
} from 'virtual:joinbud/compute/accounting';

export async function typed(sample: Sample, signal: AbortSignal) {
  const total: bigint = (await calculateTotal({ quantity: 1, unitPriceMinor: 1n })).totalMinor;
  const twice: bigint = await scale(total, 2, { signal });
  const back: (string | null)[] = (await echo(sample)).list;
  const figure: Figure = { kind: 'Rect', 0: 1, 1: 2 };
  const buffer: Float64Array = await scaled(new Float64Array([await area(figure)]), 2);
  // @ts-expect-error a Buffer takes the typed array, not a plain array.
  await scaled([1], 2);
  // @ts-expect-error a 64-bit field takes a bigint, not a number.
  await calculateTotal({ quantity: 1, unitPriceMinor: 1 });
  // @ts-expect-error unknown fields are rejected.
  await calculateTotal({ quantity: 1, unitPriceMinor: 1n, extra: true });
  return [twice, back, buffer] as const;
}
`;

interface Failure {
  code: string;
  message: string;
  exportId: string;
}
// biome-ignore lint/suspicious/noExplicitAny: asynchronous and synchronous forms share one map
type Bindings = Record<string, (...args: unknown[]) => any> & {
  provideCompute(load: () => unknown): void;
  ComputeError: new (...args: never[]) => Error;
};

// The real plugin generates the bindings; they are bundled with the runtime and imported.
async function bindings(): Promise<Bindings> {
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@joinbud/compute': runtime } },
    plugins: [joinbud({ compute: [crate] })],
    build: {
      write: false,
      minify: false,
      lib: { entry: join(root, 'contract.js'), formats: ['es'] },
    },
  });
  const chunk = (Array.isArray(result) ? result : [result])
    .flatMap((o) => ('output' in o ? o.output : []))
    .find((f) => f.type === 'chunk');
  if (chunk?.type !== 'chunk') throw new Error('No bindings were bundled');
  mkdirSync(out, { recursive: true });
  // A fresh file name per test file run: the runtime keeps module state.
  const file = join(out, `bindings-${Date.now()}.mjs`);
  writeFileSync(file, chunk.code);
  return import(file);
}

const failure = async (work: Promise<unknown>): Promise<Failure> => {
  try {
    await work;
  } catch (error) {
    return error as Failure;
  }
  throw new Error('Expected the call to reject');
};

const sample = {
  flag: true,
  small: 255,
  signed: -2147483648,
  big: -9223372036854775808n,
  huge: 18446744073709551615n,
  ratio: -0,
  single: 0.5,
  label: 'héllo ✓ 😀',
  data: new Uint8Array([0, 127, 255]),
  maybe: null,
  list: ['a', null, ''],
  nested: { totalMinor: 9223372036854775807n },
};

test('compute contract: exact values, checked input, typed errors, one instantiation', async () => {
  const wasm = await compileEntry('contract', 'all');
  if (!wasm) return;
  const api = await bindings();

  // An invalid call is refused before any module is loaded.
  expect((await failure(api.scale(1, 2))).code).toBe('INPUT_INVALID');

  // A failed load is reported and not cached.
  let loads = 0;
  api.provideCompute(() => {
    loads++;
    if (loads === 1) throw new Error('offline');
    return wasm;
  });
  const offline = await failure(api.scale(1n, 2));
  expect(offline.code).toBe('TRANSPORT_ERROR');
  expect(offline).toBeInstanceOf(api.ComputeError);

  // A-38: concurrent first calls share one instantiation.
  const [total, average, scaled] = await Promise.all([
    api.calculateTotal({ quantity: 2, unitPriceMinor: 500n }),
    api.calculateAverage([1, 2, 6]),
    api.scale(-21n, 2),
  ]);
  expect(total).toEqual({ totalMinor: 1000n });
  expect(average).toBe(3);
  expect(scaled).toBe(-42n);
  expect(loads).toBe(2);

  // A-37: every supported kind round-trips exactly, including the 64-bit extremes.
  const echoed = (await api.echo(sample)) as typeof sample;
  expect(echoed).toEqual(sample);
  expect(Object.is(echoed.ratio, -0)).toBe(true);
  const odd = (await api.echo({
    ...sample,
    ratio: Number.NaN,
    maybe: -7,
    single: 0.1,
  })) as typeof sample;
  expect(Number.isNaN(odd.ratio)).toBe(true);
  expect(odd.maybe).toBe(-7 as never);
  // f32 is single precision: 0.1 comes back as the nearest float.
  expect(odd.single).toBe(Math.fround(0.1));

  // Enums are unions discriminated by `kind`, as arguments, results and error values.
  expect(await api.discounted(1000n, { kind: 'None' })).toBe(1000n);
  expect(await api.discounted(1000n, { kind: 'Fixed', amountMinor: 250n })).toBe(750n);
  expect(await api.discounted(1000n, { kind: 'Percent', basisPoints: 2500 })).toBe(750n);
  const below = (await failure(
    api.discounted(100n, { kind: 'Fixed', amountMinor: 250n }),
  )) as Failure & { details: unknown };
  expect([below.code, below.details]).toEqual([
    'DOMAIN_ERROR',
    { kind: 'BelowZero', result: -150n },
  ]);
  expect(
    (
      (await failure(api.discounted(1n, { kind: 'Percent', basisPoints: 20000 }))) as never as {
        details: unknown;
      }
    ).details,
  ).toEqual({ kind: 'TooLarge' });
  const unknownKind = await failure(api.discounted(1n, { kind: 'Half' }));
  expect([unknownKind.code, unknownKind.message]).toEqual([
    'INPUT_INVALID',
    'argument 2: expected an object whose kind is one of None, Fixed, Percent',
  ]);
  expect((await failure(api.discounted(1n, { kind: 'Fixed' }))).message).toContain(
    'argument 2.amountMinor',
  );

  // A list of numbers may be a typed array; it gives the same result as a plain array, a
  // view into a larger buffer included, and a bad element in a plain array is still named.
  const numbers = [1.5, -0, 2.25, 1e300];
  const plain = await api.calculateAverage(numbers);
  expect(await api.calculateAverage(Float64Array.from(numbers))).toBe(plain);
  expect(await api.calculateAverage(new Float64Array([9, ...numbers, 9]).subarray(1, 5))).toBe(
    plain,
  );
  expect((await failure(api.calculateAverage([1, '2', 3]))).message).toContain('argument 1[1]');
  // A `&[f64]` parameter, long enough to be written and read in place: plain, typed, and a
  // typed view that starts off an 8-byte boundary in its own buffer.
  const many = Array.from({ length: 5000 }, (_, i) => i / 7);
  const mean = many.reduce((a, b) => a + b, 0) / many.length;
  expect(await api.calculateAverage(many)).toBe(mean);
  expect(await api.calculateAverage(Float64Array.from(many))).toBe(mean);
  // A typed array among other large arguments, which cannot all be aligned at once.
  expect(((await api.scaled(Float64Array.from(many), 2)) as Float64Array)[4999]).toBe(
    many[4999] * 2,
  );
  const holed = many.slice();
  holed[4000] = '4' as unknown as number;
  expect((await failure(api.calculateAverage(holed))).message).toContain('argument 1[4000]');
  expect((await failure(api.calculateAverage(new Float32Array(2)))).code).toBe('INPUT_INVALID');

  // Positional fields of an enum variant are numbered, as in Rust.
  expect(await api.area({ kind: 'Rect', 0: 2, 1: 3 })).toBe(6);
  expect(await api.area({ kind: 'Empty' })).toBe(0);
  expect(await api.area({ kind: 'Label', out: 'x' })).toBe(0);
  expect((await failure(api.area({ kind: 'Rect', 0: 2 }))).message).toBe(
    'argument 1.1: expected a number',
  );

  // A Buffer is the matching typed array in both directions, and nothing else.
  const doubled = await api.scaled(new Float64Array([1, 2.5, -0]), 2);
  expect(doubled).toBeInstanceOf(Float64Array);
  expect([...(doubled as Float64Array)]).toEqual([2, 5, -0]);
  expect((await failure(api.scaled([1, 2], 2))).message).toBe(
    'argument 1: expected a Float64Array',
  );

  // Length limits: checked before the call, counted as Rust counts (UTF-8 bytes of a string).
  expect(await api.tally(['a', 'b'], { tag: 'héllo', codes: [1, 2, 3] })).toBe(2 + 3 + 6);
  expect(
    (await failure(api.tally(['a', 'b', 'c', 'd', 'e'], { tag: '', codes: [] }))).message,
  ).toBe('argument 1: longer than 4');
  expect((await failure(api.tally([], { tag: 'ééééé', codes: [] }))).message).toBe(
    'argument 2.tag: longer than 8',
  );
  // A caller that skips the generated check is refused by Rust, for a parameter and a field.
  const unchecked = [
    [
      ['list', 'string'],
      [
        'record',
        [
          ['tag', 'string'],
          ['codes', ['list', 'u16']],
        ],
      ],
    ],
    'u32',
    null,
  ];
  const direct = (names: string[], codes: number[]) =>
    failure(api.call('accounting#tally', unchecked, [names, { tag: '', codes }]));
  expect([
    (await direct(Array(5).fill('a'), [])).code,
    (await direct([], [1, 2, 3, 4])).message,
  ]).toEqual(['INPUT_INVALID', 'invalid `codes`: longer than 3']);
  expect((await direct(Array(5).fill('a'), [])).message).toBe('invalid `names`: longer than 4');

  // A-37: invalid JavaScript input fails predictably, naming the field, without calling Rust.
  for (const [patch, text] of [
    [{ small: 256 }, 'argument 1.small: expected an integer in the u8 range'],
    [{ signed: 1.5 }, 'argument 1.signed: expected an integer in the i32 range'],
    [{ big: 1 }, 'argument 1.big: expected a bigint in the i64 range'],
    [{ huge: -1n }, 'argument 1.huge: expected a bigint in the u64 range'],
    [{ label: 5 }, 'argument 1.label: expected a string'],
    [{ data: [1, 2] }, 'argument 1.data: expected a Uint8Array'],
    [{ list: ['a', 3] }, 'argument 1.list[1]: expected a string'],
    [{ nested: null }, 'argument 1.nested: expected an object, got null'],
    [{ flag: 1 }, 'argument 1.flag: expected a boolean'],
  ] as const) {
    const refused = await failure(api.echo({ ...sample, ...patch }));
    expect(refused.code).toBe('INPUT_INVALID');
    expect(refused.message).toBe(text);
  }

  // A Rust Err becomes DOMAIN_ERROR with its message; the code never comes from the text.
  const overflow = await failure(api.scale(9223372036854775807n, 2));
  expect([overflow.code, overflow.message, overflow.exportId]).toEqual([
    'DOMAIN_ERROR',
    'overflow',
    'accounting#scale',
  ]);

  // A panic is a trap. The instance is discarded and the next call starts a fresh one.
  expect((await failure(api.explode(7))).code).toBe('MODULE_TRAP');
  expect(await api.scale(3n, 3)).toBe(9n);
  // Two calls that waited on the same new instance: the first traps, and the second must not
  // leave that instance in place for the calls after it.
  const both = await Promise.all([failure(api.explode(7)), failure(api.explode(8))]);
  // The second never ran in the instance the first one broke: it trapped in one of its own.
  expect(both.map((error) => error.code)).toEqual(['MODULE_TRAP', 'MODULE_TRAP']);
  expect(await api.scale(3n, 3)).toBe(9n);
  expect(await api.scale(4n, 3)).toBe(12n);
  // The fresh instance comes from the already compiled module: nothing is loaded again.
  expect(loads).toBe(2);

  // Cancellation suppresses delivery.
  const stop = new AbortController();
  stop.abort();
  expect((await failure(api.scale(1n, 1, { signal: stop.signal }))).code).toBe('CANCELLED');

  // The synchronous forms: the same values and errors, with no promise, once the module is
  // loaded on this thread.
  const thrown = (work: () => unknown) => {
    try {
      work();
    } catch (error) {
      return error as { code: string; message: string; details?: unknown };
    }
    throw new Error('did not throw');
  };
  api.provideCompute(() => wasm);
  expect(thrown(() => api.scaleSync(2n, 3)).code).toBe('BACKEND_UNAVAILABLE');
  await api.ready();
  expect(api.scaleSync(2n, 3)).toBe(6n);
  expect(api.calculateTotalSync({ quantity: 2, unitPriceMinor: 500n })).toEqual({
    totalMinor: 1000n,
  });
  expect(api.calculateAverageSync(new Float64Array([1, 2, 6]))).toBe(3);
  expect(thrown(() => api.scaleSync(1, 2)).code).toBe('INPUT_INVALID');
  expect(thrown(() => api.scaleSync(4611686018427387903n, 4)).code).toBe('DOMAIN_ERROR');
  // A trap discards the instance; the module has to be made ready again.
  expect(thrown(() => api.explodeSync(7)).code).toBe('MODULE_TRAP');
  expect(thrown(() => api.scaleSync(2n, 3)).code).toBe('BACKEND_UNAVAILABLE');
  await api.ready();
  expect(api.scaleSync(5n, 3)).toBe(15n);
}, 300_000);

test('generated declarations typecheck a consumer and reject wrong argument types', () => {
  const types = resolve(root, '.joinbud/compute/accounting.d.ts');
  const text = readFileSync(types, 'utf8');
  expect(text).toContain("declare module 'virtual:joinbud/compute/accounting'");
  mkdirSync(out, { recursive: true });
  // Written here, not kept as a fixture file: the workspace typecheck has no generated
  // declarations to resolve the virtual module against.
  const consumer = join(out, 'consumer.ts');
  writeFileSync(consumer, CONSUMER);
  const config = join(out, 'tsconfig.json');
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'ES2023',
        module: 'ESNext',
        moduleResolution: 'bundler',
        lib: ['ES2023', 'DOM'],
        types: [],
      },
      files: [consumer, types],
    }),
  );
  // tsc exits non-zero on any error, including an unused @ts-expect-error.
  execFileSync('bun', ['run', 'tsc', '-p', config], { stdio: 'pipe' });
});
