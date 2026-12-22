# Vue

This page shows how Vue components read feature decisions as refs, how a server-rendered page starts with the decisions of its server, and what the bindings do not do for you. The code comes from the checked example [Features in Vue](/docs/examples/features-vue).

## Install

::pm add @joinbud/features @joinbud/features-vue

The package accepts Vue 3.4 or later and is tested with 3.5.48. Server rendering in the way shown below also uses `@joinbud/features-server`.

## Create the bindings

`createFeatureBindings` takes your definitions and returns two composables that belong together. Call it once, next to the definitions, and export both:

::example features-vue#bindings

## Supply and read features

`provideFeatures` gives a scope, or the result of `hydrateFeatures`, to the components below. `useFeature` returns a read-only ref of the decision. Call both in `setup()`:

::example features-vue#components

The same page in a single-file component reads `home.value` in the template, because Vue unwraps the ref: `<main :class="home.value">`. In script code the decision is `home.value` and its value `home.value.value`.

- The component that calls `provideFeatures` cannot use the features itself. This is how Vue's `provide` works.
- `useFeature` throws outside a Vue scope, and when no parent provides features. `provideFeatures` throws when the scope was made from definitions with another `id`.
- The subscription ends with the component.

You create the scope and you dispose it. The bindings never do. Unmount the components before you dispose it.

After a change of user, create a new scope and give the providing component a new `key`, so that it is set up again. When something changes for the same user, such as the plan, call `scope.updateContext(...)`: the refs follow. That call keeps the preferences and stored assignments of the scope, so another user would get them.

The scope reads no clock. In a page that stays open, call `scope.refreshTime(Date.now())` when a time window or an expiry may have passed. See [How it works](how-it-works.md).

### Available is not the same as the value

- `available` says whether the feature may be used at all. A kill switch, a closed time window or an unmet requirement makes it `false`.
- `value` is what was chosen. While the feature is unavailable it is the `safeDefault` from the definition, never the `default`.

For a Boolean feature the safe default is always `false`, so `value` is never `true` while the feature is unavailable. For a variant you must look at both: `value: 'classic'` can mean that classic was chosen, or that the feature was switched off.

## Render on a server

Create one scope for each request, with `pinned: true`. The markup and the decisions sent with it then use the same configuration, even when a new one arrives during the render:

::example features-vue#server

- `projectFeatures` includes only features whose `visibility` is `client-resolved` or `server-resolved`. A feature without a `visibility` is private to the server, and the browser sees it as unavailable.
- Nothing is subscribed during a server render, because Vue does not dispose component scopes there. The ref reads the decision when the component renders.
- The page holds the decisions of one user. Do not cache it for others.

## Hydrate in the browser

::example features-vue#browser

The browser starts from the decisions of the server, so the markup matches. Newer decisions arrive through `features.update(...)`, or through `features.follow(scope)` when the browser evaluates `client-resolved` features itself. See [Server](server.md) for both.

Update after the page has hydrated. An async component that hydrates later reads the decision of that moment, which may differ from its markup.

## Limits

- A feature in the browser is not an access control. Anybody can change what runs there. The server must authorize every operation.
- The key and the scope are fixed when the component is set up.
- The ref is replaced when the value or the availability changes. Its `revision` and `reason` may be out of date.
- Features that change together are rendered together. A watcher with `flush: 'sync'` runs between them and may see only the first change.
