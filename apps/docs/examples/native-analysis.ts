/** Start the native compiler once, send it a source file and read back its metrics. */
import assert from 'node:assert/strict';
import { createCompilerHost } from '@joinbud/compiler';

// #region analyze
// The host starts one persistent native process. Reuse it for a whole build:
// `timeoutMs` bounds each operation and `maxPending` bounds concurrent work.
const compiler = createCompilerHost({ timeoutMs: 5000, maxPending: 2 });
// Work from an older build generation is rejected once a new build begins.
const build = compiler.beginBuild();

async function measure(sourceId: string, source: string) {
  return compiler.analyze({
    sourceId,
    source,
    sourceRevision: 1, // results are cached per source and revision: bump it on every edit
    environment: 'ssr',
    buildGeneration: build,
  });
}

const metrics = await measure('app.ts', 'α\n');
console.log(metrics.utf8Bytes, metrics.lines); // 3 1: sizes count UTF-8 bytes

compiler.close(); // stop the native process when the build ends
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
// Build the workspace's native compiler before running this host-side example.
assert.equal(metrics.utf8Bytes, 3);
assert.equal(metrics.lines, 1);
assert.ok(metrics.sessionId);
