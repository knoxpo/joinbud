/** Let features decide which routes match, with a redirect, a variant and a fallback route. */
import assert from 'node:assert/strict';
import { createInjector } from '@joinbud/di';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { FEATURES } from '@joinbud/features-joinbud/di';
import { featureGuard } from '@joinbud/features-joinbud/router';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';

// #region features
const definitions = defineFeatures(
  {
    'app.reports': { kind: 'boolean', default: false, safeDefault: false },
    'app.search': {
      kind: 'variant',
      variants: ['basic', 'ranked'],
      default: 'basic',
      safeDefault: 'basic',
    },
  },
  { id: 'shop-1' },
);
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const scope = engine.scope({ environment: 'production', nowMs: Date.now(), subjectId: 'u-1' });
const injector = createInjector({ providers: [{ provide: FEATURES, useValue: scope }] });
// #endregion

// #region routes
// Stands in for `() => import('./page.js')` and records what was loaded.
const loaded: string[] = [];
const load = (page: string) => async () => {
  loaded.push(page);
  return page;
};

const routes = defineRoutes([
  { id: 'home', path: '' },
  {
    id: 'reports',
    path: 'reports',
    // Off or unavailable: go to the home page.
    canMatch: [featureGuard('app.reports', { redirectTo: '/' })],
    loadComponent: load('reports'),
  },
  {
    id: 'ranked-search',
    path: 'search',
    // Any other variant: the router tries the next route.
    canMatch: [featureGuard('app.search', { equals: 'ranked' })],
    loadComponent: load('ranked search'),
  },
  { id: 'search', path: 'search', loadComponent: load('search') },
]);
// #endregion

// #region navigate
const matcher = createRouteMatcher(routes, { rootId: 'app' });
const navigation = createNavigation(matcher, { injector });
// Without `maxRedirects` the result is { status: 'redirect', href: '/' }.
await navigation.navigate('/reports', { maxRedirects: 5 });
// #endregion

const current = () => navigation.current()?.plan.matches.at(-1)?.route.id;
assert.equal(current(), 'home');
assert.deepEqual(await navigation.navigate('/reports'), { status: 'redirect', href: '/' });
await navigation.navigate('/search');
assert.equal(current(), 'search');
assert.deepEqual(loaded, ['search']);

const publish = (revision: number, features: object) =>
  assert.equal(
    engine.apply({
      schemaVersion: 1,
      project: 'shop',
      environment: 'production',
      manifestId: definitions.id,
      revision,
      features,
    }).ok,
    true,
  );
publish(1, { 'app.reports': { assign: true }, 'app.search': { assign: 'ranked' } });
await navigation.navigate('/search');
assert.equal(current(), 'ranked-search');
await matcher.prefetch('/reports');
assert.deepEqual(loaded, ['search', 'ranked search']);
await navigation.navigate('/reports');
assert.equal(current(), 'reports');

// #region leave
// The router keeps the current page when a feature changes. Navigate again to leave it.
const stop = scope.subscribe('app.reports', () => {
  if (navigation.current()?.plan.matches.some(({ route }) => route.id === 'reports'))
    void navigation.navigate('/reports', { maxRedirects: 5 });
});
// #endregion

publish(2, { 'app.reports': { killSwitch: true } });
assert.equal(current(), 'reports');
while (current() !== 'home') await Bun.sleep(1);
stop();
injector.dispose();
scope.dispose();
