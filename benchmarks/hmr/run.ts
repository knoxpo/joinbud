import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { nativeEnvironment } from '../../scripts/native-env';

const root = resolve(import.meta.dir, '../..'),
  smoke = process.argv.includes('--smoke'),
  rounds = smoke ? 1 : 30;
function run(...args: string[]) {
  const r = Bun.spawnSync(args, { cwd: root, env: nativeEnvironment });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}
function hash(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex');
}
const inputs = [
  'benchmarks/hmr/run.ts',
  'scripts/native-env.ts',
  'apps/compiled-routes/package.json',
  'bun.lock',
  'Cargo.toml',
  'Cargo.lock',
  'rust-toolchain.toml',
  ...run(
    'git',
    'ls-files',
    'packages/vite/src',
    'packages/compiler/src',
    'crates/joinbud-compiler/src',
    'crates/joinbud-analysis/src',
  )
    .split('\n')
    .filter((path) => !path.includes('.test.')),
];
async function fingerprints(paths: string[]) {
  return Object.fromEntries(
    await Promise.all(paths.map(async (file) => [file, hash(await readFile(join(root, file)))])),
  );
}
const head = run('git', 'rev-parse', 'HEAD'),
  dirty = run('git', 'status', '--porcelain=v1', '--untracked-files=all', '--', ...inputs);
if (!smoke) assert.equal(dirty, '', 'Commit measured HMR inputs before release evidence');
const source = await fingerprints(inputs);
run('cargo', 'build', '--locked', '-p', 'joinbud-compiler');
for (const pkg of ['signals', 'di', 'compiler', 'vite'])
  run(process.execPath, 'run', '--cwd', `packages/${pkg}`, 'build');
const native = join(root, 'target/debug/joinbud-compiler'),
  built = [
    'target/debug/joinbud-compiler',
    'packages/vite/dist/index.js',
    'packages/vite/dist/hmr.js',
    'packages/compiler/dist/index.js',
    'packages/compiler/dist/transport.js',
  ];
const artifacts = await fingerprints(built);
const parent = join(root, 'apps/compiled-routes/.joinbud');
await mkdir(parent, { recursive: true });
const scratch = await mkdtemp(join(parent, 'bench-hmr-')),
  bin = join(scratch, 'bin');
await mkdir(bin);
const driver = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
  }),
  browserVersion = driver.version();
for (const name of ['cargo', 'rustc', 'go'])
  await writeFile(join(bin, name), '#!/bin/sh\necho "$0" >> "$BENCH_APP_BUILD_LOG"\nexit 1\n', {
    mode: 0o755,
  });
const nativeProxy = join(bin, 'observed-compiler');
await writeFile(
  nativeProxy,
  '#!/bin/sh\necho compiler >> "$BENCH_NATIVE_LOG"\nexec "$BENCH_NATIVE_BINARY" "$@"\n',
  { mode: 0o755 },
);
const component = (rev: number) =>
  `import {useState} from "react";\nexport function Counter(){const [n,set]=useState(0);return <button id="value" onClick={()=>set(n+1)}>v${rev} count {n}</button>;}\n`;
const css = (rev: number) => `#value {color:rgb(${[12 + rev, 33, 54].join(',')});}`;
const main =
  'import {createRoot} from "react-dom/client";import {Counter} from "./Counter";import {heading} from "./editor.joinbud";import "./style.css";document.title=heading;createRoot(document.getElementById("root")).render(<Counter/>);';
const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>HMR</title></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>';
const config = (joined: boolean) =>
  `import react from "@vitejs/plugin-react";import {defineConfig} from "vite";${joined ? 'import {joinbud} from "@joinbud/vite";import {joinbudHotDescriptors} from "@joinbud/vite/hmr";const compiler={binary:process.env.BENCH_NATIVE_PROXY};' : ''}export default defineConfig({cacheDir:".vite-cache",plugins:[${joined ? 'joinbud({compiler,transforms:true}),joinbudHotDescriptors(compiler),' : ''}react()],server:{host:"127.0.0.1",strictPort:true}});`;
