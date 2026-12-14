import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { nativeEnvironment } from '../../scripts/native-env.ts';
import { typegen } from './typegen.mjs';

const root = resolve(import.meta.dir, '../..'),
  smoke = process.argv.includes('--smoke'),
  // Record uncommitted measured inputs by path and content hash instead of refusing to run.
  allowDirty = process.argv.includes('--allow-dirty');
const env = { ...nativeEnvironment, NODE_ENV: 'production' };
const rounds = smoke ? 1 : 30;
function invoke(cmd, cwd = root) {
  const r = Bun.spawnSync(cmd, { cwd, env });
  assert.equal(r.exitCode, 0, [...cmd, r.stdout.toString(), r.stderr.toString()].join('\n'));
  return r.stdout.toString().trim();
}
const names = (cmd) => invoke(cmd).split('\n').filter(Boolean);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hashes = (paths) =>
  Object.fromEntries(paths.map((p) => [p, sha(readFileSync(join(root, p)))]));
const code = [
  'crates/joinbud-analysis',
  'crates/joinbud-compiler',
  'crates/joinbud-cli',
  'packages/router',
  'packages/signals',
  'packages/di',
];
const inputs = [
  'Cargo.lock',
  'Cargo.toml',
  'bun.lock',
  'rust-toolchain.toml',
  'scripts/native-env.ts',
  'apps/compiled-routes/package.json',
  ...code.flatMap((p) => [
    p + (p.startsWith('crates/') ? '/Cargo.toml' : '/package.json'),
    ...names(['git', 'ls-files', `${p}/src`]).filter((f) => !f.includes('.test.')),
  ]),
  ...['run.mjs', 'navigation.mjs', 'control.mjs', 'typegen.mjs', 'feature.mjs', 'view.mjs'].map(
    (f) => `benchmarks/routing/${f}`,
  ),
];
const dirty = () =>
  invoke(['git', 'status', '--porcelain=v1', '--untracked-files=all', '--', ...inputs]);
const dirtyInputs = dirty()
  .split('\n')
  .filter(Boolean)
  .map((line) => line.trim());
if (!smoke && !allowDirty)
  assert.deepEqual(dirtyInputs, [], 'Commit benchmark inputs before recording');
const head = invoke(['git', 'rev-parse', 'HEAD']);
const source = hashes(inputs);
invoke(['cargo', 'build', '--locked', '-p', 'joinbud-cli']);
for (const name of ['signals', 'di', 'router'])
  invoke([process.execPath, 'run', '--cwd', `packages/${name}`, 'build']);
