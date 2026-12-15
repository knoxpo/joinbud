/** Add an auth header, turn error responses into typed errors, and see the order interceptors run in. */
import assert from 'node:assert/strict';
import { createHttpClient, type HttpInterceptor } from '@joinbud/http';

// #region auth
// An interceptor receives the request and `next`, which sends it on.
function bearer(readToken: () => string | null): HttpInterceptor {
  return (request, next) => {
    const token = readToken();
    if (!token) return next(request);
    const headers = new Headers(request.headers);
    headers.set('authorization', `Bearer ${token}`);
    return next(new Request(request, { headers })); // pass on a changed copy
  };
}
// #endregion

// #region errors
// Interceptors see the response before the client checks its status,
// so one can turn error responses into errors your code can inspect.
class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`HTTP ${status}`);
  }
}
const httpErrors: HttpInterceptor = async (request, next) => {
  const response = await next(request);
  if (!response.ok) throw new HttpError(response.status, await response.text());
  return response;
};
// #endregion

// #region order
// The first interceptor is the outermost: it runs first on the way out and last on the way back.
const log: string[] = [];
const named =
  (name: string): HttpInterceptor =>
  async (request, next) => {
    log.push(`${name} out`);
    const response = await next(request);
    log.push(`${name} back`);
    return response;
  };

const api = createHttpClient({
  baseUrl: 'https://shop.example/api/',
  interceptors: [named('first'), named('second'), bearer(() => 'token-123'), httpErrors],
  fetch: async (request) =>
    request.headers.get('authorization') === 'Bearer token-123'
      ? Response.json({ ok: true })
      : new Response('Sign in first', { status: 401 }),
});

await api.request('orders', { decode: (response) => response.json() });
console.log(log); // ['first out', 'second out', 'second back', 'first back']
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(log, ['first out', 'second out', 'second back', 'first back']);
const anonymous = createHttpClient({
  baseUrl: 'https://shop.example/api/',
  interceptors: [bearer(() => null), httpErrors],
  fetch: async (request) =>
    request.headers.has('authorization')
      ? Response.json({ ok: true })
      : new Response('Sign in first', { status: 401 }),
});
await assert.rejects(anonymous.request('orders', { decode: () => null }), (error: unknown) => {
  assert.ok(error instanceof HttpError);
  assert.equal(error.status, 401);
  assert.equal(error.body, 'Sign in first');
  return true;
});
