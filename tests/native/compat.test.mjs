import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bundle } from '../../packages/native/dist/bundle.js';
import {
  compatibilityReport,
  nativeAddon,
  qualifiedTarget,
  qualifyNativeAddon,
} from '../../packages/native-compat/dist/index.js';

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
    ['import "react-dom/client";', 'NATIVE_COMPAT_BROWSER_ONLY', ' -> react-dom/client'],
    [
      'import "node:example-api-unavailable";',
      'NATIVE_COMPAT_NODE_API',
      ' -> node:example-api-unavailable',
    ],
    ['import "./missing.node";', 'NATIVE_COMPAT_ADDON', ' -> ./missing.node'],
    [`import "${nativeAddon}";`, 'NATIVE_COMPAT_ADDON', ` -> ${nativeAddon}`],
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
