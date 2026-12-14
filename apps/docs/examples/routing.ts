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
  type RouteId,
  type RouteMatch,
  type RouteMatcher,
  type RouteMatchFor,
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
const editorId: RouteId<typeof routes> = 'invoice.editor';
const editor: RouteMatchFor<typeof routes, typeof editorId> | undefined = plan.get(editorId);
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

// Route policies use the candidate's context for entry and the committed owner's draft for exit.
import { createInjector, service } from '@joinbud/di';
import {
  type ActiveRoute,
  createNavigation,
  type EntryContext,
  type EntryGuard,
  type GuardDecision,
  type LeaveContext,
  type LeaveGuard,
  type NavigateOptions,
  type Navigation,
  type NavigationOptions,
  type NavigationResult,
  type NavigationSnapshot,
  type QueryParamMap,
  type RecognitionOptions,
  type ResolvedData,
  type RoutePolicies,
  type RouteResolver,
} from '@joinbud/router';

const scratch = service(() => ({ text: '' }), { name: 'Draft', providedIn: null });
const mayEdit: EntryGuard = (ctx: EntryContext): GuardDecision =>
  !ctx.abortSignal.aborted && ctx.route.params.id !== 'locked';
const summary: RouteResolver<RouteMatch, string> = (ctx) => {
  const query: QueryParamMap = ctx.route.queryParamMap;
  return `${ctx.route.params.id}:${query.get('view') ?? 'full'}`;
};
const protectDraft: LeaveGuard = (ctx: LeaveContext) =>
  Boolean(ctx.to.href) && !ctx.injector.get(scratch).text;
const policies: RoutePolicies = {
  providers: [scratch],
  canActivate: [mayEdit],
  canDeactivate: [protectDraft],
  resolve: { summary },
};
const editorRoutes = defineRoutes([
  { id: 'edit', path: 'edit/:id', ...policies },
  { id: 'list', path: 'list' },
]);
const editorMatcher = createRouteMatcher(editorRoutes, { rootId: 'invoice-app' });
const recognition: RecognitionOptions = { allow: (route) => route.route.id !== 'disabled' };
assert.equal((await editorMatcher.recognize('/list', recognition)).matches.length, 1);
const root = createInjector();
const navigationOptions: NavigationOptions = {
  generationSignal: new AbortController().signal,
  injector: root,
  location: createMemoryLocation('/list'),
};
const navigation: Navigation<typeof editorRoutes> = createNavigation(
  editorMatcher,
  navigationOptions,
);
try {
  const attempt: NavigateOptions = { history: 'replace', revalidate: true };
  const result: NavigationResult<typeof editorRoutes> = await navigation.navigate(
    '/edit/42?view=compact',
    attempt,
  );
  assert(result.status === 'committed');
  const snapshot: NavigationSnapshot<typeof editorRoutes> = result.snapshot;
  const key = snapshot.plan.get('edit')?.instanceKey;
  assert(key);
  const frame: ActiveRoute | undefined = snapshot.routes.get(key);
  assert(frame);
  assert.equal(frame.component, undefined);
  const data: ResolvedData = frame.data;
  assert.equal(data.summary, '42:compact');
  const release = navigation.retain(key, snapshot);
  frame.injector.get(scratch).text = 'unsaved note';
  assert.deepEqual(await navigation.navigate({ routeId: 'list' }), { status: 'denied' });
  assert.equal(navigation.current(), snapshot);
  frame.injector.get(scratch).text = '';
  assert.equal((await navigation.navigate({ routeId: 'list' })).status, 'committed');
  release();
} finally {
  navigation.dispose();
  root.dispose();
}

// A dirty draft asks the registered confirmation UI; Leave lets navigation continue, it does not discard.
import {
  type ConfirmLeaveOptions,
  createLeaveConfirmation,
  LEAVE_CONFIRMATION,
  type LeaveConfirmation,
  type LeaveDialogOpener,
} from '@joinbud/router';

const answers: boolean[] = [false, true];
const openDialog: LeaveDialogOpener = (options: ConfirmLeaveOptions, settle) => {
  queueMicrotask(() => settle(answers.shift() ?? false));
  return () => assert.ok(options.message);
};
const confirmation: LeaveConfirmation = createLeaveConfirmation(openDialog);
const confirmDraft: LeaveGuard = async (ctx) => {
  if (!ctx.injector.get(scratch).text) return true;
  const allowed = await ctx.injector.get(LEAVE_CONFIRMATION).confirm({
    message: `Leave invoice ${ctx.current.params.id} with unsaved changes?`,
    abortSignal: ctx.abortSignal,
  });
  return !ctx.abortSignal.aborted && allowed;
};
const confirmRoot = createInjector({
  providers: [{ provide: LEAVE_CONFIRMATION, useValue: confirmation }],
});
const confirmRoutes = defineRoutes([
  { id: 'edit', path: 'edit/:id', providers: [scratch], canDeactivate: [confirmDraft] },
  { id: 'list', path: 'list' },
]);
const confirmNavigation = createNavigation(
  createRouteMatcher(confirmRoutes, { rootId: 'confirm-app' }),
  { injector: confirmRoot },
);
try {
  const opened = await confirmNavigation.navigate('/edit/7');
  assert(opened.status === 'committed');
  const [editor] = opened.snapshot.routes.values();
  editor.injector.get(scratch).text = 'unsaved note';
  assert.deepEqual(await confirmNavigation.navigate('/list'), { status: 'denied' });
  assert.equal((await confirmNavigation.navigate('/list')).status, 'committed');
} finally {
  confirmNavigation.dispose();
  confirmRoot.dispose();
}

import { defineQuery, query } from '@joinbud/router';

const invoiceQuery = defineQuery({
  view: query.enum(['full', 'compact'], { default: 'full' }),
  page: query.integer({ min: 1, default: 1 }),
  tag: query.repeated(),
});
const invoiceList = createRouteMatcher(
  defineRoutes([{ id: 'invoices', path: 'invoices', query: invoiceQuery }]),
  { rootId: 'invoice-list' },
);
const listPlan = await invoiceList.recognize('/invoices?tag=open&tag=due&locale=en');
const nextPage = await invoiceList.queryHref(listPlan, 'invoices', { page: 2 }, ['tag']);
const pagePlan = await invoiceList.recognize(nextPage);
assert.equal(pagePlan.get('invoices')?.queryParams.page, 2);
assert.equal(pagePlan.get('invoices')?.queryParamMap.get('locale'), 'en');
