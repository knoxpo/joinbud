/**
 * How much run time an AOT precompile could remove (ADR-23, A2 and A4). Measures the whole
 * run-time operation and the part a compiler could do ahead of time, headless under Bun.
 *
 * - DI: `createInjector` with 50 services and 10 multi contributions. Grouping the provider
 *   list is the only part a constant array lets the compiler do.
 * - Forms: `form()` over a 1,000-row invoice (`group({ lines: array(group({ quantity })) })`,
 *   the ADR-22 shape), against walking the same value through the shapes, which is all a
 *   precompiled shape tree would replace.
 *
 * Run with `NODE_ENV=production bun benchmarks/aot-share.ts`.
 */
import { createInjector, service, token } from '../packages/di/src/index.ts';
import { array, field, form, group } from '../packages/forms/src/index.ts';

function time(rounds: number, run: () => void) {
  for (let i = 0; i < Math.ceil(rounds / 4); i++) run();
  const start = performance.now();
  for (let i = 0; i < rounds; i++) run();
  return ((performance.now() - start) / rounds) * 1000;
}

const multi = token<number>('multi', { multi: true });
const providers = [
  ...Array.from({ length: 50 }, (_, i) => service(() => ({ i }), { name: `s${i}` })),
  ...Array.from({ length: 10 }, (_, i) => ({ provide: multi, useValue: i, multi: true as const })),
];
const injector = time(20_000, () => createInjector({ providers }).dispose());

const line = group({ quantity: field<string>() });
const structure = group({ lines: array(line) });
const initial = { lines: Array.from({ length: 1000 }, () => ({ quantity: '1' })) };
const built = time(40, () => form({ structure, initialValue: () => initial }).dispose());
// biome-ignore lint/suspicious/noExplicitAny: walks every shape kind used above.
const walk = (shape: any, value: any): number =>
  shape.kind === 'field'
    ? 1
    : shape.kind === 'array'
      ? value.reduce((n: number, v: unknown) => n + walk(shape.item, v), 1)
      : Object.keys(shape.members).reduce((n, k) => n + walk(shape.members[k], value[k]), 1);
const shapes = time(1000, () => walk(structure, initial));

console.log(`DI   createInjector, 60 providers: ${injector.toFixed(2)} µs`);
console.log(
  `Forms form(), 1,000 rows: ${(built / 1000).toFixed(2)} ms; shape walk ${shapes.toFixed(1)} µs (${((shapes / built) * 100).toFixed(1)}%)`,
);
