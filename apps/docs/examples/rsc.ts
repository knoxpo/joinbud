/** Read a server-only service, such as the signed-in user, from a React Server Component. */
import assert from 'node:assert/strict';
import { token } from '@joinbud/di';
import { createRequestScope, type RequestScope } from '@joinbud/ssr/server';

// #region principal
// Who is signed in. Provided per request, and never sent to the browser.
const Principal = token<string>('Principal');

// Called from a server component before it renders a client component.
// '@joinbud/ssr/rsc' exists only under the `react-server` condition, so a
// browser bundle that imports it fails to build instead of leaking server code.
async function invoiceToolbarProps(scope: RequestScope) {
  const { resolveRequestService } = await import('@joinbud/ssr/rsc');
  const user = resolveRequestService(scope, Principal);
  // Pass the client only what it needs: a decision, not the principal.
  return { canEdit: user === 'owner' };
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
if (process.argv.includes('--server-component')) {
  // Running under the react-server condition.
  const scope = createRequestScope(new AbortController().signal, [
    { provide: Principal, useValue: 'owner' },
  ]);
  try {
    assert.deepEqual(await invoiceToolbarProps(scope), { canEdit: true });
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
  // Without the condition, the entry point does not resolve.
  await assert.rejects(import('@joinbud/ssr/rsc'));
}