interface Row {
  round: number;
  variant: string;
  save: string;
  tsxMs: number;
  cssMs: number;
  compilerProcesses: number;
  output: string;
}
const samples: Row[] = [];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  for (let round = 0; round < rounds; round++) {
    for (const joined of round % 2 ? [true, false] : [false, true]) {
      const dir = join(scratch, (joined ? 'joined-' : 'vite-') + round);
      await mkdir(dir);
      const files = {
        'index.html': html,
        'main.tsx': main,
        'Counter.tsx': component(0),
        'style.css': css(0),
        'editor.joinbud.ts': 'export const heading="Order editor";',
        'vite.config.mts': config(joined),
      };
      for (const [name, data] of Object.entries(files)) await writeFile(join(dir, name), data);
      const lease = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(null) }),
        port = lease.port;
      await lease.stop(true);
      const env = {
        ...process.env,
        NODE_ENV: 'development',
        PATH: [bin, process.env.PATH].join(delimiter),
        BENCH_NATIVE_BINARY: native,
        BENCH_NATIVE_PROXY: nativeProxy,
        BENCH_APP_BUILD_LOG: join(dir, 'application-tools.log'),
        BENCH_NATIVE_LOG: join(dir, 'compiler.log'),
      };
      const command = Bun.spawn(
        [
          process.execPath,
          '--bun',
          'vite',
          '--host',
          '127.0.0.1',
          '--port',
          String(port),
          '--strictPort',
          '--config',
          'vite.config.mts',
        ],
        {
          cwd: dir,
          env,
          stdout: Bun.file(join(dir, 'server.log')),
          stderr: Bun.file(join(dir, 'errors.log')),
        },
      );
      const context = await driver.newContext(),
        page = await context.newPage(),
        origin = `http://127.0.0.1:${port}`,
        errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(10000);
      try {
        let ready = false;
        for (let i = 0; i < 200; i++) {
          if (command.exitCode !== null) break;
          try {
            const r = await fetch(origin);
            await r.text();
            if (r.ok) {
              ready = true;
              break;
            }
          } catch {}
          await pause(25);
        }
        assert(ready, `Vite did not start: ${await Bun.file(join(dir, 'server.log')).text()}`);
        await page.goto(origin);
        await page.getByRole('button', { name: 'v0 count 0' }).click();
        await page.getByRole('button', { name: 'v0 count 1' }).waitFor();
        assert.equal(await page.title(), 'Order editor');
        await page.evaluate(() => {
          document.documentElement.dataset.original = 'mounted';
        });
        for (const rev of [1, 2]) {
          // Vite's Linux watcher suppresses same-path changes for 50 ms. Saves are distinct
          // editor actions, so pause outside the measured window before each one.
          await pause(150);
          const startTsx = performance.now();
          await writeFile(join(dir, 'Counter.tsx'), component(rev));
          await page.waitForFunction(
            (i) => document.getElementById('value')?.textContent === `v${i} count 1`,
            rev,
            { polling: 'raf' },
          );
          const tsxMs = performance.now() - startTsx;
          await pause(150);
          const startCss = performance.now();
          await writeFile(join(dir, 'style.css'), css(rev));
          const color = `rgb(${12 + rev}, 33, 54)`;
          await page.waitForFunction(
            (c) => {
              const el = document.getElementById('value');
              return el && getComputedStyle(el).color === c;
            },
            color,
            { polling: 'raf' },
          );
          const cssMs = performance.now() - startCss;
          assert.equal(await page.locator('html').getAttribute('data-original'), 'mounted');
          assert.deepEqual(errors, []);
          assert(
            !existsSync(env.BENCH_APP_BUILD_LOG),
            'Unexpected application toolchain invocation',
          );
          const compilerProcesses = existsSync(env.BENCH_NATIVE_LOG)
            ? (await readFile(env.BENCH_NATIVE_LOG, 'utf8')).trim().split('\n').length
            : 0;
          assert.equal(compilerProcesses > 0, joined);
          samples.push({
            round: round + 1,
            variant: joined ? 'joinbud' : 'vite',
            save: rev === 1 ? 'first' : 'repeat',
            tsxMs,
            cssMs,
            compilerProcesses,
            output: hash(`v${rev} count 1|${color}|mounted`),
          });
        }
      } catch (error) {
        console.error(
          (
            (await Bun.file(join(dir, 'server.log')).text()) +
            '\n' +
            (await Bun.file(join(dir, 'errors.log')).text())
          ).slice(-2500),
        );
        throw error;
      } finally {
        await context.close();
        command.kill('SIGTERM');
        await command.exited;
      }
    }
    if ((round + 1) % 5 === 0) console.log('Verified HMR round', round + 1, 'of', rounds);
  }
} finally {
  await driver.close();
  await rm(scratch, { recursive: true, force: true });
}
const endingHead = run('git', 'rev-parse', 'HEAD');
assert.deepEqual(await fingerprints(inputs), source);
assert.deepEqual(await fingerprints(built), artifacts);
if (!smoke) assert.equal(run('git', 'diff', '--name-only', head, endingHead, '--', ...inputs), '');
function spread(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  function at(p: number) {
    const n = (sorted.length - 1) * p,
      lo = Math.floor(n);
    return sorted[lo] + (n - lo) * (sorted[Math.ceil(n)] - sorted[lo]);
  }
  return { median: at(0.5), q1: at(0.25), q3: at(0.75), p95: at(0.95) };
}
const summaries = [];
for (const variant of ['vite', 'joinbud'])
  for (const save of ['first', 'repeat']) {
    const rows = samples.filter((r) => r.variant === variant && r.save === save);
    assert.equal(rows.length, rounds);
    assert.equal(new Set(samples.filter((r) => r.save === save).map((r) => r.output)).size, 1);
    summaries.push({
      variant,
      save,
      tsxMs: spread(rows.map((r) => r.tsxMs)),
      cssMs: spread(rows.map((r) => r.cssMs)),
    });
  }
