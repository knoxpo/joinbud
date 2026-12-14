/** Authorize an account page on the server and reuse its approved data when the browser hydrates. */
import assert from 'node:assert/strict';
import { createInjector, token } from '@joinbud/di';
import {
  createNavigation,
  createRouteDataLoader,
  createRouteMatcher,
  defineRoutes,
  readRouteTransfer,
} from '@joinbud/router';
import {
  handleRouteData,
  prepareRouteDocument,
  type RouteServerOptions,
} from '@joinbud/router/server';

// #region server
// The signed-in user, provided per request by the server.
const currentUser = token<string>('CurrentUser');

const serverRoutes = defineRoutes([
  {
    id: 'account',
    path: 'account/:id',
    // Users may only open their own account page.
    canActivate: [(ctx) => ctx.injector.get(currentUser) === ctx.route.params.id],
    resolve: { greeting: (ctx) => `Hello ${ctx.injector.get(currentUser)}` },
  },
]);
const serverMatcher = createRouteMatcher(serverRoutes, { rootId: 'account' });

const serverOptions: RouteServerOptions = {
  generation: 'build-1', // changes with each deploy, so stale clients refetch documents
  providers: () => [{ provide: currentUser, useValue: 'sam' }], // from your session
  // Only these fields are serialized into the page for the browser.
  selectData: (row) => ({ greeting: String(row.data.greeting) }),
};

// Run guards and resolvers for a document request, before rendering any HTML.
const prepared = await prepareRouteDocument(
  new Request('https://example.com/account/sam'),
  serverMatcher,
  serverOptions,
);
// A Response means a redirect or a denial: send it as is. Otherwise render the page
// and embed `prepared.transfer` as JSON, then call prepared.close().
// #endregion

// #region hydrate
// The browser's routes need no policies: the server already approved this data.
const clientRoutes = defineRoutes([{ id: 'account', path: 'account/:id' }]);
const clientMatcher = createRouteMatcher(clientRoutes, { rootId: 'account' });

// Later navigations fetch guarded data from the server's route data endpoint.
const loadData = createRouteDataLoader(
  'https://example.com/data',
  serverOptions.generation,
  fetchFromServer,
);
const browserRoot = createInjector();
const client = createNavigation(clientMatcher, { injector: browserRoot, loadData });

// Read the embedded transfer and adopt it, without running resolvers again.
const transfer = readRouteTransfer(readEmbeddedTransfer());
const hydrated = await client.hydrate(transfer, serverOptions.generation, '/account/sam');
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
// The transfer travels through JSON, as it would inside the HTML document.
function readEmbeddedTransfer() {
  assert(!(prepared instanceof Response));
  return JSON.parse(JSON.stringify(prepared.transfer));
}
assert(!(prepared instanceof Response));
prepared.close();
// This example delivers real Fetch requests to the server handler in the same process.
function fetchFromServer(url: string, init: RequestInit) {
  return handleRouteData(new Request(url, init), serverMatcher, serverOptions);
}

assert.equal(hydrated.status, 'committed');
assert.equal(transfer.routes[0].data.greeting, 'Hello sam');
try {
  const current = client.current();
  assert(current);
  assert.equal(current.plan.get('account')?.params.id, 'sam');
  // Sam may not open Alex's account: the server's guard denies the client navigation.
  assert.equal((await client.navigate('/account/alex')).status, 'denied');
  const response = await loadData(current.plan, new AbortController().signal);
  assert.equal(response.status, 'data');
} finally {
  client.dispose();
  browserRoot.dispose();
}
