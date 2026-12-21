/** Guard an invoice editor, load its data before it renders and protect unsaved drafts. */
import assert from 'node:assert/strict';
import { createInjector, injectable, serviceOf } from '@joinbud/di';
import {
  createLeaveConfirmation,
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  LEAVE_CONFIRMATION,
  type LeaveGuard,
  type RecognitionOptions,
} from '@joinbud/router';

// #region policies
// Each open editor owns one draft, provided by the route's own injector.
@injectable()
function createInvoiceDraft() {
  return { note: '' };
}
const invoiceDraft = serviceOf(createInvoiceDraft);

const routes = defineRoutes([
  { id: 'invoices', path: 'invoices' },
  {
    id: 'invoice.edit',
    path: 'invoices/:id/edit',
    providers: [invoiceDraft],
    // Entry guard: may this route activate? Return true, false or { redirectTo }.
    canActivate: [(ctx) => ctx.route.params.id !== 'archived'],
    // Resolvers run once every guard has passed; results become the route's `data`.
    resolve: {
      title: (ctx) => `Invoice ${ctx.route.params.id}`,
      view: (ctx) => ctx.route.queryParamMap.get('view') ?? 'full',
    },
    // Exit guard: sees the committed route's injector, so it can check the draft.
    canDeactivate: [(ctx) => !ctx.injector.get(invoiceDraft).note],
  },
]);
// #endregion

// #region navigate
const app = createInjector();
const navigation = createNavigation(createRouteMatcher(routes, { rootId: 'billing' }), {
  injector: app,
  // In the browser: createBrowserLocation(window, 'billing').
  location: createMemoryLocation('/invoices'),
});

const opened = await navigation.navigate({ routeId: 'invoice.edit', params: { id: '42' } });
const archived = await navigation.navigate('/invoices/archived/edit'); // denied by canActivate

if (opened.status === 'committed') {
  const [editor] = opened.snapshot.routes.values();
  editor.data.title; // 'Invoice 42', resolved before anything rendered

  // Once the user types a note, leaving is refused and the editor stays as it is.
  editor.injector.get(invoiceDraft).note = 'Call the customer first';
  await navigation.navigate('/invoices'); // { status: 'denied' }: canDeactivate refused
}
// #endregion

// #region confirm
// Register one confirmation UI for the app. settle(true) means the user chose Leave.
const confirmation = createLeaveConfirmation((options, settle) => {
  // Open your app's own dialog here; window.confirm keeps the example short.
  settle(confirm(options.message));
  // Return a cleanup that closes the dialog if the navigation is abandoned first.
  return () => {};
});
const confirmingApp = createInjector({
  providers: [{ provide: LEAVE_CONFIRMATION, useValue: confirmation }],
});

// Ask instead of refusing outright. "Leave" lets navigation continue; it does not discard.
const confirmUnsaved: LeaveGuard = async (ctx) => {
  if (!ctx.injector.get(invoiceDraft).note) return true;
  const leave = await ctx.injector.get(LEAVE_CONFIRMATION).confirm({
    message: `Leave invoice ${ctx.current.params.id} with unsaved changes?`,
    abortSignal: ctx.abortSignal,
  });
  return leave && !ctx.abortSignal.aborted;
};
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
// A stand-in for confirm(): the user's answers are queued here instead of clicked.
const answers: boolean[] = [];
globalThis.confirm = (message) => {
  assert.ok(message);
  return answers.shift() ?? false;
};

try {
  assert(opened.status === 'committed');
  const snapshot = opened.snapshot;
  const key = snapshot.plan.get('invoice.edit')?.instanceKey;
  assert(key);
  const editor = snapshot.routes.get(key);
  assert(editor);
  assert.equal(editor.data.title, 'Invoice 42');
  assert.equal(editor.data.view, 'full');
  assert.deepEqual(archived, { status: 'denied' });
  // The draft is dirty, so leaving was denied and the editor stayed current.
  assert.equal(navigation.current(), snapshot);
  assert.deepEqual(await navigation.navigate('/invoices'), { status: 'denied' });
  editor.injector.get(invoiceDraft).note = '';
  assert.equal((await navigation.navigate({ routeId: 'invoices' })).status, 'committed');

  // Replace history and rerun resolvers for the same route with different query values.
  const compact = await navigation.navigate('/invoices/7/edit?view=compact', {
    history: 'replace',
    revalidate: true,
  });
  assert(compact.status === 'committed');
  const [compactEditor] = compact.snapshot.routes.values();
  assert.equal(compactEditor.data.view, 'compact');
  // React retains mounted routes; code outside React can do the same.
  const release = navigation.retain(compactEditor.match.instanceKey, compact.snapshot);
  release();
} finally {
  navigation.dispose();
  app.dispose();
}

// The confirmation flow: the first answer is Stay, the second is Leave.
const confirmNavigation = createNavigation(
  createRouteMatcher(
    defineRoutes([
      { id: 'edit', path: 'edit/:id', providers: [invoiceDraft], canDeactivate: [confirmUnsaved] },
      { id: 'list', path: 'list' },
    ]),
    { rootId: 'confirm-app' },
  ),
  { injector: confirmingApp },
);
try {
  const editing = await confirmNavigation.navigate('/edit/7');
  assert(editing.status === 'committed');
  const [editor] = editing.snapshot.routes.values();
  editor.injector.get(invoiceDraft).note = 'unsaved note';
  answers.push(false, true);
  assert.deepEqual(await confirmNavigation.navigate('/list'), { status: 'denied' });
  assert.equal((await confirmNavigation.navigate('/list')).status, 'committed');
} finally {
  confirmNavigation.dispose();
  confirmingApp.dispose();
}

// Recognition can skip candidates before any guard runs.
const matcher = createRouteMatcher(routes, { rootId: 'recognition' });
const skipEditors: RecognitionOptions = { allow: (route) => route.route.id !== 'invoice.edit' };
assert.equal((await matcher.recognize('/invoices', skipEditors)).matches.length, 1);
await assert.rejects(matcher.recognize('/invoices/42/edit', skipEditors), /unmatched-primary/);
