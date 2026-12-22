# Angular

This page shows how Angular components and services read feature decisions as signals, and how to supply those decisions in a browser and on a server. The checked parts of the code come from the example [Features in Angular](/docs/examples/features-angular).

## Install

::pm add @joinbud/features @joinbud/features-angular

The package needs Angular 22.

## Create the bindings

`createFeatureBindings` takes your definitions and returns two functions that belong together. Call it once, next to the definitions, and export both:

::example features-angular#bindings

## Supply the features

`provideFeatures` takes a function that returns a scope, or the result of `hydrateFeatures`:

::example features-angular#scope

Pass the provider to `bootstrapApplication`, to a route or to a component. The function runs once for each injector, when a feature is first injected, and it may call `inject`.

The scope above belongs to one user in one browser. On a server, a scope at module level would be shared by all requests. Create it inside the function there, as shown [below](#render-on-a-server-and-hydrate).

You own the scope. The bindings never dispose it, even when the function created it.

When the context changes, call `scope.updateContext(...)`: the signals follow. That call keeps the preferences and stored assignments of the scope. If it has any, do not reuse it for another user: start the application again with a new scope.

The scope reads no clock. In a page that stays open, call `scope.refreshTime(Date.now())` when a time window or an expiry may have passed. See [How it works](how-it-works.md).

Injecting fails when no provider exists, or when the scope was made from definitions with another `id`.

## Read a feature

`injectFeature` returns a read-only signal of the decision. Use it where Angular allows `inject`, such as a field of a component:

::example features-angular#component

In a component with a template:

```ts
@Component({
  selector: 'app-checkout',
  template: `
    @if (express().available && express().value) {
      <button type="button">Express checkout</button>
    }
  `,
})
export class Checkout {
  readonly express = injectFeature('shop.express');
}
```

The signal works with zoneless and with zone-based change detection. Its subscription ends when the component is destroyed.

Elsewhere, for example in a callback, pass an injector:

::example features-angular#outside

### Available is not the same as the value

- `available` says whether the feature may be used at all. A kill switch, a closed time window or an unmet requirement makes it `false`.
- `value` is what was chosen. While the feature is unavailable it is the `safeDefault` from the definition, never the `default`.

For a Boolean feature the safe default is always `false`, so `value` is never `true` while the feature is unavailable. For a variant you must look at both: `value: 'classic'` can mean that classic was chosen, or that the feature was switched off.

## Render on a server and hydrate

Angular creates an application for each server render and destroys it afterwards. Create the scope in the provider with `pinned: true`, so that the page and the decisions sent with it use the same configuration, and dispose it with the application. `TransferState` can carry the decisions to the browser:

```ts
import { DestroyRef, inject, makeStateKey, TransferState } from '@angular/core';
import type { Projection } from '@joinbud/features/hydration';
import { projectFeatures } from '@joinbud/features-server';

export const FEATURES_STATE = makeStateKey<Projection | null>('features');

export const serverFeatures = provideFeatures(() => {
  const scope = engine.scope(
    { environment: 'production', nowMs: Date.now(), subjectId: currentUserId() },
    { pinned: true },
  );
  inject(DestroyRef).onDestroy(() => scope.dispose());
  inject(TransferState).set(FEATURES_STATE, projectFeatures(scope));
  return scope;
});
```

`currentUserId` stands for the way your server finds the signed-in user of the request. In the browser, start from the same decisions:

```ts
import { inject, TransferState } from '@angular/core';
import { hydrateFeatures } from '@joinbud/features/hydration';

export const browserFeatures = provideFeatures(() =>
  hydrateFeatures(definitions, inject(TransferState).get(FEATURES_STATE, null), {
    environment: 'production',
  }),
);
```

- `projectFeatures` includes only features whose `visibility` is `client-resolved` or `server-resolved`. A feature without a `visibility` is private to the server, and the browser sees it as unavailable.
- `hydrateFeatures` throws when the page contains no valid decisions. The function on the server runs only when something injects a feature, so a page that uses none carries no decisions, and the first feature injected in the browser then fails. Inject one in the root component to avoid that.
- The page holds the decisions of one user. Do not cache it for others.
- Pass newer decisions to `update` after the application has hydrated. A part of the page that hydrates later reads the decision of that moment, which may differ from its markup.

[Server](server.md) explains the format and how to update it.

## Limits

- A feature in the browser is not an access control. Anybody can change what runs there. The server must authorize every operation.
- The key and the scope are fixed when the feature is injected.
- The signal changes when the value or the availability changes. Its `revision` and `reason` may be out of date.
- Features that change together are rendered together. Code that reads the signals inside a listener of the scope may see only the first change.
