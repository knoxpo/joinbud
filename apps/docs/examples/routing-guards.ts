/** Keep an account area behind sign-in, hide an admin feature and confirm before leaving unsaved settings. */
import assert from 'node:assert/strict';
import { createInjector, injectable, serviceOf } from '@joinbud/di';
import {
  createLeaveConfirmation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type EntryGuard,
  LEAVE_CONFIRMATION,
  type LeaveGuard,
} from '@joinbud/router';

// #region entry
// The signed-in user, shared by the whole app.
@injectable({ providedIn: 'root' })
function createSession() {
  return { userId: null as string | null, isAdmin: false };
}
const session = serviceOf(createSession);

// Entry guard: allow, refuse (false) or send the user elsewhere ({ redirectTo }).
const signedIn: EntryGuard = (ctx) =>
  ctx.injector.get(session).userId !== null || { redirectTo: '/login' };

// The settings form's state, one instance per visit to the settings page.
@injectable()
function createSettingsForm() {
  return { dirty: false };
}
const settingsForm = serviceOf(createSettingsForm);
// #endregion

// #region leave
// Leave guard: runs on the page being left, with that page's injector.
const confirmDiscard: LeaveGuard = async (ctx) => {
  if (!ctx.injector.get(settingsForm).dirty) return true;
  // Ask the user. Resolves false for Stay, and when a newer navigation takes over.
  return ctx.injector.get(LEAVE_CONFIRMATION).confirm({
    message: 'Discard your unsaved settings?',
    abortSignal: ctx.abortSignal,
  });
};
// #endregion

// #region routes
const routes = defineRoutes([
  { id: 'login', path: 'login' },
  {
    id: 'account',
    path: 'account',
    // canActivateChild runs for every page that enters under /account.
    canActivateChild: [signedIn],
    children: [
      { id: 'orders', path: 'orders' },
      {
        id: 'settings',
        path: 'settings',
        providers: [settingsForm],
        canDeactivate: [confirmDiscard],
      },
    ],
  },
  {
    id: 'admin',
    path: 'admin',
    // canMatch runs before the feature's code loads. False tries the next route instead.
    canMatch: [(ctx) => ctx.injector.get(session).isAdmin],
    loadChildren: async () => defineRoutes([{ id: 'admin.users', path: 'users' }]),
  },
  { id: 'not-found', path: '**' },
]);
// #endregion

// #region confirmation
// One confirmation UI for the whole app. settle(true) means the user chose Leave.
const confirmation = createLeaveConfirmation((options, settle) => {
  settle(confirm(options.message)); // open your own dialog here instead
  return () => {}; // close the dialog; runs once, whatever the outcome
});
const app = createInjector({
  providers: [{ provide: LEAVE_CONFIRMATION, useValue: confirmation }],
});
// #endregion

// #region redirect
const navigation = createNavigation(createRouteMatcher(routes, { rootId: 'shop' }), {
  injector: app,
});

// Signed out: the guard answers with a redirect, which you choose to follow.
const result = await navigation.navigate('/account/orders'); // { status: 'redirect', href: '/login' }
if (result.status === 'redirect') await navigation.navigate(result.href, { history: 'replace' });

// Signed in: the same navigation commits.
app.get(session).userId = 'sam';
await navigation.navigate('/account/orders'); // { status: 'committed', ... }

// Not an admin: /admin does not match the admin route, so the not-found page shows.
await navigation.navigate('/admin/users');
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const answers: boolean[] = [];
globalThis.confirm = (message) => {
  assert.equal(message, 'Discard your unsaved settings?');
  return answers.shift() ?? false;
};
const ids = () => [...(navigation.current()?.routes.values() ?? [])].map((r) => r.match.route.id);
try {
  assert.deepEqual(result, { status: 'redirect', href: '/login' });
  assert.deepEqual(ids(), ['not-found']);
  assert.equal(navigation.current()?.plan.href, '/admin/users');
  app.get(session).isAdmin = true;
  await navigation.navigate('/admin/users');
  assert.deepEqual(ids(), ['admin', 'admin.users']);

  // Settings: a clean form leaves freely, a dirty one asks first.
  const settings = await navigation.navigate('/account/settings');
  assert(settings.status === 'committed');
  const form = [...settings.snapshot.routes.values()][1].injector.get(settingsForm);
  form.dirty = true;
  answers.push(false, true);
  assert.deepEqual(await navigation.navigate('/account/orders'), { status: 'denied' });
  assert.deepEqual(ids(), ['account', 'settings']);
  assert.equal((await navigation.navigate('/account/orders')).status, 'committed');
  assert.deepEqual(ids(), ['account', 'orders']);

  // Signing out: the next page under /account is redirected again.
  app.get(session).userId = null;
  assert.deepEqual(await navigation.navigate('/account/settings'), {
    status: 'redirect',
    href: '/login',
  });
  // maxRedirects follows it in one call.
  const followed = await navigation.navigate('/account/settings', { maxRedirects: 1 });
  assert(followed.status === 'committed');
  assert.equal(followed.snapshot.plan.href, '/login');
} finally {
  navigation.dispose();
  app.dispose();
}
