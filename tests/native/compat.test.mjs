import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bundle } from '../../packages/native/dist/bundle.js';
import {
  addonDiagnostic,
  compatibilityReport,
  importDiagnostic,
  nativeAddon,
  qualifiedTarget,
  qualifiedTargets,
  qualifyNativeAddon,
  rejectedImports,
} from '../../packages/native-compat/dist/index.js';

const fixture = fileURLToPath(new URL('../fixtures/native/compat/', import.meta.url));
const react = fileURLToPath(
  new URL('../../packages/native-react/node_modules/react', import.meta.url),
);
const bunTarget = qualifiedTargets.find(({ runtime }) => runtime === 'bun');

test('compatibility evidence requires the exact runtime, version, and reached entry point', () => {
  const inputs = {
    packages: [
      { name: 'zod', version: '4.6.7', entrypoints: ['zod'] },
      { name: 'zod', version: '4.6.7', entrypoints: ['zod/v4'] },
      { name: 'zod', version: '4.6.6', entrypoints: ['zod'] },
    ],
    imports: ['fs/promises', 'node:fs/promises', 'node:events'],
    target: qualifiedTarget,
    profile: 'hybrid',
  };
  const report = compatibilityReport(inputs);
  assert.equal(report.profile, 'hybrid');
  assert.deepEqual(
    report.packages.map(({ status }) => status),
    ['supported', 'analyzable', 'analyzable'],
  );
  assert.deepEqual(
    report.builtins.map(({ name, status }) => [name, status]),
    [
      ['node:events', 'analyzable'],
      ['node:fs/promises', 'supported'],
    ],
  );
  const otherTarget = { ...qualifiedTarget, arch: 'x64' };
  assert.equal(
    compatibilityReport({ ...inputs, target: otherTarget }).packages[0].status,
    'analyzable',
  );
  assert.equal(qualifyNativeAddon(nativeAddon, '4.3.5', otherTarget), undefined);
  assert.equal(qualifyNativeAddon(nativeAddon, '4.3.4', qualifiedTarget), undefined);
  assert.match(qualifyNativeAddon(nativeAddon, '4.3.5', qualifiedTarget).sha256, /^[0-9a-f]{64}$/);

  // Bun evidence belongs to the Bun target only.
  const bun = compatibilityReport({ packages: [], imports: ['bun:sqlite'], target: bunTarget });
  assert.deepEqual(
    bun.builtins.map(({ name, status, probes }) => [name, status, probes]),
    [['bun:sqlite', 'supported', ['bun-sqlite']]],
  );
  assert.equal(
    compatibilityReport({ packages: [], imports: ['bun:sqlite'], target: qualifiedTarget })
      .builtins[0].status,
    'analyzable',
  );
  assert.equal(qualifyNativeAddon(nativeAddon, '4.3.5', bunTarget), undefined);
});

test('the import policy allows built-ins of the selected runtime and keeps server code out', () => {
  assert.equal(importDiagnostic('react-dom'), undefined);
  assert.equal(importDiagnostic('react-dom/client'), undefined);
  assert(!rejectedImports.some(({ pattern }) => pattern.test('react-dom/client')));
  assert.equal(importDiagnostic('server-only').code, 'NATIVE_COMPAT_SERVER_ONLY');
  assert.equal(importDiagnostic('react-native-web').code, 'NATIVE_COMPAT_BROWSER_ONLY');
  for (const specifier of ['node:sqlite', 'node:worker_threads', 'fs', 'zod']) {
    assert.equal(importDiagnostic(specifier, 'node'), undefined, specifier);
    assert.equal(importDiagnostic(specifier, 'bun'), undefined, specifier);
  }
  assert.equal(importDiagnostic('bun:sqlite', 'node').code, 'NATIVE_COMPAT_RUNTIME');
  assert.equal(importDiagnostic('bun', 'node').code, 'NATIVE_COMPAT_RUNTIME');
  assert.equal(importDiagnostic('bun:sqlite', 'bun'), undefined);
  assert.equal(importDiagnostic('./scanner.node').code, 'NATIVE_COMPAT_ADDON');

  const linux = { ...qualifiedTarget, platform: 'linux', arch: 'x64' };
  const addon = { name: '@tailwindcss/oxide-darwin-arm64', version: '4.3.5' };
  assert.equal(
    addonDiagnostic({ ...addon, os: ['darwin'], cpu: ['arm64'] }, qualifiedTarget),
    undefined,
  );
  assert.equal(addonDiagnostic({ ...addon, os: ['darwin'] }, linux).code, 'NATIVE_COMPAT_ADDON');
  assert.equal(addonDiagnostic({ ...addon, os: ['!linux'] }, linux).code, 'NATIVE_COMPAT_ADDON');
  assert.equal(addonDiagnostic({ ...addon, cpu: ['arm64'] }, linux).code, 'NATIVE_COMPAT_ADDON');
});

