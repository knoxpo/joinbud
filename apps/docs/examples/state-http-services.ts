/** Provide the HTTP client as a service, replace it with a fake in tests, and create one per server request. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, onActivate, onDispose, serviceOf, token } from '@joinbud/di';
import { createHttpClient, type HttpClient } from '@joinbud/http';
import { resource } from '@joinbud/resource';

// #region service
const ApiBaseUrl = token<string>('ApiBaseUrl');

// One client per root injector: the browser app, or one server request.
@injectable({ name: 'HttpClient', providedIn: 'root' })
function createHttp(): HttpClient {
  return createHttpClient({ baseUrl: inject(ApiBaseUrl) });
}
const httpClient = serviceOf(createHttp);

interface Profile {
  id: string;
  name: string;
}
// Feature services inject the client instead of importing a global one.
@injectable({ providedIn: 'root' })
function createUserProfile() {
  const http = inject(httpClient);
  const profile = resource({
    params: () => 'me',
    loader: ({ params, abortSignal }) =>
      http.request(`users/${params}`, {
        signal: abortSignal,
        decode: async (response) => (await response.json()) as Profile,
      }),
  });
  onActivate(() => {
    profile.activate();
    return profile.deactivate;
  });
  onDispose(profile.dispose);
  return { profile };
}
const userProfile = serviceOf(createUserProfile);
// #endregion

// #region fake
// In a test, replace the client. The fake still runs your decoder on a real Response.
const requested: string[] = [];
const fakeHttp: HttpClient = {
  async request(path, { decode }) {
    requested.push(path);
    return decode(Response.json({ id: 'me', name: 'Ada' }));
  },
};
const testRoot = createInjector({ providers: [{ provide: httpClient, useValue: fakeHttp }] });
const { profile } = testRoot.get(userProfile);
testRoot.activate(); // starts the load against the fake
// #endregion

// #region server
// On the server, build the client for each request from that request's headers.
const IncomingRequest = token<Request>('IncomingRequest');
@injectable({ providedIn: 'root' })
function createRequestHttp(): HttpClient {
  const incoming = inject(IncomingRequest);
  return createHttpClient({
    baseUrl: new URL('/api/', incoming.url),
    // Forward the caller's cookie, so the API sees the same user.
    headers: () => ({ cookie: incoming.headers.get('cookie') ?? '' }),
  });
}
const requestHttp = serviceOf(createRequestHttp);

function handle(request: Request) {
  const requestRoot = createInjector({
    providers: [{ provide: IncomingRequest, useValue: request }],
  });
  return requestRoot.get(requestHttp); // a new client for each request
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
await new Promise((resolve) => setTimeout(resolve, 0));
assert.deepEqual(profile.value(), { id: 'me', name: 'Ada' });
assert.deepEqual(requested, ['users/me']);
testRoot.dispose();

const realRoot = createInjector({
  providers: [{ provide: ApiBaseUrl, useValue: 'https://shop.example/api/' }],
});
assert.equal(typeof realRoot.get(httpClient).request, 'function');
realRoot.dispose();

const original = globalThis.fetch;
const cookies: (string | null)[] = [];
globalThis.fetch = (async (input: Request) => {
  cookies.push(input.headers.get('cookie'));
  return Response.json({});
}) as typeof fetch;
try {
  const alice = handle(
    new Request('https://shop.example/cart', { headers: { cookie: 'session=a' } }),
  );
  const bob = handle(
    new Request('https://shop.example/cart', { headers: { cookie: 'session=b' } }),
  );
  assert.notEqual(alice, bob);
  await Promise.all([
    alice.request('cart', { decode: () => 0 }),
    bob.request('cart', { decode: () => 0 }),
  ]);
  assert.deepEqual(cookies, ['session=a', 'session=b']);
} finally {
  globalThis.fetch = original;
}
