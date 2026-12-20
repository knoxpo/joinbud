import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const nativeRequire = createRequire(
  new URL('../../../../packages/native/package.json', import.meta.url),
);
const renderer = fileURLToPath(new URL('../../../../packages/native-react/', import.meta.url));
const { build } = nativeRequire('esbuild');

async function worker(t) {
  const dir = await mkdtemp(join(tmpdir(), 'joinbud-native-worker-'));
  const cleanup = join(dir, 'cleanup.txt');
  let child;
  let exited;
  t.after(async () => {
    child?.kill();
    await exited;
    await rm(dir, { recursive: true, force: true });
  });
  const result = await build({
    entryPoints: [join(renderer, 'dist', 'worker.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    plugins: [
      {
        name: 'test-app',
        setup(plugin) {
          plugin.onResolve({ filter: /^joinbud:entry$/ }, () => ({
            path: 'app',
            namespace: 'test-app',
          }));
          plugin.onLoad({ filter: /.*/, namespace: 'test-app' }, () => ({
            resolveDir: renderer,
            contents: `
              import React from 'react';
              import { writeFileSync } from 'node:fs';
              setInterval(() => {}, 1000);
              export default function App() {
                React.useLayoutEffect(() => {
                  console.log('app mounted');
                  return () => writeFileSync(${JSON.stringify(cleanup)}, 'unmounted');
                }, []);
                const [count, setCount] = React.useState(0);
                return React.createElement('button', { onClick: () => setCount(count + 1) }, count);
              };
            `,
          }));
        },
      },
    ],
  });
  const path = join(dir, 'worker.cjs');
  await writeFile(path, result.outputFiles[0].contents);
  child = spawn(process.execPath, [path], { stdio: ['pipe', 'pipe', 'pipe'] });
  const stderr = [];
  child.stderr.on('data', (chunk) => stderr.push(chunk));
  exited = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  const [first] = await Promise.race([
    once(lines, 'line', { signal: AbortSignal.timeout(5_000) }),
    exited.then(() => {
      throw new Error(`Worker exited before the first commit: ${Buffer.concat(stderr)}`);
    }),
  ]);
  const commit = JSON.parse(first);
  assert.equal(commit.protocol, 2);
  assert.equal(commit.kind, 'commit');
  assert.equal(commit.children[0].clickable, true);

  async function assertShutdown() {
    assert.deepEqual(await exited, [0, null], Buffer.concat(stderr).toString());
    assert.equal(await readFile(cleanup, 'utf8'), 'unmounted');
    assert.equal(Buffer.concat(stderr).toString(), 'app mounted\n');
  }

  return { child, commit, lines, assertShutdown };
}

test('worker EOF flushes the protocol and unmounts even with an active application timer', {
  timeout: 8_000,
}, async (t) => {
  const { child, lines, assertShutdown } = await worker(t);
  const extra = [];
  lines.on('line', (line) => extra.push(line));
  child.stdin.end();
  await assertShutdown();
  assert.deepEqual(extra, []);
});

test('a closed host output pipe unmounts the app after its next commit', {
  timeout: 8_000,
}, async (t) => {
  const { child, commit, lines, assertShutdown } = await worker(t);
  const outputClosed = once(child.stdout, 'close');
  lines.close();
  child.stdout.destroy();
  await outputClosed;
  child.stdin.write(
    `${JSON.stringify({
      kind: 'click',
      protocol: 2,
      revision: commit.revision,
      id: commit.children[0].id,
    })}\n`,
  );
  await assertShutdown();
});
