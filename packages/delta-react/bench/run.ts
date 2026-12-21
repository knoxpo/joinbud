// B-10 / T-07: UI update latency of an invoice list, Delta against idiomatic memoised React,
// in production React in a real browser. Reports the time of a synchronous update through
// render and DOM commit (not paint), and how many components rendered per update.
//
//   bun run --cwd packages/delta-react bench       # after building @joinbud/delta
//
// Writes benchmarks/delta/results/ui.json.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import type { Bench } from './main.tsx';

declare global {
  var deltaBench: Bench;
}

// Vite's dependency optimiser picks React's build from NODE_ENV.
process.env.NODE_ENV = 'production';
const server = await createServer({
  root: resolve(import.meta.dir),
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
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.waitForFunction(() => 'deltaBench' in globalThis);
  const production = await page.evaluate(() => deltaBench.production());
  const report: Record<string, object> = {};
  const raw: Record<string, object[]> = {};
  for (const count of [1_000, 10_000]) {
    for (const kind of ['baseline', 'floor', 'delta', 'delta-signal', 'delta-snapshot'] as const) {
      const runs = [];
      // One warm-up, then five measured runs of 300 updates; the median run by p95 is kept.
      for (let run = 0; run < 6; run++) {
        const result = await page.evaluate(([k, n]) => deltaBench.measure(k, n, 300), [
          kind,
          count,
        ] as const);
        if (run > 0) runs.push(result);
      }
      raw[`${kind} ${count}`] = runs;
      const middle = runs.toSorted((a, b) => a.p95 - b.p95)[2] as (typeof runs)[number];
      report[`${count} rows, ${kind}`] = {
        // Mount is one sample per run and sensitive to heap state: median of the runs.
        'mount (ms)': (
          runs.map((run) => run.mountMs).toSorted((a, b) => a - b)[2] as number
        ).toFixed(1),
        'p50 (ms)': middle.p50.toFixed(3),
        'p95 (ms)': middle.p95.toFixed(3),
        'p99 (ms)': middle.p99.toFixed(3),
        'components rendered / update': middle.componentsRenderedPerUpdate.toFixed(1),
      };
    }
    const shown = (kind: string) => (raw[`${kind} ${count}`] as { total: string }[])[0]?.total;
    assert.equal(shown('delta'), shown('baseline'), 'delta shows the same total');
    assert.equal(shown('delta-signal'), shown('baseline'), 'delta-signal shows the same total');
    assert.equal(shown('delta-snapshot'), shown('baseline'), 'delta-snapshot shows the same total');
  }
  const chrome = browser.version();
  console.log(
    `Chrome ${chrome}, React ${production ? 'production' : 'DEVELOPMENT'} build; update through commit`,
  );
  console.table(report);
  writeFileSync(
    resolve(import.meta.dir, '../../../benchmarks/delta/results/ui.json'),
    `${JSON.stringify({ chrome, reactProduction: production, updates: 300, raw }, null, 2)}\n`,
  );
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
