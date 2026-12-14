/** Measure native stdio round trips against a Vite-built, saved route contract with real unsaved overlays. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const app = resolve(root, 'apps/compiled-routes');
const cli = resolve(root, 'target/debug/joinbud');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const paths = [
  'benchmarks/editor.mjs',
  'Cargo.toml',
  'Cargo.lock',
  'bun.lock',
  'rust-toolchain.toml',
  'crates/joinbud-cli',
  'crates/joinbud-compiler',
  'crates/joinbud-analysis',
  'packages/compiler',
  'packages/vite',
  'apps/compiled-routes',
];
const sourceHead = git('rev-parse', 'HEAD');
const clean = () =>
  assert.equal(
    git('status', '--porcelain=v1', '--untracked-files=all', '--', ...paths),
    '',
    'Commit relevant editor measurement inputs first.',
  );
clean();
const digest = async (file) =>
  createHash('sha256')
    .update(await readFile(resolve(root, file)))
    .digest('hex');
const sourceSha256 = Object.fromEntries(
  await Promise.all(
    git('ls-files', '--', ...paths)
      .split('\n')
      .map(async (file) => [file, await digest(file)]),
  ),
);
const binarySha256 = await digest(cli);
const receipt = JSON.parse(await readFile(resolve(app, '.joinbud/build-ssr.json'), 'utf8'));
const builds = {};
for (const environment of ['ssr', 'client']) {
  try {
    const last = JSON.parse(
      await readFile(resolve(app, `.joinbud/build-${environment}.json`), 'utf8'),
    );
    const report = JSON.parse(await readFile(resolve(app, last.report), 'utf8'));
    if (
      last.generation === report.generation &&
      last.environment === environment &&
      report.environment === environment &&
      last.routeGeneration === report.routeGeneration
    )
      builds[environment] = last.generation;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
assert(builds.ssr && builds.ssr === receipt.generation);
const expectedBuild = builds.client ?? builds.ssr;
const uri = pathToFileURL(resolve(app, 'main.mts')).href;
const saved = await readFile(resolve(app, 'main.mts'), 'utf8');
const samples = [];
async function run() {
  const start = performance.now();
  const process = spawn(cli, ['lsp', '--stdio'], { cwd: app, stdio: ['pipe', 'pipe', 'inherit'] });
  const resources = () => {
    const [rss, cpu] = execFileSync('ps', ['-p', String(process.pid), '-o', 'rss=,time='], {
      encoding: 'utf8',
    })
      .trim()
      .split(/\s+/);
    const seconds = cpu.split(':').reduce((v, s) => 60 * v + Number(s), 0);
    assert(Number(rss) > 0 && Number.isFinite(seconds));
    return { rssKiB: Number(rss), cpuSeconds: seconds };
  };
  let seq = 0,
    buffer = Buffer.alloc(0);
  const pending = new Map();
  const exited = new Promise((yes, no) => {
    process.once('error', no);
    process.once('exit', yes);
  });
  process.stdout.on('data', (data) => {
    buffer = Buffer.concat([buffer, data]);
    while (true) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) break;
      const n = Number(/^Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1]);
      assert(Number.isSafeInteger(n) && n >= 0 && n <= 1024 * 1024);
      if (buffer.length < end + 4 + n) break;
      const message = JSON.parse(buffer.subarray(end + 4, end + 4 + n).toString());
      buffer = buffer.subarray(end + 4 + n);
      const callback = pending.get(message.id);
      if (callback) {
        pending.delete(message.id);
        callback(message);
      }
    }
  });
  const send = (method, params, id) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    process.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  const request = (method, params) =>
    new Promise((yes, no) => {
      const id = ++seq;
      const timeout = setTimeout(() => no(new Error(`No native reply to ${method}`)), 8000);
      pending.set(id, (message) => {
        clearTimeout(timeout);
        if (message.error) no(new Error(JSON.stringify(message.error)));
        else yes(message.result);
      });
      send(method, params, id);
    });
  try {
    const info = await request('initialize', {
      rootUri: pathToFileURL(app).href,
      capabilities: {},
      initializationOptions: { joinbud: { entry: 'main.mts', analyzerVersion: 1 } },
    });
    assert.equal(info.serverInfo.name, 'joinbud');
    const readyMs = performance.now() - start;
    send('initialized', {});
    const doc = { uri };
    send('textDocument/didOpen', {
      textDocument: { uri, languageId: 'typescript', version: 1, text: saved },
    });
    const before = await request('joinbud/documentStatus', { textDocument: doc });
    assert.equal(before.generatedContractGeneration, receipt.routeGeneration);
    assert.equal(before.runtimeBuildGeneration, expectedBuild);
    const cold = performance.now();
    const diagnostics = await request('textDocument/diagnostic', { textDocument: doc });
    assert.equal(diagnostics.items.length, 0);
    const indexMs = performance.now() - cold;
    const indexed = resources();
    const edits = [];
    for (let i = 0; i < 30; i++) {
      const lookup = `match.href({routeId:'unknown${i}'});`;
      const text =
        "import {routes} from './explicit.mts';\nimport {createRouteMatcher} from '@joinbud/router';\nconst match=createRouteMatcher(routes,{rootId:'sample'});\n" +
        lookup +
        "\nmatch.href({routeId:'billing'});";
      const editStart = performance.now();
      send('textDocument/didChange', {
        textDocument: { uri, version: i + 2 },
        contentChanges: [{ text }],
      });
      const report = await request('textDocument/diagnostic', { textDocument: doc });
      assert(report.items.some((item) => item.code === 'JB-ROUTE-002'));
      const editMs = performance.now() - editStart;
      const completionStart = performance.now();
      const completion = await request('textDocument/completion', {
        textDocument: doc,
        position: { line: 3, character: lookup.indexOf('unknown') + 2 },
      });
      assert(completion.items.some((item) => item.label === 'billing'));
      const completionMs = performance.now() - completionStart;
      const status = await request('joinbud/documentStatus', { textDocument: doc });
      assert.equal(status.documentVersion, i + 2);
      assert.equal(status.generatedContractGeneration, receipt.routeGeneration);
      assert.equal(status.runtimeBuildGeneration, expectedBuild);
      const target = { textDocument: doc, position: { line: 4, character: 23 } };
      const hoverStart = performance.now();
      const hover = await request('textDocument/hover', target);
      assert(hover.contents.value.includes('billing'));
      const hoverMs = performance.now() - hoverStart;
      const cancelStart = performance.now();
      const late = request('textDocument/references', {
        ...target,
        context: { includeDeclaration: true },
      });
      send('$/cancelRequest', { id: seq });
      let cancelled = false;
      try {
        await late;
      } catch (e) {
        assert.equal(JSON.parse(e.message).code, -32800);
        cancelled = true;
      }
      const settleMs = performance.now() - cancelStart;
      edits.push({ editMs, completionMs, hoverMs, cancelled, settleMs });
    }
    const active = resources();
    send('textDocument/didClose', { textDocument: doc });
    await new Promise((done) => setTimeout(done, 100));
    const idleStart = resources();
    await new Promise((done) => setTimeout(done, 300));
    const idleEnd = resources();
    await request('shutdown', null);
    send('exit', null);
    process.stdin.end();
    assert.equal(await exited, 0);
    samples.push({ readyMs, indexMs, indexed, active, idleStart, idleEnd, edits });
  } finally {
    if (process.exitCode === null) process.kill();
  }
}
for (let i = 0; i < 30; i++) await run();
clean();
const p95 = (values) => values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
const edits = samples.flatMap((s) => s.edits);
const metrics = {
  readyMs: p95(samples.map((s) => s.readyMs)),
  indexMs: p95(samples.map((s) => s.indexMs)),
  ...Object.fromEntries(
    ['editMs', 'completionMs', 'hoverMs', 'settleMs'].map((key) => [
      key,
      p95(edits.map((e) => e[key])),
    ]),
  ),
  cancelled: edits.filter((e) => e.cancelled).length,
  peakSampleKiB: Math.max(
    ...samples.flatMap((s) => [s.indexed.rssKiB, s.active.rssKiB, s.idleEnd.rssKiB]),
  ),
  idleSeconds: samples.reduce((n, s) => n + s.idleEnd.cpuSeconds - s.idleStart.cpuSeconds, 0),
};
console.log(metrics);
assert(
  metrics.cancelled > 0 &&
    metrics.readyMs <= 100 &&
    metrics.indexMs <= 100 &&
    metrics.editMs <= 50 &&
    metrics.completionMs <= 50 &&
    metrics.hoverMs <= 50 &&
    metrics.settleMs <= 50 &&
    metrics.peakSampleKiB <= 65536 &&
    metrics.idleSeconds <= 0.3,
);
assert.equal(await digest(cli), binarySha256);
for (const [file, expected] of Object.entries(sourceSha256))
  assert.equal(await digest(file), expected, file);
const output = resolve(root, 'test-results/native-editor.json');
await mkdir(resolve(root, 'test-results'), { recursive: true });
await writeFile(
  output,
  `${JSON.stringify(
    {
      platform: process.platform,
      arch: process.arch,
      sourceHead,
      sourceSha256,
      binarySha256,
      routeGeneration: receipt.routeGeneration,
      runtimeBuildGeneration: expectedBuild,
      completedEnvironmentBuilds: builds,
      method:
        'Thirty fresh native stdio sessions, initial saved indexing and 30 diagnostic/completion/hover and immediately cancelled reference requests (late successful replies counted separately), with post-close RSS and cumulative CPU snapshots 300 ms apart for successive unsaved bad route IDs per session. The emitted contract and completed SSR build remain the original versions. Each applicable client/SSR receipt is checked against its emitted report; when both are present, project status selects the completed client build.',
      samples,
      metrics,
    },
    null,
    2,
  )}\n`,
);
console.log(
  'Verified 30 launches and 900 unsaved route diagnostic/completion sequences using the saved Vite generation.',
);
