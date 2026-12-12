/** Authorize an initial document and reuse its approved data when the client hydrates. */
import assert from 'node:assert/strict';
import { createInjector, token } from '@joinbud/di';
import {
  createNavigation,
  createRouteDataLoader,
  createRouteMatcher,
  defineRoutes,
  type RouteDataLoader,
  type RouteDataResponse,
  type RouteTransfer,
  readRouteTransfer,
  type TransferredRoute,
  type TransferValue,
} from '@joinbud/router';
import {
  handleRouteData,
  type PreparedDocument,
  prepareRouteDocument,
  type RouteServerOptions,
} from '@joinbud/router/server';

const username = token<string>('Request user');
const serverRoutes = defineRoutes([
  {
    id: 'account',
    path: 'account/:id',
    canActivate: [(ctx) => ctx.injector.get(username) === ctx.route.params.id],
    resolve: { greeting: (ctx) => `Hello ${ctx.injector.get(username)}` },
  },
]);
const serverMatcher = createRouteMatcher(serverRoutes, { rootId: 'account' });
const config: RouteServerOptions = {
  generation: 'example-1',
  // A real host supplies its authenticated principal here.
  providers: () => [{ provide: username, useValue: 'sam' }],
  selectData: (row) => ({ greeting: String(row.data.greeting) }),
};
const result: PreparedDocument<typeof serverRoutes> | Response = await prepareRouteDocument(
  new Request('http://example.test/account/sam'),
  serverMatcher,
  config,
);
assert(!(result instanceof Response));
let transfer: RouteTransfer;
try {
  transfer = readRouteTransfer(JSON.parse(JSON.stringify(result.transfer)));
  const row: TransferredRoute = transfer.routes[0];
  const greeting: TransferValue = row.data.greeting;
  assert.equal(greeting, 'Hello sam');
} finally {
  result.close();
}

const clientRoot = createInjector();
const clientRoutes = defineRoutes([{ id: 'account', path: 'account/:id' }]);
const clientMatcher = createRouteMatcher(clientRoutes, { rootId: 'account' });
// This example delivers real Fetch requests directly to the handler in the same process.
const inProcessFetch = (url: string, init: RequestInit) =>
  handleRouteData(new Request(url, init), serverMatcher, config);
const loader: RouteDataLoader = createRouteDataLoader(
  'http://example.test/data',
  config.generation,
  inProcessFetch,
);
const client = createNavigation(clientMatcher, { injector: clientRoot, loadData: loader });
try {
  assert.equal(
    (await client.hydrate(transfer, config.generation, '/account/sam')).status,
    'committed',
  );
  assert.equal((await client.navigate('/account/alex')).status, 'denied');
  const current = client.current();
  assert(current);
  const response: RouteDataResponse = await loader(current.plan, new AbortController().signal);
  assert.equal(response.status, 'data');
} finally {
  client.dispose();
  clientRoot.dispose();
}
