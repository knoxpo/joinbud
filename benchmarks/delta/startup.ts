/**
 * B-13: module startup and resource churn.
 *
 *   bun benchmarks/delta/startup.ts           # after building @joinbud/delta
 *
 * Startup: a fresh process imports one entry and reports how long the import took, median of
 * 15 processes, under Bun and Node. Resource churn: create a scope and a resource, load,
 * change the source (cancelling the load in flight), dispose; repeated, under the running
 * engine. Writes benchmarks/delta/results/startup.json.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspect } from '../../packages/delta/dist/devtools.js';
import { createReactiveScope, flushEffects, signal } from '../../packages/delta/dist/index.js';
import { resource } from '../../packages/delta/dist/resource.js';

const dist = resolve(import.meta.dir, '../../packages/delta/dist');
const entries = {
  core: 'index.js',
  collections: 'collections/index.js',
  devtools: 'devtools.js',
};
const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1] as number;

const startup: Record<string, Record<string, number>> = {};
for (const [engine, command] of [
  ['bun', ['bun', '-e']],
  ['node', ['node', '--input-type=module', '-e']],
] as const) {
  for (const [name, file] of Object.entries(entries)) {
    const probe = `const s = performance.now(); await import(${JSON.stringify(`${dist}/${file}`)}); console.log(performance.now() - s);`;
    const times: number[] = [];
    for (let run = 0; run < 15; run++) {
      const out = Bun.spawnSync([...command, probe], { stdout: 'pipe', stderr: 'inherit' });
      times.push(Number(out.stdout.toString().trim()));
    }
    startup[engine] ??= {};
    (startup[engine] as Record<string, number>)[name] = Number(median(times).toFixed(2));
  }
}

// Resource churn: every resource is created, loaded, superseded once and disposed.
async function churn(count: number, asynchronous: boolean) {
  const shared = signal(0);
  const start = performance.now();
  for (let index = 0; index < count; index++) {
    const scope = createReactiveScope();
    scope.activate();
    const id = signal(index);
    scope.run(() =>
      resource({
        source: () => id() + shared(),
        load: (value) => (asynchronous ? Promise.resolve(value * 2) : value * 2),
      }),
    );
    flushEffects(scope);
    id.set(index + 1);
    flushEffects(scope);
    scope.dispose();
  }
  if (asynchronous) await new Promise((done) => setTimeout(done, 0));
  const ms = performance.now() - start;
  if (inspect(shared).observed) throw new Error('a disposed resource is still subscribed');
  return ms;
}
const COUNT = 10_000;
const churnResults: Record<string, number> = {};
for (const asynchronous of [false, true]) {
  const times: number[] = [];
  for (let run = 0; run < 9; run++) times.push(await churn(COUNT, asynchronous));
  churnResults[asynchronous ? 'async loader' : 'sync loader'] = Number(
    ((median(times.slice(2)) * 1000) / COUNT).toFixed(2),
  );
}

console.log('import time of a fresh process (ms, median of 15)');
console.table(startup);
console.log(
  `resource create, load, supersede, dispose (µs each, ${COUNT} per run, Bun ${Bun.version})`,
);
console.table(churnResults);
writeFileSync(
  resolve(import.meta.dir, 'results/startup.json'),
  `${JSON.stringify({ importMs: startup, resourceChurnMicroseconds: churnResults, bun: Bun.version }, null, 2)}\n`,
);