const cli = join(root, 'target/debug/joinbud');
const artifacts = [
  'target/debug/joinbud',
  ...['signals', 'di', 'router'].flatMap((name) =>
    readdirSync(join(root, 'packages', name, 'dist'))
      .filter((f) => f.endsWith('.js'))
      .sort()
      .map((f) => `packages/${name}/dist/${f}`),
  ),
];
const built = hashes(artifacts);
const scope = join(root, 'apps/compiled-routes/.cache');
mkdirSync(scope, { recursive: true });
const temp = mkdtempSync(join(scope, 'routing-bench-'));
const raw = [];
try {
  for (let i = 0; i < rounds; i++) {
    const styles = i % 2 === 0 ? ['explicit', 'files'] : ['files', 'explicit'];
    const modes = i % 2 === 0 ? ['eager', 'lazy', 'disabled'] : ['disabled', 'lazy', 'eager'];
    const generation = {},
      navigation = {};
    for (const style of styles)
      generation[style] = typegen({
        dir: join(temp, `round-${i}-${style}`),
        style,
        cli,
        invoke,
        checkTypes: i === 0,
      });
    for (const revision of ['initial', 'edited'])
      assert.equal(
        generation.explicit[revision].modelSha256,
        generation.files[revision].modelSha256,
      );
    for (const mode of modes)
      navigation[mode] = JSON.parse(
        invoke(
          mode === 'disabled'
            ? [process.execPath, 'benchmarks/routing/control.mjs']
            : [process.execPath, 'benchmarks/routing/navigation.mjs', mode],
        ),
      );
    assert.equal(navigation.eager.digest, navigation.lazy.digest);
    assert.equal(navigation.eager.ssrDigest, navigation.lazy.ssrDigest);
    raw.push({
      round: i + 1,
      typegenOrder: styles,
      navigationOrder: modes,
      generation,
      navigation,
    });
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
assert.deepEqual(hashes(inputs), source);
assert.deepEqual(hashes(artifacts), built);
assert.deepEqual(
  dirty()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.trim()),
  dirtyInputs,
  'Measured inputs changed',
);
function distribution(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const quantile = (q) => {
    const position = (sorted.length - 1) * q,
      lo = Math.floor(position),
      hi = Math.ceil(position);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (position - lo);
  };
  return {
    count: sorted.length,
    median: quantile(0.5),
    p25: quantile(0.25),
    p75: quantile(0.75),
    descriptiveP95: quantile(0.95),
  };
}
const typegenNs = Object.fromEntries(
  ['explicit', 'files'].map((style) => [
    style,
    Object.fromEntries(
      ['firstNs', 'unchangedNs', 'checkNs', 'editNs'].map((stage) => [
        stage,
        distribution(raw.map((r) => r.generation[style][stage])),
      ]),
    ),
  ]),
);
const navigationNs = Object.fromEntries(
  ['eager', 'lazy'].map((mode) => {
    const pick = (f) => distribution(raw.map((r) => f(r.navigation[mode])));
    return [
      mode,
      {
        setup: pick((n) => n.setup.totalNs),
        firstCommit: pick((n) => n.cold.totalNs),
        setupThroughFirstView: pick((n) => n.setup.totalNs + n.cold.withViewNs),
        warmCommit: pick((n) => distribution(n.warm.map((v) => v.totalNs)).median),
        coldDefinitionLoad: pick((n) => n.setup.definitionLoadNs + n.cold.definitionLoadNs),
        coldViewLoad: pick((n) => n.setup.viewLoadNs + n.cold.viewLoadNs),
        warmEntryGuard: pick((n) => distribution(n.warm.map((v) => v.enterNs)).median),
        warmLeaveGuard: pick((n) => distribution(n.warm.map((v) => v.leaveNs)).median),
        warmResolver: pick((n) => distribution(n.warm.map((v) => v.resolverNs)).median),
        denied: pick((n) => n.cancelled.totalNs),
        serverDocument: pick((n) => n.server.documentNs),
        serverPost: pick((n) => n.server.dataNs),
        outletOpen: pick((n) => distribution(n.outlets.map((v) => v.openNs)).median),
        outletClose: pick((n) => distribution(n.outlets.map((v) => v.closeNs)).median),
        // B-ROUTE-SSR: first streamed document per process, then the median of the later nine.
        ssrFirstDocument: pick((n) => n.ssr[0].documentNs),
        ssrFirstByte: pick((n) => distribution(n.ssr.slice(1).map((v) => v.firstByteNs)).median),
        ssrDocument: pick((n) => distribution(n.ssr.slice(1).map((v) => v.documentNs)).median),
      },
    ];
  }),
);
// Router-disabled control: the same scope, guard, resolver and view work called directly.
const control = (f) => distribution(raw.map((r) => f(r.navigation.disabled)));
navigationNs.disabled = {
  firstCommit: control((n) => n.cold.totalNs),
  firstView: control((n) => n.cold.withViewNs),
  warmCommit: control((n) => distribution(n.warm.map((v) => v.totalNs)).median),
};
const result = {
  sourceHead: head,
  dirtyInputs,
  sourceSha256: source,
  artifactSha256: built,
  smoke,
  rounds,
  environment: {
    cpu: cpus()[0].model,
    os: process.platform,
    arch: process.arch,
    release: release(),
    memoryBytes: totalmem(),
    bun: Bun.version,
    cargo: invoke(['cargo', '--version']),
    rustc: invoke(['rustc', '--version']),
    ts: invoke([process.execPath, '--bun', 'tsc', '--version']),
    runtime: 'production',
    nativeProfile: 'dev',
  },
  summary: { typegenNs, navigationNs },
  raw,
};
mkdirSync(join(root, 'test-results'), { recursive: true });
const out = join(root, 'test-results', smoke ? 'routing-smoke.json' : 'routing.json');
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
console.log(
  `Verified ${rounds} pairs of type-generation and headless navigation workloads. ${out}`,
);
