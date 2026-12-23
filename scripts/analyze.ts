import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { nativeEnvironment } from './native-env';

import { inspectRuntimeDependencies } from './phase-dependencies';

const forbidden =
  // A-40: an application that does not use compute carries none of it, including the
  // binding runtime (`BACKEND_UNAVAILABLE`), binding ids and the liveness manifest.
  /(?:\.wasm\b|WebAssembly\s*\.|@joinbud\/(?:compute|compiler|go-compute|rust-compute)\b|wasm_exec\.js|joinbud\/compute|compute-manifest|BACKEND_UNAVAILABLE)/;
const apps = ['baseline', 'ownership', 'invoice'];
const assets = apps.flatMap((app) => {
  const dist = `apps/${app}/dist`;
  const files = [...new Bun.Glob('**/*').scanSync({ cwd: dist, onlyFiles: true })].sort();
  if (!files.includes('index.html') || !files.some((f) => f.endsWith('.js')))
    throw new Error(`Missing production build for ${app}`);
  return files.map((path) => `${dist}/${path}`);
});
const inspected = inspectRuntimeDependencies([
  'apps/baseline/package.json',
  'apps/ownership/package.json',
  'packages/delta/package.json',
  'packages/gate/core/package.json',
  'packages/di/package.json',
  'packages/router/package.json',
  'apps/invoice/package.json',
  ...['forms', 'ssr', 'resource', 'interop', 'store', 'http'].map(
    (name) => `packages/${name}/package.json`,
  ),
]);
const outputs = [];
for (const name of assets) {
  const bytes = await readFile(name);
  if (
    forbidden.test(name) ||
    bytes.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])) ||
    forbidden.test(bytes.toString('utf8'))
  ) {
    throw new Error(`Unexpected compute or tooling in browser asset ${name}`);
  }
  outputs.push({ name, bytes: bytes.length, gzip: gzipSync(bytes).length });
}
// Cargo's resolved default graph includes active transitive native dependencies.
const tree = Bun.spawnSync(
  ['cargo', 'tree', '--workspace', '--locked', '--edges', 'normal,build', '--prefix', 'none'],
  { env: nativeEnvironment },
);
if (tree.exitCode !== 0) throw new Error(tree.stderr.toString());
const crates = [
  ...new Set(
    tree.stdout
      .toString()
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' ')[0]),
  ),
].sort();
for (const crate of crates) {
  if (
    /^(?:wasm-|wasmtime|wasmer|js-sys|web-sys|zed_extension_api|joinbud-zed|joinbud-(?:rust-|go-)?compute)/.test(
      crate,
    )
  ) {
    throw new Error(`Default native dependency graph contains ${crate}`);
  }
}
console.log(JSON.stringify({ inspectedPackages: [...inspected], crates, outputs }, null, 2));
