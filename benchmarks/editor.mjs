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
if (process.argv.includes('--churn')) {
  await churn();
  process.exit(0);
}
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

/** `--churn` (A-94/LSP-17): repeated workspace-folder changes and full process lifecycles against
 * the release native server, sampling RSS, threads and child processes, and asserting that both
 * stay bounded and that every process exits cleanly without leaving an orphan. */
async function churn() {
  const { cp, mkdtemp, realpath, rm } = await import('node:fs/promises');
  const { cpus, release, tmpdir, totalmem } = await import('node:os');
  const binary = 'target/release/joinbud';
  const server = resolve(root, binary);
  const warmup = 10,
    cycles = 60,
    launches = 50,
    retained = 30;
  // Bounds, set against the retention control below (same session work, folders never removed):
  // on this M1 Max it grew 1152 KiB over 30 cycles, about 41 KiB per cycle of two workspaces.
  // RSS after the last measured cycle may exceed RSS after warm-up by at most 1 MiB, which a
  // leak of that size crosses in about 25 of the 60 measured cycles, while staying well above
  // 16 KiB page and allocator noise. The least-squares RSS slope over measured cycles must stay
  // below 8 KiB per cycle, and the control slope must be at least twice that bound so the bound
  // is shown to detect retained workspaces. Shutdown and exit must each finish within 500 ms.
  const bounds = { rssGrowthKiB: 1024, rssSlopeKiBPerCycle: 8, exitMs: 500, shutdownMs: 500 };
  const head = git('rev-parse', 'HEAD');
  const dirtyInputs = execFileSync(
    'git',
    ['status', '--porcelain=v1', '--untracked-files=all', '--', ...paths],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3));
  const hash = async (file) =>
    createHash('sha256')
      .update(await readFile(resolve(root, file)))
      .digest('hex');
  const hashes = async () =>
    Object.fromEntries(
      await Promise.all(
        git('ls-files', '--', ...paths)
          .split('\n')
          .map(async (file) => [file, await hash(file)]),
      ),
    );
  const sourceSha256 = await hashes();
  const binarySha256 = await hash(binary);
  const base = await realpath(await mkdtemp(resolve(tmpdir(), 'joinbud-churn-')));
  const template = resolve(base, 'template');
  for (const file of git('ls-files', '--', 'apps/compiled-routes').split('\n'))
    await cp(resolve(root, file), resolve(template, file.slice('apps/compiled-routes/'.length)));
  // Route completion requires the matching generated contract, which is not tracked by git.
  const generated = ['routes.ts', 'routes.lock'];
  const generatedSha256 = {};
  for (const file of generated) {
    await cp(resolve(app, '.joinbud', file), resolve(template, '.joinbud', file));
    generatedSha256[`apps/compiled-routes/.joinbud/${file}`] = await hash(
      `apps/compiled-routes/.joinbud/${file}`,
    );
  }
  let made = 0;
  const fresh = async () => {
    const dir = resolve(base, `w${made++}`);
    await cp(template, dir, { recursive: true });
    return { dir, uri: pathToFileURL(dir).href, doc: pathToFileURL(resolve(dir, 'main.mts')).href };
  };
  const saved = await readFile(resolve(app, 'main.mts'), 'utf8');
  const bad = (n) =>
    "import {routes} from './explicit.mts';\nimport {createRouteMatcher} from '@joinbud/router';\nconst match=createRouteMatcher(routes,{rootId:'sample'});\n" +
    `match.href({routeId:'unknown${n}'});` +
    "\nmatch.href({routeId:'billing'});";
  // Every row except the `ps` listing itself.
  const table = () =>
    execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((line) => {
        const [, pid, ppid, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
        return { pid: Number(pid), ppid: Number(ppid), command };
      })
      .filter((p) => !p.command.startsWith('ps -axo'));
  // Native processes started by this harness that are still alive (by PID and executable path).
  const alive = (pids) => table().filter((p) => pids.has(p.pid) && p.command.startsWith(server));
  const resources = (pid) => {
    const [rss, cpu] = execFileSync('ps', ['-p', String(pid), '-o', 'rss=,time='], {
      encoding: 'utf8',
    })
      .trim()
      .split(/\s+/);
    const threads =
      execFileSync('ps', ['-M', '-p', String(pid)], { encoding: 'utf8' })
        .trim()
        .split('\n').length - 1;
    const children = table().filter((p) => p.ppid === pid).length;
    const cpuSeconds = cpu.split(':').reduce((v, s) => 60 * v + Number(s), 0);
    assert(Number(rss) > 0 && threads > 0 && Number.isFinite(cpuSeconds));
    return { rssKiB: Number(rss), threads, children, cpuSeconds };
  };
  const spawned = new Set();
  const connect = () => {
    const child = spawn(server, ['lsp', '--stdio'], {
      cwd: app,
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    spawned.add(child.pid);
    let seq = 0,
      buffer = Buffer.alloc(0);
    const pending = new Map();
    const logs = [];
    const exited = new Promise((yes, no) => {
      child.once('error', no);
      child.once('exit', (code, signal) => yes({ code, signal, at: performance.now() }));
    });
    child.stdout.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      while (true) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) break;
        const n = Number(/^Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1]);
        assert(Number.isSafeInteger(n) && n >= 0 && n <= 1024 * 1024);
        if (buffer.length < end + 4 + n) break;
        const message = JSON.parse(buffer.subarray(end + 4, end + 4 + n).toString());
        buffer = buffer.subarray(end + 4 + n);
        if (message.method === 'window/logMessage') logs.push(message.params.message);
        const callback = pending.get(message.id);
        if (callback) {
          pending.delete(message.id);
          callback(message);
        }
      }
    });
    const send = (method, params, id) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
      child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    };
    /** Resolves with the whole reply so callers can inspect errors. */
    const call = (method, params) =>
      new Promise((yes, no) => {
        const id = ++seq;
        const timeout = setTimeout(() => no(new Error(`No native reply to ${method}`)), 8000);
        pending.set(id, (message) => {
          clearTimeout(timeout);
          yes(message);
        });
        send(method, params, id);
      });
    const request = async (method, params) => {
      const reply = await call(method, params);
      if (reply.error) throw new Error(`${method}: ${JSON.stringify(reply.error)}`);
      return reply.result;
    };
    return { child, send, call, request, exited, logs };
  };
  const folder = (w) => ({ uri: w.uri, name: w.dir.slice(base.length + 1) });
  const anchor = {
    uri: pathToFileURL(app).href,
    doc: pathToFileURL(resolve(app, 'main.mts')).href,
  };
  const init = (lsp, folders) =>
    lsp.request('initialize', {
      workspaceFolders: folders,
      capabilities: {},
      initializationOptions: { joinbud: { entry: 'main.mts', analyzerVersion: 1 } },
    });
  /** Edit a document to a bad route ID, then require the route diagnostic and completion. */
  const exercise = async (lsp, doc, version, n) => {
    const textDocument = { uri: doc };
    const lookup = `match.href({routeId:'unknown${n}'});`;
    lsp.send('textDocument/didChange', {
      textDocument: { uri: doc, version },
      contentChanges: [{ text: bad(n) }],
    });
    const report = await lsp.request('textDocument/diagnostic', { textDocument });
    assert(report.items.some((item) => item.code === 'JB-ROUTE-002'));
    const completion = await lsp.request('textDocument/completion', {
      textDocument,
      position: { line: 3, character: lookup.indexOf('unknown') + 2 },
    });
    assert(completion.items.some((item) => item.label === 'billing'));
  };
  const open = (lsp, doc, text) =>
    lsp.send('textDocument/didOpen', {
      textDocument: { uri: doc, languageId: 'typescript', version: 1, text },
    });

  // Part 1: one long-lived server; every cycle adds two fresh workspace copies, edits and queries
  // them, leaves one buffer open while its folder is removed, and removes both folders. With
  // `retain`, the same session never removes the folders or closes the buffer: a retention
  // control showing what one leaked workspace per cycle costs in RSS on this measurement.
  async function longLived(count, retain) {
    const lsp = connect();
    const rows = [];
    let anchorVersion = 1;
    try {
      await init(lsp, [{ uri: anchor.uri, name: 'compiled-routes' }]);
      lsp.send('initialized', {});
      open(lsp, anchor.doc, saved);
      const started = resources(lsp.child.pid);
      for (let i = 0; i < count; i++) {
        const start = performance.now();
        const [a, b] = [await fresh(), await fresh()];
        lsp.send('workspace/didChangeWorkspaceFolders', {
          event: { added: [folder(a), folder(b)], removed: [] },
        });
        for (const w of [a, b]) {
          open(lsp, w.doc, saved);
          const status = await lsp.request('joinbud/documentStatus', {
            textDocument: { uri: w.doc },
          });
          assert.equal(status.project, w.uri);
          for (let v = 2; v <= 4; v++) await exercise(lsp, w.doc, v, i * 10 + v);
        }
        await exercise(lsp, anchor.doc, ++anchorVersion, i);
        if (!retain) {
          lsp.send('textDocument/didClose', { textDocument: { uri: b.doc } });
          lsp.send('workspace/didChangeWorkspaceFolders', {
            event: { added: [], removed: [folder(a), folder(b)] },
          });
          // a.doc stayed open: removing its folder must drop its overlay, not keep it reachable.
          const outside = await lsp.call('joinbud/documentStatus', {
            textDocument: { uri: a.doc },
          });
          assert.equal(outside.error?.code, -32602);
          lsp.send('textDocument/didClose', { textDocument: { uri: a.doc } });
          await rm(a.dir, { recursive: true });
          await rm(b.dir, { recursive: true });
        }
        const kept = await lsp.request('joinbud/documentStatus', {
          textDocument: { uri: anchor.doc },
        });
        assert.deepEqual([kept.project, kept.documentVersion], [anchor.uri, anchorVersion]);
        rows.push({
          cycle: i,
          warmup: !retain && i < warmup,
          cycleMs: performance.now() - start,
          ...resources(lsp.child.pid),
        });
      }
      assert.deepEqual(lsp.logs, [], 'rejected notifications');
      const shutdownStart = performance.now();
      await lsp.request('shutdown', null);
      const shutdownMs = performance.now() - shutdownStart;
      const exitStart = performance.now();
      lsp.send('exit', null);
      lsp.child.stdin.end();
      const exit = await lsp.exited;
      assert.deepEqual([exit.code, exit.signal], [0, null]);
      return {
        rows,
        summary: {
          folders: 2 * count,
          started,
          shutdownMs,
          exitMs: exit.at - exitStart,
          exitCode: exit.code,
        },
      };
    } finally {
      if (lsp.child.exitCode === null) lsp.child.kill();
    }
  }
  const { rows, summary: session } = await longLived(warmup + cycles, false);
  // 31 roots per session at most: the server caps a session at 64 workspace folders.
  const control = await longLived(retained, true);

  // Part 2: repeated full lifecycles: start, initialize two roots, work, change folders, shut
  // down with a request still in flight, exit; then no harness-started process may remain.
  const baseline = table().filter((p) => p.ppid === process.pid).length;
  const lifecycles = [];
  for (let i = 0; i < launches; i++) {
    const start = performance.now();
    const [a, b] = [await fresh(), await fresh()];
    const life = connect();
    try {
      await init(life, [{ uri: anchor.uri, name: 'compiled-routes' }, folder(a)]);
      const readyMs = performance.now() - start;
      life.send('initialized', {});
      open(life, a.doc, saved);
      await exercise(life, a.doc, 2, i);
      life.send('workspace/didChangeWorkspaceFolders', {
        event: { added: [folder(b)], removed: [] },
      });
      open(life, b.doc, saved);
      await exercise(life, b.doc, 2, i);
      life.send('workspace/didChangeWorkspaceFolders', {
        event: { added: [], removed: [folder(b)] },
      });
      const working = resources(life.child.pid);
      const late = life.call('textDocument/references', {
        textDocument: { uri: a.doc },
        position: { line: 4, character: 23 },
        context: { includeDeclaration: true },
      });
      const shutdownStart = performance.now();
      const done = await life.call('shutdown', null);
      const shutdownMs = performance.now() - shutdownStart;
      assert.equal(done.result, null);
      const inFlight = await late;
      assert(inFlight.result || inFlight.error?.code === -32800, JSON.stringify(inFlight));
      const exitStart = performance.now();
      life.send('exit', null);
      life.child.stdin.end();
      const exit = await life.exited;
      const exitMs = exit.at - exitStart;
      assert.deepEqual(life.logs, []);
      const remaining = alive(new Set([life.child.pid])).length;
      const children = table().filter((p) => p.ppid === process.pid).length;
      lifecycles.push({
        launch: i,
        readyMs,
        rssKiB: working.rssKiB,
        threads: working.threads,
        childProcesses: working.children,
        inFlightCancelled: inFlight.error?.code === -32800,
        shutdownMs,
        exitMs,
        exitCode: exit.code,
        signal: exit.signal,
        remaining,
        harnessChildren: children,
      });
    } finally {
      if (life.child.exitCode === null) life.child.kill();
    }
    await rm(a.dir, { recursive: true });
    await rm(b.dir, { recursive: true });
  }
  const orphans = alive(spawned).length;
  await rm(base, { recursive: true });

  const measured = rows.filter((r) => !r.warmup);
  const warm = rows[warmup - 1];
  const last = rows.at(-1);
  const mean = (v) => v.reduce((x, y) => x + y, 0) / v.length;
  const slope = (points) => {
    const xs = points.map((r) => r.cycle),
      ys = points.map((r) => r.rssKiB);
    const mx = mean(xs),
      my = mean(ys);
    return (
      xs.reduce((n, x, k) => n + (x - mx) * (ys[k] - my), 0) /
      xs.reduce((n, x) => n + (x - mx) ** 2, 0)
    );
  };
  const metrics = {
    warmRssKiB: warm.rssKiB,
    finalRssKiB: last.rssKiB,
    peakRssKiB: Math.max(...rows.map((r) => r.rssKiB)),
    rssGrowthKiB: last.rssKiB - warm.rssKiB,
    rssSlopeKiBPerCycle: slope(measured),
    controlGrowthKiB: control.rows.at(-1).rssKiB - control.rows[0].rssKiB,
    controlSlopeKiBPerCycle: slope(control.rows),
    threads: [...new Set([...rows, ...control.rows].map((r) => r.threads))].sort((x, y) => x - y),
    childProcesses: Math.max(...[...rows, ...control.rows].map((r) => r.children)),
    maxExitMs: Math.max(session.exitMs, control.summary.exitMs, ...lifecycles.map((l) => l.exitMs)),
    maxShutdownMs: Math.max(
      session.shutdownMs,
      control.summary.shutdownMs,
      ...lifecycles.map((l) => l.shutdownMs),
    ),
    cleanExits: lifecycles.filter((l) => l.exitCode === 0 && l.signal === null).length + 2,
    inFlightCancelled: lifecycles.filter((l) => l.inFlightCancelled).length,
    harnessChildrenBaseline: baseline,
    harnessChildrenAfter: Math.max(...lifecycles.map((l) => l.harnessChildren)),
    orphans,
  };
  console.log(metrics);
  assert(metrics.rssGrowthKiB <= bounds.rssGrowthKiB, 'RSS growth after warm-up');
  assert(metrics.rssSlopeKiBPerCycle <= bounds.rssSlopeKiBPerCycle, 'RSS slope');
  assert(metrics.controlSlopeKiBPerCycle >= 2 * bounds.rssSlopeKiBPerCycle, 'control sensitivity');
  assert.deepEqual(metrics.threads, [rows[0].threads], 'thread count changed');
  assert.equal(metrics.childProcesses, 0);
  assert(metrics.maxExitMs <= bounds.exitMs && metrics.maxShutdownMs <= bounds.shutdownMs);
  assert.equal(metrics.cleanExits, launches + 2);
  assert(lifecycles.every((l) => l.remaining === 0 && l.harnessChildren === baseline));
  assert.equal(orphans, 0);
  assert.equal(await hash(binary), binarySha256, 'binary changed during the run');
  assert.deepEqual(await hashes(), sourceSha256, 'inputs changed during the run');
  const output = resolve(root, 'test-results/native-editor-churn.json');
  await mkdir(resolve(root, 'test-results'), { recursive: true });
  await writeFile(
    output,
    `${JSON.stringify(
      {
        platform: process.platform,
        arch: process.arch,
        host: {
          cpu: cpus()[0].model,
          memoryBytes: totalmem(),
          darwin: release(),
          node: process.version,
        },
        sourceHead: head,
        dirtyInputs,
        sourceSha256,
        generatedSha256,
        binary,
        binarySha256,
        method: `One release native stdio session initialized on apps/compiled-routes with its main.mts open, then ${warmup} warm-up and ${cycles} measured cycles. Each cycle adds two fresh copies of the git-tracked apps/compiled-routes files plus its generated route contract as workspace folders, opens main.mts in each, makes three unsaved bad-route edits per copy with route diagnostic (JB-ROUTE-002) and completion (billing) checks, edits the anchor document, closes one copy's buffer, removes both folders while the other buffer is still open (its status must then be outside every folder), and deletes both copies; RSS, thread count, child-process count and cumulative CPU are sampled after each cycle. Then ${launches} full lifecycles: spawn, initialize the anchor and a fresh copy, edit and query, add, edit and remove a second copy, issue a references request and shut down while it may still be in flight, exit; exit code, shutdown and exit latency, surviving harness-spawned processes and harness child count are recorded. Retention control: a separate session runs ${retained} of the same cycles (copies of git-tracked files plus the generated .joinbud/routes.ts and routes.lock) without removing folders, closing the open buffer or deleting copies, to show the RSS cost of one leaked workspace pair per cycle. Per-workspace route caches are not observable over the protocol; RSS is their proxy.`,
        bounds,
        warmup,
        cycles: rows,
        session,
        retained: control.rows,
        retainedSession: control.summary,
        launches: lifecycles,
        metrics,
      },
      null,
      2,
    )}\n`,
  );
  console.log(
    `Verified ${cycles} measured workspace-folder churn cycles (${session.folders} folders) and ${launches} clean native lifecycles; wrote ${output}.`,
  );
}
