/** Analyze UTF-8 source with a persistent native compiler. */
import assert from 'node:assert/strict';
import {
  type CompilerEnvironment,
  type CompilerHost,
  type CompilerInput,
  type CompilerOptions,
  createCompilerHost,
  type SourceMetrics,
} from '@joinbud/compiler';

// Build the workspace's native compiler before running this host-side example.
const options: CompilerOptions = { timeoutMs: 5000, maxPending: 2 };
const compiler: CompilerHost = createCompilerHost(options);
try {
  const environment: CompilerEnvironment = 'ssr';
  const input: CompilerInput = {
    environment,
    buildGeneration: compiler.beginBuild(),
    sourceId: 'app.ts',
    sourceRevision: 1,
    source: 'α\n',
  };
  const result: SourceMetrics = await compiler.analyze(input);
  assert.equal(result.utf8Bytes, 3);
  assert.equal(result.lines, 1);
  assert.ok(result.sessionId);
} finally {
  compiler.close();
}
