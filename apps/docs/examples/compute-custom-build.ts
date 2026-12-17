/** The compute build steps the bundler plugins run, for a build tool that is neither Vite nor Bun. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildComputeEntry,
  type ComputeCrate,
  compileComputeEntry,
  computeBindings,
  computeDevBindings,
  computeSignature,
  createCompilerHost,
  liveComputeExports,
  writeComputeContract,
} from '@joinbud/compiler';

// #region discover
// The application root and its compute crate.
const app = mkdtempSync(join(tmpdir(), 'joinbud-compute-'));
const crateDir = resolve(import.meta.dir, '../../../compute/fixtures/accounting');

// Read the crate's contract. Nothing is compiled; this needs only the Joinbud compiler.
const host = createCompilerHost();
const build = host.beginBuild();
const crate: ComputeCrate = {
  root: crateDir,
  found: await host.discoverCompute(crateDir, build),
};

// Declarations for `virtual:joinbud/compute/accounting`, and the record editors use to find
// the crate, under `.joinbud/compute`.
await writeComputeContract(app, crate);
// #endregion

// #region bindings
// The module your tool serves for `virtual:joinbud/compute/accounting`. The second argument
// is a JavaScript expression that loads the compiled module; leave it out while analysing.
const analysed = computeBindings(crate.found, undefined);

// While serving for development, use these instead: stable functions that reach whichever
// generation was registered last, so a rebuilt module replaces the old one in place.
const serving = computeDevBindings(crate.found, 1, `() => fetch('/compute.wasm?g=1')`);

// Each binding carries its wire signature: parameters, result, error.
const scale = crate.found.exports.find((e) => e.name === 'scale');
const signature = scale && computeSignature(scale, crate.found);
// #endregion

// #region live
// After bundling, an export is live when its id is still in the output. Here the "bundle" is
// one line that kept `scale`.
const bundled = `call("accounting#scale", sig, [a, b]);`;
const live = liveComputeExports([crate], bundled).map((e) => e.id);
// #endregion

// #region link
// Link one module for exactly the live set. This step needs cargo and the wasm32 target.
async function link(dir: string) {
  // The entry is a crate: Rust source that exports the live set, and its Cargo manifest.
  const entry = await host.computeEntry([crate.root], live, build);
  const { bytes, toolchain } = await buildComputeEntry(
    entry,
    dir,
    join(dir, 'target'),
    'wasm',
    // Fails unless the linked module exports exactly these.
    live,
  );
  // The entry crate stays on disk, so the compile step can be run again by itself.
  await compileComputeEntry(dir, join(dir, 'target'), 'wasm', live);
  // Serve the bindings again, now with a loader for the module you just wrote.
  const final = computeBindings(crate.found, `() => fetch('/compute.wasm')`);
  return { bytes, toolchain, final };
}
// #endregion

const { manifest } = await host.computeEntry([crate.root], live, build);
host.close();
assert.match(analysed, /export \{ f\d+ as scale \};/);
assert.match(serving, /registerCompute\("accounting", 1, /);
assert.deepEqual(signature, [['i64', 'u32'], 'i64', 'string']);
assert.deepEqual(live, ['accounting#scale']);
assert.match(manifest, /crate-type = \["cdylib"\]/);
assert.match(manifest, /accounting = \{ path = /);
assert.equal(typeof link, 'function');
assert.match(
  readFileSync(join(app, '.joinbud/compute/accounting.d.ts'), 'utf8'),
  /export function scale/,
);
assert.equal(
  typeof JSON.parse(readFileSync(join(app, '.joinbud/compute/accounting.json'), 'utf8')).crate,
  'string',
);
rmSync(app, { recursive: true, force: true });