test('unsupported dependencies fail at their source location with deterministic import chains', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'joinbud-compat-diagnostics-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'App.ts');
  const shared = join(dir, 'shared.ts');
  await Promise.all([
    writeFile(entry, 'import "./shared"; export default function App() { return null; }'),
    writeFile(join(dir, 'orders.server.ts'), 'export const orders = [];'),
    writeFile(join(dir, 'orders.server.json'), '{}'),
  ]);
  const cases = [
    ['import "react-native-web";', 'NATIVE_COMPAT_BROWSER_ONLY', ' -> react-native-web'],
    [
      'import "node:example-api-unavailable";',
      'NATIVE_COMPAT_NODE_API',
      ' -> node:example-api-unavailable',
    ],
    ['import "bun:sqlite";', 'NATIVE_COMPAT_RUNTIME', ' -> bun:sqlite'],
    ['import "./missing.node";', 'NATIVE_COMPAT_ADDON', ' -> ./missing.node'],
    ['import "server-only";', 'NATIVE_COMPAT_SERVER_ONLY', ' -> server-only'],
    ['import "./orders.server.json";', 'NATIVE_COMPAT_SERVER_ONLY', ' -> orders.server.json'],
    [
      'import { orders } from "./orders.server"; console.log(orders);',
      'NATIVE_COMPAT_SERVER_ONLY',
      ' -> orders.server.ts',
    ],
    ['const name = "./unknown"; import(name);', 'NATIVE_DYNAMIC_IMPORT', ''],
    ['const name = "./unknown"; require(name);', 'NATIVE_DYNAMIC_REQUIRE', ''],
  ];
  for (const [source, code, suffix] of cases) {
    await writeFile(shared, `// Import below\n${source}`);
    const analyze = () => bundle(dir, entry).catch((error) => error.diagnostics);
    const first = await analyze();
    assert.deepEqual(await analyze(), first);
    assert.equal(first.length, 1, source);
    assert.equal(first[0].code, code, source);
    assert.equal(first[0].file, shared, source);
    assert.equal(first[0].line, 2, source);
    assert(first[0].column > 1, source);
    assert.equal(first[0].message.split('\n').at(-1), `Import chain: App.ts -> shared.ts${suffix}`);
  }
});