const scenario = {
  id: 'B-HMR',
  rounds,
  seed: 0,
  protocol:
    'Fresh real dev server, compiler process and browser context per pair/variant. Click count once; change JSX label, observe same DOM state; change CSS color and observe computed style. Repeat both on same live server. Host monotonic file write start through browser observation on requestAnimationFrame. No app Cargo/rustc/Go calls permitted. Vite/React Refresh on both variants. TSX and CSS tested on visible app.',
  inputDigest: hash(
    [
      html,
      main,
      component(0),
      component(1),
      component(2),
      css(0),
      css(1),
      css(2),
      config(false),
      config(true),
    ].join('\n'),
  ),
};
const report = {
  schemaVersion: 1,
  source: { head, endingHead, dirty, source, artifacts },
  scenario,
  scenarioSha256: hash(JSON.stringify(scenario)),
  env: {
    recordedAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    release: release(),
    cpu: cpus()[0]?.model,
    ram: totalmem(),
    power:
      process.platform === 'darwin' ? run('/usr/bin/pmset', '-g', 'batt').split('\n')[0] : null,
    bun: Bun.version,
    browser: browserVersion,
    vite: JSON.parse(
      await readFile(join(root, 'apps/compiled-routes/node_modules/vite/package.json'), 'utf8'),
    ).version,
  },
  summaries,
  samples,
};
await mkdir(join(root, 'test-results'), { recursive: true });
await writeFile(
  join(root, 'test-results', `hmr${smoke ? '-smoke' : ''}.json`),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log('Verified', samples.length * 2, 'hot source-to-browser edits');
