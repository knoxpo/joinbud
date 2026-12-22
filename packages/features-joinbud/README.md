# @joinbud/features-joinbud

Lets [`@joinbud/features`](../features) decide which routes of [`@joinbud/router`](../router) match and which implementation [`@joinbud/di`](../di) provides.

```ts
import { createInjector, service, token } from '@joinbud/di';
import { createFeatures, defineFeatures } from '@joinbud/features';
import { FEATURES, provideFeature } from '@joinbud/features-joinbud/di';
import { featureGuard } from '@joinbud/features-joinbud/router';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';

const definitions = defineFeatures({
  'app.reports': { kind: 'boolean', default: true, safeDefault: false },
  'app.search': {
    kind: 'variant',
    variants: ['basic', 'ranked'],
    default: 'ranked',
    safeDefault: 'basic',
  },
});
const features = createFeatures({ definitions });
const scope = features.scope({ environment: 'production', nowMs: Date.now() });

const SEARCH = token<(text: string) => string>('SEARCH');
const basic = service(() => (text: string) => `basic: ${text}`, { name: 'basic' });
const ranked = service(() => (text: string) => `ranked: ${text}`, { name: 'ranked' });

const injector = createInjector({
  providers: [
    { provide: FEATURES, useValue: scope },
    provideFeature(SEARCH, {
      feature: 'app.search',
      implementations: { basic, ranked },
      fallback: basic,
    }),
  ],
});
const routes = defineRoutes([
  { id: 'home', path: '' },
  {
    id: 'reports',
    path: 'reports',
    canMatch: [featureGuard('app.reports', { redirectTo: '/' })],
    loadComponent: () => import('./reports.js'),
  },
]);
const navigation = createNavigation(createRouteMatcher(routes, { rootId: 'app' }), { injector });
await navigation.navigate('/reports', { maxRedirects: 5 });
injector.get(SEARCH)('invoices');
```

## Routes

- `featureGuard(key, { equals, redirectTo })` admits a route while the feature is available and `=== equals`, which is `true` by default. Set `equals` for a variant.
- Otherwise the navigation ends with the status `redirect` or, without `redirectTo`, the router tries the next route. Pass `maxRedirects` to `navigate` to follow the redirect.
- In `canMatch` the guard runs before the route loads anything. The component and children of a denied route are never requested.

## Implementations

- `provideFeature(token, { feature, implementations, fallback })` names its implementations after the variants, or `on` and `off` for a Boolean feature.
- `fallback` is used while the feature is unavailable, and for a value without an implementation.
- The injector that has the provider chooses once, when it first creates the value. Only the chosen factory runs, and its `onDispose` runs with that injector.
- The value belongs to the token. Injecting the chosen service itself gives another instance.
- To choose per user, put `FEATURES` and the provider in the injector of the request.

## Limits

- The router never prefetches a route that has a `canMatch` guard, even when the feature is on.
- Disabling a feature does not leave the current route or replace an existing implementation. Navigate again, or create a new injector.
- Keys are plain strings here. An undefined feature is not a compile error: the navigation rejects, or creating the value throws.
- A redirect target needs to be reachable without the feature. Otherwise a navigation with `maxRedirects` ends as `redirect-loop`.
- A guard is not an access control. Authorize on the server.

Licensed under either of MIT or Apache-2.0 at your option.
