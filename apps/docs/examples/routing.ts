/** Build typed links to invoices, page through them with query fields and open an inspector beside the page. */
import assert from 'node:assert/strict';
import {
  createBrowserLocation,
  createMemoryLocation,
  createRouteMatcher,
  defineQuery,
  defineRoutes,
  parseRouteUrl,
  type QueryCodec,
  query,
  RouteError,
  serializeRouteUrl,
} from '@joinbud/router';

// #region declare
// The invoice feature's routes live in their own module and load only when a URL needs them.
const invoiceRoutes = defineRoutes([
  {
    id: 'invoice',
    path: ':invoiceId',
    children: [
      { id: 'invoice.items', path: 'items' },
      // A named outlet: rendered beside the primary child, with its own URL state.
      {
        id: 'invoice.history',
        path: 'history',
        outlet: 'inspector',
        loadComponent: async () => 'InvoiceHistory', // normally () => import('./InvoiceHistory')
      },
    ],
  },
]);

const routes = defineRoutes([
  {
    id: 'workspace',
    path: 'workspaces/:workspaceId',
    children: [{ id: 'invoices', path: 'invoices', loadChildren: async () => invoiceRoutes }],
  },
]);
// #endregion

// #region links
const matcher = createRouteMatcher(routes, {
  rootId: 'billing',
  // Lets href() build links into the lazy feature before it has loaded.
  lazyAncestors: { 'invoice.items': ['invoices'] },
});

// Build a link from a route id. Params are checked, including inherited ones.
const itemsHref = await matcher.href({
  routeId: 'invoice.items',
  params: { workspaceId: 'acme', invoiceId: 'INV-101' },
}); // '/workspaces/acme/invoices/INV-101/items'

// Recognize a URL and read any matched route's params.
const plan = await matcher.recognize(itemsHref);
plan.get('invoice')?.params.invoiceId; // 'INV-101'
// #endregion

// #region outlets
// Open the history inspector next to the items page. The primary page is unchanged.
const invoice = plan.get('invoice');
if (!invoice) throw new Error('Expected the invoice route');
const withHistory = await matcher.outletHref(plan, invoice, 'inspector', ['history']);

const opened = await matcher.recognize(withHistory);
opened.get('invoice.items'); // still active
opened.get('invoice.history'); // active in the 'inspector' outlet
// Pass null instead of ['history'] to close the inspector again.
// #endregion

// #region query
// Typed query fields. Defaults are left out of URLs.
const listQuery = defineQuery({
  status: query.enum(['open', 'paid', 'all'], { default: 'open' }),
  page: query.integer({ min: 1, default: 1 }),
  tag: query.repeated(),
});
const lists = createRouteMatcher(
  defineRoutes([{ id: 'invoice-list', path: 'invoices', query: listQuery }]),
  { rootId: 'invoice-list' },
);

const listPlan = await lists.recognize('/invoices?tag=urgent&tag=q3&locale=en');
listPlan.get('invoice-list')?.queryParams.tag; // ['urgent', 'q3']

// Go to page 2 and drop the tags; unrelated keys such as `locale` are kept.
const nextPage = await lists.queryHref(listPlan, 'invoice-list', { page: 2 }, ['tag']);
// #endregion

// #region codec
// A hand-written codec: parse the raw values of one key, serialize back to them.
const pageNumber: QueryCodec<number, number> = {
  parse(values) {
    const page = values.length ? Number(values[0]) : 1;
    if (!Number.isSafeInteger(page) || page < 1) throw new RangeError('Expected a page number');
    return page;
  },
  serialize: (page) => (page === 1 ? [] : [String(page)]),
};

const reports = defineRoutes([{ id: 'reports', path: 'reports', query: { page: pageNumber } }]);
// #endregion

// #region history
// In the browser, the router owns history entries under its rootId.
if (typeof window !== 'undefined') {
  const browserHistory = createBrowserLocation(window, 'billing');
  browserHistory.onPop((entry) => matcher.recognize(entry.href));
}

// In tests and on the server, an in-memory history behaves the same way.
const memoryHistory = createMemoryLocation('/workspaces/acme/invoices');
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(itemsHref, '/workspaces/acme/invoices/INV-101/items');
assert.equal(plan.get('invoice')?.params.invoiceId, 'INV-101');
assert.equal(plan.get('invoice.items')?.params.workspaceId, 'acme');

// Opening an outlet keeps the primary route instance and records the branch in the URL.
const openedUrl = parseRouteUrl(withHistory);
assert.deepEqual(openedUrl.outlets, [[invoice.trail, 'inspector', ['history']]]);
assert.equal(serializeRouteUrl(openedUrl), withHistory);
assert.equal(opened.get('invoice')?.instanceKey, invoice.instanceKey);
assert.ok(opened.get('invoice.items'));
assert.equal(opened.get('invoice.history')?.params.workspaceId, 'acme');
assert.equal(await opened.get('invoice.history')?.route.loadComponent?.(), 'InvoiceHistory');
const openedInvoice = opened.get('invoice');
assert(openedInvoice);
const closed = await matcher.outletHref(opened, openedInvoice, 'inspector', null);
assert.equal(closed, itemsHref);

// Query fields decode to typed values, and unknown keys survive updates.
assert.deepEqual(listPlan.get('invoice-list')?.queryParams.tag, ['urgent', 'q3']);
assert.equal(listPlan.get('invoice-list')?.queryParams.status, 'open');
const pagePlan = await lists.recognize(nextPage);
assert.equal(pagePlan.get('invoice-list')?.queryParams.page, 2);
assert.deepEqual(pagePlan.get('invoice-list')?.queryParams.tag, []);
assert.equal(pagePlan.get('invoice-list')?.queryParamMap.get('locale'), 'en');

// The custom codec round-trips and leaves its default out of URLs.
const reportMatcher = createRouteMatcher(reports, { rootId: 'reports' });
const reportHref = await reportMatcher.href({ routeId: 'reports', query: { page: 3 } });
assert.equal(reportHref, '/reports?page=3');
const reportPlan = await reportMatcher.recognize(reportHref);
assert.equal(reportPlan.get('reports')?.queryParams.page, 3);
assert.deepEqual(reportPlan.url.queryPairs, [['page', '3']]);
assert.equal(await reportMatcher.href({ routeId: 'reports', query: { page: 1 } }), '/reports');

// Memory history supports push, traversal and pop listeners like the browser adapter.
const popped: string[] = [];
const stop = memoryHistory.onPop((entry) => popped.push(entry.href));
memoryHistory.push(itemsHref);
memoryHistory.go(-1);
assert.deepEqual(popped, ['/workspaces/acme/invoices']);
assert.equal(memoryHistory.current().index, 0);
memoryHistory.replace('/');
stop();

// Malformed URLs fail with a coded RouteError.
assert.throws(
  () => parseRouteUrl('/bad/%'),
  (error) => error instanceof RouteError && error.code === 'invalid-escape',
);