test('a package with a native addon stays external and builds with a warning', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'joinbud-compat-addon-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const addon = join(dir, 'node_modules', 'example-addon');
  await mkdir(join(addon, 'build', 'Release'), { recursive: true });
  await Promise.all([
    writeFile(join(addon, 'build', 'Release', 'addon.node'), ''),
    writeFile(join(addon, 'index.js'), 'module.exports = require("./build/Release/addon.node");'),
    writeFile(
      join(dir, 'App.ts'),
      'import addon from "example-addon"; console.log(addon); export default function App() { return null; }',
    ),
  ]);
  const manifest = (fields) =>
    writeFile(
      join(addon, 'package.json'),
      JSON.stringify({ name: 'example-addon', version: '1.2.3', main: 'index.js', ...fields }),
    );
  await manifest({});
  const built = await bundle(dir, join(dir, 'App.ts'));
  assert(built.externalImports.includes('example-addon'));
  assert.equal(built.warnings.length, 1);
  assert.match(built.warnings[0], /^example-addon@1\.2\.3 contains a native addon/);
  const [entry] = built.compatibility.packages;
  assert.deepEqual(
    [entry.name, entry.version, entry.nativeAddon],
    ['example-addon', '1.2.3', true],
  );

  const elsewhere = process.platform === 'win32' ? 'darwin' : 'win32';
  await manifest({ os: [elsewhere] });
  const [diagnostic] = await bundle(dir, join(dir, 'App.ts')).catch((error) => error.diagnostics);
  assert.equal(diagnostic.code, 'NATIVE_COMPAT_ADDON');
  assert.match(diagnostic.message, /example-addon/);
});

test('the built-in probe corpus passes on Node and on Bun', () => {
  const script = `import { runBuiltinProbes } from ${JSON.stringify(join(fixture, 'src', 'builtin-probes.mjs'))};
const names = [];
await runBuiltinProbes(async (name, _probe, run) => { await run(); names.push(name); });
console.log(JSON.stringify(names));`;
  const expected = ['node:fs/promises', 'node:buffer', 'node:crypto', 'node:http', 'node:sqlite'];
  for (const [runtime, args] of [
    ['node', ['--input-type=module', '-e', script]],
    ['bun', ['-e', script]],
  ]) {
    const result = spawnSync(runtime, args, { encoding: 'utf8', timeout: 30_000 });
    assert.equal(result.status, 0, `${runtime}: ${result.stderr}`);
    assert.deepEqual(JSON.parse(result.stdout), expected, runtime);
  }
  const bun = spawnSync('bun', [join(fixture, 'bun', 'src', 'smoke.mjs')], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(bun.status, 0, bun.stderr);
  const evidence = JSON.parse(bun.stdout);
  assert.equal(evidence.runtime, 'bun');
  assert.deepEqual(
    evidence.evidence.map(({ name, probe }) => [name, probe]),
    [
      ['bun:sqlite', 'bun-sqlite'],
      ['Bun.file', 'bun-file'],
      ['Bun.serve', 'bun-serve'],
    ],
  );
});

test('a Bun runtime worker bundles bun:sqlite and runs it under Bun', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'joinbud-compat-bun-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(join(fixture, 'bun'), dir, { recursive: true });
  await mkdir(join(dir, 'node_modules'));
  await symlink(react, join(dir, 'node_modules', 'react'), 'junction');
  const entry = join(dir, 'src', 'App.jsx');

  const onNode = await bundle(dir, entry).catch((error) => error.diagnostics);
  assert.equal(onNode[0].code, 'NATIVE_COMPAT_RUNTIME');

  const built = await bundle(dir, entry, undefined, new Map(), { runtime: 'bun' });
  assert.equal(built.runtime, 'bun');
  assert(built.externalImports.includes('bun:sqlite'));
  assert.equal(built.compatibility.target.runtime, 'bun');
  assert(built.compatibility.builtins.some(({ name }) => name === 'bun:sqlite'));
  const worker = join(dir, 'worker.cjs');
  await writeFile(worker, built.worker);
  const child = spawn('bun', [worker], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const deadline = setTimeout(() => child.kill(), 15_000);
  try {
    let text = '';
    while (!/Bun probes: \d+ passed|failed/.test(text)) {
      const next = await lines.next();
      assert(!next.done, 'The Bun worker exited before the probes finished');
      const frame = JSON.parse(next.value);
      assert.equal(frame.kind, 'commit', frame.message);
      text = JSON.stringify(frame.children);
    }
    assert.match(text, /Bun probes: 3 passed/);
  } finally {
    clearTimeout(deadline);
    child.stdin.end();
    await exited;
  }
  assert.equal(child.exitCode, 0);
});
