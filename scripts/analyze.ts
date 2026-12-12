import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { nativeEnvironment } from './native-env';

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}
const forbidden =
  /(?:\.wasm\b|WebAssembly\s*\.|@joinbud\/(?:compute|compiler|go-compute|rust-compute)\b|wasm_exec\.js)/;
const assets = [
  ...new Bun.Glob('**/*').scanSync({ cwd: 'apps/baseline/dist', onlyFiles: true }),
].sort();
if (!assets.some((name) => name.endsWith('.js')) || !assets.includes('index.html')) {
  throw new Error('Build the baseline application before inspecting its output');
}
const manifests = new Map<string, Manifest>();
for (const path of new Bun.Glob('{apps,packages}/*/package.json').scanSync('.')) {
  const manifest = (await Bun.file(path).json()) as Manifest;
  manifests.set(manifest.name, manifest);
}
const inspected = new Set<string>();
function inspectPackage(name: string) {
  if (inspected.has(name)) return;
  inspected.add(name);
  const manifest = manifests.get(name);
  if (!manifest) throw new Error(`Unresolved first-party package: ${name}`);
  for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
    if (forbidden.test(dep))
      throw new Error(`Unexpected tooling/compute dependency in ${name}: ${dep}`);
    if (dep.startsWith('@joinbud/')) inspectPackage(dep);
  }
}
inspectPackage('@joinbud/react-baseline');
inspectPackage('@joinbud/signals');
const outputs = [];
for (const name of assets) {
  const bytes = await readFile(`apps/baseline/dist/${name}`);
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
  if (/^(?:wasm-|wasmtime|wasmer|js-sys|web-sys|joinbud-(?:rust|go)-compute)/.test(crate)) {
    throw new Error(`Phase 1 native dependency graph contains ${crate}`);
  }
}
console.log(JSON.stringify({ inspectedPackages: [...inspected], crates, outputs }, null, 2));
