# React

This page shows how React components read feature decisions, how a server-rendered page starts with the decisions of its server, and what the bindings do not do for you. The code comes from the checked example [Features in React](/docs/examples/features-react).

## Install

::pm add @joinbud/features @joinbud/features-react

The package needs React 19. Server rendering in the way shown below also uses `@joinbud/features-server`.

## Create the bindings

`createFeatureBindings` takes your definitions and returns a provider and a hook that belong together. Call it once, at module level, and export both:

::example features-react#bindings

`useFeature` accepts only the keys you defined, and its value has the type of the feature: here `'classic' | 'modern'` for `shop.home`.

## Read a feature

::example features-react#components

`useFeature` returns the whole decision. The component renders again when the value or the availability changes, and not when another feature changes.

### Available is not the same as the value

- `available` says whether the feature may be used at all. A kill switch, a closed time window or an unmet requirement makes it `false`.
- `value` is what was chosen. While the feature is unavailable it is the `safeDefault` from the definition, never the `default`.

For a Boolean feature the safe default is always `false`, so `value` is never `true` while the feature is unavailable. For a variant you must look at both: `value: 'classic'` can mean that classic was chosen, or that the feature was switched off.

## Supply the features

`FeaturesProvider` takes a scope, or the result of `hydrateFeatures`:

```tsx
const engine = createFeatures({ definitions });
const scope = engine.scope({ environment: 'production', nowMs: Date.now() });

createRoot(container).render(
  <FeaturesProvider features={scope}>
    <Page />
  </FeaturesProvider>,
);
```

You create the scope and you dispose it. The provider never does. Unmount the components, or pass the provider another scope, before you dispose the old one: a component that mounts on a disposed scope throws.

After a change of user, pass a new scope as `features`. When something changes for the same user, such as the plan, call `scope.updateContext(...)`. That call keeps the preferences and stored assignments of the scope, so another user would get them. The components follow either way.

The scope reads no clock. In a page that stays open, call `scope.refreshTime(Date.now())` when a time window or an expiry may have passed. See [How it works](how-it-works.md).

A missing provider is an error, and so is a scope made from definitions with another `id`.

## Render on a server

Create one scope for each request, with `pinned: true`. The markup and the decisions sent with it then use the same configuration, even when a new one arrives during the render:

::example features-react#server

- `projectFeatures` includes only features whose `visibility` is `client-resolved` or `server-resolved`. A feature without a `visibility` is private to the server, and the browser sees it as unavailable.
- When you stream with `renderToReadableStream`, dispose the scope after the stream has ended.
- The page holds the decisions of one user. Do not cache it for others.

During a server render the hook subscribes to nothing. All parts of one provider use the decisions of its first render, so a late part of a streamed page agrees with the earlier ones.

## Hydrate in the browser

::example features-react#browser

The first render in the browser uses the decisions of the server, so the markup matches. Newer decisions arrive through `features.update(...)`, or through `features.follow(scope)` when the browser evaluates `client-resolved` features itself. See [Server](server.md) for both.

`/features` stands for a route of your server that sends a new result of `projectFeatures` for the signed-in user. It must use the same `audience` as the page, otherwise `update` throws. Send it with `Cache-Control: private, no-store`.

Call `update` and `follow` from an effect, as above, and not on the line after `hydrateRoot`. React hydrates later, and the provider must have rendered once to remember what the server decided. A Suspense boundary that hydrates later also starts from the decisions of the server and then changes to the current ones. For that reason, keep the provider outside boundaries that hydrate late.

## Limits

- A feature in the browser is not an access control. Anybody can change what runs there. The server must authorize every operation.
- `revision` and `reason` do not cause a render, so the ones you get from the hook may be out of date. Call `scope.evaluate(key)` to read the current ones.
- Hooks need client components. In a React Server Component, read the scope directly. The bindings are not tested with Server Components.
- The bindings are tested with React 19.3.1 only.
