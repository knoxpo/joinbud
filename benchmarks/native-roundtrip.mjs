/**
 * B0 of ADR-24: how long one host event takes to come back as a commit from the JoinBud Native
 * worker, without the host. This is the round trip a Rust unit running in the host would save.
 * The app is the B-DESKTOP one (a counter button above 1,000 rows); the script clicks the button
 * over the worker's standard input, waits for each commit, and reports the medians.
 *
 * Needs the built renderer (`bun run typecheck` builds it). Run with
 * `node benchmarks/native-roundtrip.mjs [rows]`.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const rows = Number(process.argv[2] ?? 1000);
const clicks = 300;
const renderer = fileURLToPath(new URL('../packages/native-react/', import.meta.url));
const { build } = createRequire(new URL('../packages/native/package.json', import.meta.url))(
  'esbuild',
);
const result = await build({
  entryPoints: [join(renderer, 'dist', 'worker.js')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'bench-app',
      setup(plugin) {
        plugin.onResolve({ filter: /^joinbud:entry$/ }, () => ({ path: 'app', namespace: 'b0' }));
        plugin.onLoad({ filter: /.*/, namespace: 'b0' }, () => ({
          resolveDir: renderer,
          contents: `
            import React from 'react';
            const items = Array.from({ length: ${rows} }, (_, i) => i);
            export default function App() {
              const [count, setCount] = React.useState(0);
              return React.createElement('div', null,
                React.createElement('button', { onClick: () => setCount(count + 1) }, 'Increment ' + count),
                items.map((i) => React.createElement('div', { key: i }, 'Row ' + i)));
            }`,
        }));
      },
    },
  ],
});
const dir = await mkdtemp(join(tmpdir(), 'joinbud-b0-'));
const path = join(dir, 'worker.cjs');
await writeFile(path, result.outputFiles[0].contents);
const child = spawn(process.execPath, [path], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: child.stdout });
const next = async () => JSON.parse((await once(lines, 'line'))[0]);
let commit = await next();
const button = commit.children[0].children[0].id;
const times = [];
let bytes = 0;
for (let i = 0; i < clicks; i++) {
  const start = process.hrtime.bigint();
  child.stdin.write(
    `${JSON.stringify({ protocol: 2, kind: 'click', id: button, revision: commit.revision })}\n`,
  );
  const [line] = await once(lines, 'line');
  times.push(Number(process.hrtime.bigint() - start) / 1e6);
  bytes = line.length;
  commit = JSON.parse(line);
}
child.stdin.end();
await once(child, 'close');
await rm(dir, { recursive: true, force: true });
const warm = times.slice(50).sort((a, b) => a - b);
const at = (q) => warm[Math.floor(q * (warm.length - 1))].toFixed(3);
console.log(
  `${rows} rows, ${warm.length} warm clicks: click to commit median ${at(0.5)} ms, p95 ${at(0.95)} ms; commit ${bytes} bytes`,
);
