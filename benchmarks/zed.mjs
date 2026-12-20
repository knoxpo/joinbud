/** Measure time to real diagnostic reports on fresh editor launches, with a shared warm profile. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, release, totalmem } from 'node:os';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const inputs = [
  'benchmarks/zed.mjs',
  'scripts/zed-test.ts',
  'editors/zed',
  'crates',
  'bun.lock',
  'Cargo.lock',
];
assert.equal(git('status', '--porcelain', '--', ...inputs), '');
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const hashes = () =>
  Object.fromEntries(
    [
      ...git('ls-files', '--', ...inputs).split('\n'),
      'target/debug/joinbud',
      'test-results/zed-workspace/biome.json',
      '.tools/editors/zed-profile/extensions/installed/joinbud-lsp/extension.wasm',
    ].map((file) => [file, digest(file)]),
  );
const machine = {
  arch: arch(),
  os: release(),
  cpu: cpus()[0].model,
  memory: totalmem(),
  bun: Bun.version,
};
const report = {
  head: git('rev-parse', 'HEAD'),
  base: git('rev-parse', 'main'),
  machine,
  hashes: hashes(),
  runs: [],
};
const dir = 'test-results/zed-host';
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e.code !== 'ESRCH') throw e;
    return false;
  }
};
for (let pair = 0; pair < 30; pair++) {
  for (const enabled of pair % 2 ? [true, false] : [false, true]) {
    const mode = enabled ? 'enabled' : 'control';
    execFileSync(
      process.execPath,
      ['scripts/zed-test.ts', '--startup', ...(enabled ? [] : ['--control'])],
      { stdio: 'inherit' },
    );
    const run = JSON.parse(readFileSync(`${dir}/startup-${mode}.json`, 'utf8'));
    assert.equal(run.mode, mode);
    const pids = run.end.map((r) => r.pid);
    for (let attempt = 0; attempt < 50 && pids.some(alive); attempt++) await Bun.sleep(100);
    assert(!pids.some(alive), 'Observed process remained after editor teardown');
    const first = (server) =>
      run.events.find((e) => e.server === server && e.method === 'diagnostics' && e.rules.length)
        ?.atMs;
    const readyMs = Math.max(first('biome'), first('vtsls'), enabled ? first('joinbud') : 0);
    assert(Number.isFinite(readyMs) && readyMs > 0);
    report.runs.push({ pair, readyMs, exited: pids.length, ...run });
    writeFileSync(`${dir}/launches.json`, `${JSON.stringify(report, null, 2)}\n`);
    console.log(pair, mode, readyMs);
  }
}
assert.deepEqual(hashes(), report.hashes);
