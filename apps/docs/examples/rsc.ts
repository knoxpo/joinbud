/** Resolve a server service using the React Server Components package condition. */
import assert from 'node:assert/strict';
import { token } from '@joinbud/di';
import { createRequestScope } from '@joinbud/ssr/server';

if (process.argv.includes('--server-component')) {
  const { resolveRequestService } = await import('@joinbud/ssr/rsc');
  const principal = token<string>('Document principal');
  const scope = createRequestScope(new AbortController().signal, [
    { provide: principal, useValue: 'reader' },
  ]);
  try {
    const allowedReader = resolveRequestService(scope, principal);
    assert.equal(allowedReader, 'reader');
  } finally {
    await scope.close();
  }
} else {
  const child = Bun.spawnSync([
    process.execPath,
    '--conditions=react-server',
    import.meta.path,
    '--server-component',
  ]);
  assert.equal(child.exitCode, 0, child.stderr.toString());
  await assert.rejects(import('@joinbud/ssr/rsc'));
}
