# Svelte

This page shows how Svelte components follow feature decisions through stores. The package does not import Svelte: `featureStore` returns an object that follows Svelte's store contract. The example [Features in Svelte](/docs/examples/features-svelte) checks the TypeScript parts without a component.

## Install

::pm add @joinbud/features @joinbud/features-svelte

The package is tested with Svelte 5.

## Create a scope

A scope decides the features for one user. You create it and you dispose it:

::example features-svelte#scope

Pass it to your components as a property or through Svelte's context. `featureStore` also accepts the result of `hydrateFeatures`.

## Read a feature in a component

```svelte
<script>
  import { featureStore } from '@joinbud/features-svelte';

  const { features } = $props();
  const home = $derived(featureStore(features, 'shop.home'));
</script>

{#if $home.available && $home.value === 'modern'}
  <h1>Welcome to the new shop</h1>
{:else}
  <h1>Welcome</h1>
{/if}
```

`$home` is the current decision. It changes when the value or the availability changes. `$derived` creates another store when the component gets another scope, for example after a change of user. Create a new scope for each user: `scope.updateContext(...)` keeps the preferences and stored assignments of the previous one.

The scope reads no clock. In a page that stays open, call `scope.refreshTime(Date.now())` when a time window or an expiry may have passed. See [How it works](how-it-works.md).

Outside a component, use the store directly, or with `get` from `svelte/store`:

::example features-svelte#store

The store subscribes to the scope only while something observes it. Svelte unsubscribes when the component unmounts. Disposing the scope stays your task:

::example features-svelte#end

### Available is not the same as the value

- `available` says whether the feature may be used at all. A kill switch, a closed time window or an unmet requirement makes it `false`.
- `value` is what was chosen. While the feature is unavailable it is the `safeDefault` from the definition, never the `default`.

For a Boolean feature the safe default is always `false`, so `value` is never `true` while the feature is unavailable. For a variant you must look at both: `value: 'classic'` can mean that classic was chosen, or that the feature was switched off.

## Combine features

`derived` over several stores runs once for each store that changes. When one configuration changes two features, its arguments can hold the new decision of one and the old decision of the other. Read the scope inside the function instead:

```ts
import { derived } from 'svelte/store';

const showBanner = derived(
  [featureStore(scope, 'shop.express'), featureStore(scope, 'shop.home')],
  () => scope.isEnabled('shop.express') && scope.variant('shop.home') === 'modern',
);
```

## Render on a server and hydrate

Create one scope for each request, with `pinned: true`, and dispose it in a `finally` block. Svelte releases the subscriptions of a finished render, but not those of a render that throws. Disposing the scope drops them all.

Send the decisions with the page through `projectFeatures` and start the browser with `hydrateFeatures`, so that both render the same. [Server](server.md) shows both calls. In the browser, pass the hydrated features to the components in place of the scope.

Call `update` or `follow` on the hydrated features after the page has hydrated. The store always gives the current decision, so an earlier change would differ from the markup of the server.

## Limits

- A feature in the browser is not an access control. Anybody can change what runs there. The server must authorize every operation.
- A store follows the scope it was created with.
- A new `revision` or `reason` alone does not notify, so the ones in `$home` may be out of date.
- Subscribing to a disposed scope throws.
