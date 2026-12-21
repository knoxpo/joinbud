// B-13: server rendering (React in Bun) and hydration (production React in Chrome) of an
// invoice list (ROWS, default 10,000): plain memoised React, React's floor for a per-row
// subscription, Delta with a row hook per row, and Delta rendering from `snapshot`. Writes benchmarks/delta/results/hydration.json.
//
//   bun run --cwd packages/delta-react bench:hydrate      # after building @joinbud/delta
//
// NODE_ENV=production must be set when Bun starts: it decides how JSX is compiled.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

if (process.env.NODE_ENV !== 'production') throw new Error('run with NODE_ENV=production');
const { renderToString } = await import('react-dom/server');
const { createElement } = await import('react');
const { app } = await import('./hydrate-app.tsx');
const react = (await import('@vitejs/plugin-react')).default;
const { chromium } = await import('playwright-core');
const { createServer } = await import('vite');

import type { HydrateBench } from './hydrate.tsx';
import type { Kind } from './hydrate-app.tsx';

declare global {
  var deltaHydrate: HydrateBench;
}
const COUNT = Number(process.env.ROWS ?? 10_000);
const KINDS: Kind[] = ['plain', 'floor', 'delta-row', 'delta-snapshot'];
const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1] as number;
const time = (work: () => void) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

// Server render: state is built outside the timed call (a request builds it either way),
// then renderToString alone is timed. 60 runs after 5 warm-up, median.
const html: Record<string, string> = {};
const ssr: Record<string, number[]> = {};
const build: Record<string, number[]> = {};
for (const kind of KINDS) {
  ssr[kind] = [];
  build[kind] = [];
}
// Kinds interleave inside each run so drift (GC, JIT, thermal) is spread over all of them.
for (let run = 0; run < 65; run++)
  for (const kind of KINDS) {
    let element = app(kind, COUNT);
    const built = time(() => {
      element = app(kind, COUNT);
    });
    let markup = '';
    const ms = time(() => {
      markup = renderToString(element);
    });
    if (run >= 5) {
      (ssr[kind] as number[]).push(ms);
      (build[kind] as number[]).push(built);
    }
    html[kind] = markup;
  }
assert.equal(html['delta-row'], html.plain, 'delta-row renders the same markup');
assert.equal(html['delta-snapshot'], html.plain, 'delta-snapshot renders the same markup');
void createElement;

const server = await createServer({
  root: import.meta.dir,
  configFile: false,
  mode: 'production',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [react()],
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'warn',
  optimizeDeps: { force: true },
});
await server.listen();
const address = server.httpServer?.address();
assert(address && typeof address === 'object');
const browser = await chromium.launch({
  headless: true,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROME_PATH,
  args: ['--js-flags=--expose-gc'],
});
const hydration: Record<string, number[]> = {};
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/hydrate.html`);
  await page.waitForFunction(() => 'deltaHydrate' in globalThis);
  for (let run = 0; run < 8; run++)
    // Rotate the order so no kind always runs after the same one.
    for (const kind of [
      ...KINDS.slice(run % KINDS.length),
      ...KINDS.slice(0, run % KINDS.length),
    ]) {
      const markup = html[kind] as string;
      const result = await page.evaluate(([k, n, m]) => deltaHydrate.hydrate(k, n, m), [
        kind,
        COUNT,
        markup,
      ] as const);
      assert(result.reused && result.text, `${kind}: hydration reused the server DOM`);
      if (run >= 2) {
        hydration[kind] ??= [];
        (hydration[kind] as number[]).push(result.ms);
      }
    }
  assert.deepEqual(await page.evaluate(() => deltaHydrate.errors()), [], 'no hydration error');
} finally {
  await browser.close();
  await server.close();
}
const report = Object.fromEntries(
  KINDS.map((kind) => [
    kind,
    {
      'build state (ms)': median(build[kind] as number[]).toFixed(2),
      'server render (ms)': median(ssr[kind] as number[]).toFixed(2),
      'hydrate (ms)': median(hydration[kind] as number[]).toFixed(2),
    },
  ]),
);
console.log(`${COUNT} rows; Bun ${Bun.version} renders, Chrome hydrates; production React; median`);
console.table(report);
writeFileSync(
  resolve(import.meta.dir, `../../../benchmarks/delta/results/hydration-${COUNT}.json`),
  `${JSON.stringify({ rows: COUNT, build, ssr, hydration }, null, 2)}\n`,
);
process.exit(0);
