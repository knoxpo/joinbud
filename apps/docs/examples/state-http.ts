/** Fetch a typed user profile over HTTP, post an update, handle errors and cancel a request, all against a fake fetch. */
import assert from 'node:assert/strict';
import { createHttpClient } from '@joinbud/http';

// #region client
// A fake transport so the example runs offline. In an app, leave `fetch` out.
async function fakeApi(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/users/42' && request.method === 'GET')
    return Response.json({ id: 42, name: 'Ada', email: 'ada@example.com' });
  if (pathname === '/api/users/42' && request.method === 'PATCH')
    return Response.json({ id: 42, ...(await request.json()), email: 'ada@example.com' });
  if (pathname === '/api/reports/yearly')
    // A slow endpoint: it answers only when the request is aborted.
    return new Promise<Response>((_, reject) =>
      request.signal.addEventListener('abort', () => reject(request.signal.reason)),
    );
  return new Response('Not found', { status: 404 });
}

const api = createHttpClient({
  baseUrl: 'https://shop.example/api/', // keep the trailing slash
  headers: () => ({ accept: 'application/json' }), // evaluated for every request
  fetch: fakeApi,
});
// #endregion

// #region get
interface User {
  id: number;
  name: string;
  email: string;
}
// The decoder turns an unknown body into a typed value, or throws.
async function decodeUser(response: Response): Promise<User> {
  const data = (await response.json()) as Partial<User>;
  if (
    typeof data.id !== 'number' ||
    typeof data.name !== 'string' ||
    typeof data.email !== 'string'
  )
    throw new Error('Unexpected user payload');
  return { id: data.id, name: data.name, email: data.email };
}

const user = await api.request('users/42', { decode: decodeUser }); // User
// #endregion

// #region post
// Every other option is a standard RequestInit field.
const renamed = await api.request('users/42', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' }, // merged over the client's headers
  body: JSON.stringify({ name: 'Ada Lovelace' }),
  decode: decodeUser,
});
// #endregion

// #region errors
try {
  await api.request('users/9', { decode: decodeUser });
} catch (error) {
  // A status outside 200-299 rejects before the decoder runs.
  console.log((error as Error).message); // 'HTTP 404 GET /api/users/9'
}
// #endregion

// #region cancel
const controller = new AbortController();
const pending = api.request('reports/yearly', {
  signal: controller.signal, // pass a resource's abortSignal here
  decode: (response) => response.json(),
});
controller.abort(); // the request rejects with an AbortError
await pending.catch((error: Error) => console.log(error.name)); // 'AbortError'
// #endregion

// #region paths
// Paths resolve like URLs against the base. A leading slash starts at the origin.
const seen: string[] = [];
const paths = createHttpClient({
  baseUrl: 'https://shop.example/api/',
  fetch: async (request) => {
    seen.push(new URL(request.url).pathname);
    return Response.json({});
  },
});
await paths.request('users/42', { decode: () => null }); // /api/users/42
await paths.request('/users/42', { decode: () => null }); // /users/42: the /api/ is gone
// Other origins are refused: 'https://evil.example/' throws before any request.
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(user, { id: 42, name: 'Ada', email: 'ada@example.com' });
assert.equal(renamed.name, 'Ada Lovelace');
await assert.rejects(
  api.request('users/9', { decode: decodeUser }),
  /HTTP 404 GET \/api\/users\/9/,
);
await assert.rejects(pending, { name: 'AbortError' });
assert.deepEqual(seen, ['/api/users/42', '/users/42']);
await assert.rejects(
  paths.request('https://evil.example/', { decode: () => null }),
  /client origin/,
);
assert.equal(seen.length, 2);
