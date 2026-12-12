/** Link to an invoice and open its inspector without changing the primary page. */
import assert from 'node:assert/strict';
import {
  type BrowserLocationHost,
  createBrowserLocation,
  createMemoryLocation,
  createRouteMatcher,
  defineRoutes,
  type LocationAdapter,
  type LocationEntry,
  type OutletBranch,
  type OwnerTrail,
  parseRouteUrl,
  type QueryCodec,
  type QueryPair,
  type RouteDefinition,
  RouteError,
  type RouteMatch,
  type RouteMatcher,
  type RoutePlan,
  type RouterOptions,
  type RouteTarget,
  type RouteUrl,
  serializeRouteUrl,
} from '@joinbud/router';

const pageNumber: QueryCodec<number, number> = {
  parse(values) {
    if (values.length === 0) return 1;
    const n = Number(values[0]);
    if (values.length !== 1 || !Number.isSafeInteger(n) || n < 1)
      throw new RangeError('Expected one positive page number');
    return n;
  },
  serialize(page) {
    return page === 1 ? [] : [String(page)];
  },
};
const invoiceRoutes = defineRoutes([
  {
    id: 'invoice.editor',
    path: ':invoiceId',
    query: { page: pageNumber },
    children: [
      { id: 'invoice.items', path: 'items' },
      {
        id: 'invoice.history',
        path: 'history',
        outlet: 'inspector',
        loadComponent: async () => 'invoice-history',
      },
    ],
  },
]);
const routes = defineRoutes([
  {
    id: 'workspace',
    path: 'workspaces/:workspaceId',
    children: [
      { id: 'workspace.invoices', path: 'invoices', loadChildren: async () => invoiceRoutes },
    ],
  },
]);
const options: RouterOptions = {
  rootId: 'billing',
  lazyAncestors: { 'invoice.items': ['workspace.invoices'] },
};
const router: RouteMatcher<typeof routes> = createRouteMatcher(routes, options);
const target: RouteTarget<typeof routes> = {
  routeId: 'invoice.items',
  params: { workspaceId: 'acme', invoiceId: 'INV-101' },
  query: { page: 2 },
};
const href = await router.href(target);
assert.equal(href, '/workspaces/acme/invoices/INV-101/items?page=2');

const plan: RoutePlan<typeof routes> = await router.recognize(href);
const editor: RouteMatch | undefined = plan.get('invoice.editor');
assert(editor);
const declaration: RouteDefinition = editor.route;
assert.equal(declaration.id, 'invoice.editor');
assert.equal(plan.get('invoice.items')?.params.invoiceId, 'INV-101');
assert.equal(plan.get('invoice.items')?.queryParams.page, 2);
const fields: readonly QueryPair[] = plan.url.queryPairs;
assert.deepEqual(fields, [['page', '2']]);

const withHistory = await router.outletHref(plan, editor, 'inspector', ['history']);
const opened: RouteUrl = parseRouteUrl(withHistory);
const owner: OwnerTrail = editor.trail;
const branch: OutletBranch = [owner, 'inspector', ['history']];
assert.deepEqual(opened.outlets, [branch]);
assert.equal(serializeRouteUrl(opened), withHistory);
const next = await router.recognize(withHistory);
assert.equal(next.get('invoice.editor')?.instanceKey, editor.instanceKey);
assert.equal(next.get('invoice.history')?.params.workspaceId, 'acme');
assert.equal(await next.get('invoice.history')?.route.loadComponent?.(), 'invoice-history');

const location: LocationAdapter = createMemoryLocation(href);
const popped: LocationEntry[] = [];
const release = location.onPop((entry) => popped.push(entry));
location.push(withHistory);
location.go(-1);
assert.equal(popped[0].href, href);
assert.equal(location.current().index, 0);
location.replace('/');
release();
assert.throws(
  () => parseRouteUrl('/bad/%'),
  (error) => error instanceof RouteError && error.code === 'invalid-escape',
);

// In a browser, pass the native window. Other history owners keep their own state.
if (typeof window !== 'undefined') {
  const host: BrowserLocationHost = window;
  const browserHistory = createBrowserLocation(host, options.rootId);
  const stop = browserHistory.onPop((entry) => {
    void router.recognize(entry.href);
  });
  stop();
}
