/** Give each shop request its own injector, run its database work through the scope, and release it when the response is done. */
import assert from 'node:assert/strict';
import { inject, injectable, onDispose, serviceOf, token } from '@joinbud/di';
import { createRequestScope } from '@joinbud/ssr/server';

// #region services
// Your database client. This stand-in returns fixed carts.
const db = {
  async cartFor(user: string, signal: AbortSignal) {
    signal.throwIfAborted(); // a real client passes `signal` to its query
    return user === 'ada' ? ['desk-lamp'] : ['oak-desk', 'chair'];
  },
};

// Who is signed in. Each request provides its own value.
const CurrentUser = token<string>('CurrentUser');

// A request-wide cache: one per request scope, never shared between users.
@injectable({ providedIn: 'root' })
function createCartRepository() {
  const user = inject(CurrentUser);
  const cache = new Map<string, string[]>();
  onDispose(() => cache.clear()); // runs when the request's scope closes
  return {
    async items(signal: AbortSignal) {
      signal.throwIfAborted();
      if (!cache.has(user)) cache.set(user, await db.cartFor(user, signal));
      return cache.get(user) ?? [];
    },
  };
}
const cartRepository = serviceOf(createCartRepository);
// #endregion

// #region handler
// A JSON endpoint with no streaming: close the scope yourself when you are done.
async function getCart(request: Request, user: string) {
  const scope = createRequestScope(request.signal, [{ provide: CurrentUser, useValue: user }]);
  try {
    // `load` ties the work to the request: it sees an aborted signal if the client leaves.
    const items = await scope.load((signal) => scope.injector.get(cartRepository).items(signal));
    return Response.json({ user, items });
  } finally {
    await scope.close(); // waits for outstanding loads, then disposes the injector
  }
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const [ada, grace] = await Promise.all([
  getCart(new Request('https://shop.example.test/cart'), 'ada').then((r) => r.json()),
  getCart(new Request('https://shop.example.test/cart'), 'grace').then((r) => r.json()),
]);
assert.deepEqual(ada, { user: 'ada', items: ['desk-lamp'] });
assert.deepEqual(grace, { user: 'grace', items: ['oak-desk', 'chair'] });

// A client that has already gone: the scope is closed and its loads are refused.
const leaving = new AbortController();
leaving.abort(new Error('client left'));
const gone = new Request('https://shop.example.test/cart', { signal: leaving.signal });
await assert.rejects(getCart(gone, 'ada'), /client left/);

// The scope's signal aborts when it closes, so request work cannot outlive it.
const scope = createRequestScope(new AbortController().signal, [
  { provide: CurrentUser, useValue: 'ada' },
]);
const repository = scope.injector.get(cartRepository);
assert.deepEqual(await scope.load((signal) => repository.items(signal)), ['desk-lamp']);
await scope.close();
assert(scope.signal.aborted);
await assert.rejects(scope.load(async () => 'late'));
