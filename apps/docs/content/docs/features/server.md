# Server and browser

When a server renders a page, the browser should start with the same decisions, or the page changes as soon as it becomes interactive. `@joinbud/features-server` hands over the decisions of one request, and `@joinbud/features/hydration` reads them in the browser. The code is the checked example [Server decisions in the browser](/docs/examples/features-hydration).

::pm add @joinbud/features @joinbud/features-server

## Decide what the browser may know

`visibility` in each definition controls what leaves the server:

::example features-hydration#define

| `visibility`      | Decision in the projection | Policy in the client configuration |
| ----------------- | -------------------------- | ---------------------------------- |
| `client-resolved` | yes                        | yes, with all its rules            |
| `server-resolved` | yes                        | no                                 |
| `server-only`     | no                         | no                                 |

::demo features-projection One feature with a rule for the plan pro. Its visibility decides what leaves the server: nothing, the decision for this user in the projection, or also the policy with its rule in the client configuration.

`server-only` is the default. Note that definitions which the browser imports are in its bundle, including the keys and descriptions of private features. Do not put secrets in them.

## One engine, one scope per request

One page, from the request to the next navigation:

```mermaid
sequenceDiagram
  participant B as browser
  participant S as server
  participant E as engine
  B->>S: request the page
  S->>S: verify the session
  S->>E: scope(context, pinned)
  E-->>S: scope of this request
  S->>S: projectFeatures, public decisions only
  S-->>B: HTML with the projection
  B->>B: hydrateFeatures, then the first render
  B->>S: after a navigation, fetch a projection
  S-->>B: newer projection
  B->>B: update, listeners of changed features are called
```

::example features-hydration#engine

Load its configuration before you answer requests, for example with [`connect`](providers.md). Until then, features have only what their definitions say.

The engine holds configuration and is shared by all requests. The scope holds the user and belongs to one request:

::example features-hydration#request

- Create the context from the session you verified, not from headers or parameters that the caller controls.
- `pinned: true` keeps the configuration of the moment for the whole request, so that a publication in between cannot give one page two answers.
- Pass the user's stored [Labs choices](labs.md) as `preferences` next to `pinned`.
- Never keep a scope for the next request. It would answer for the wrong user.

`projectFeatures` collects the public decisions: for each feature the value and whether it may be used. Reasons, rules and the user's attributes are not included. The tenant id, the revisions, the time and the audience are. With the `keys` option you select the features a page needs. A key that is not public throws, so a private feature is not included by accident.

## JSON inside HTML

A value that contains `</script>` would end the element and could run as markup. `serializeForHtml` escapes `<`, `>`, `&` and two line separators, and the result is still ordinary JSON. Use it inside `<script type="application/json">`, as above. It is not meant for attributes or for code.

## Start the browser

::example features-hydration#browser

The result has the reading methods of a scope: `isEnabled`, `variant`, `value`, `evaluate`, `getSnapshot` and `subscribe`. The framework bindings and [`featureModule`](orchestration.md) accept it.

`hydrateFeatures` throws `invalid-projection` if the projection is malformed or was made for another manifest, environment, tenant or audience. `audience` is a name you choose for the page or session. It catches mix-ups and proves nothing, so do not use it as a secret.

It also throws if the projection contains a feature or value that the browser's definitions do not know. This happens when an older page talks to a newer server during a release. Catch the error and reload the page, or continue without the new data. `update` throws in the same cases.

A feature that is missing from the projection is unavailable, with its safe default.

**What the browser holds is a hint for the interface.** Users can change it. The server must authorize every operation itself.

## Newer decisions

After a navigation, fetch a new projection and pass it on:

::example features-hydration#update

`update` returns false and changes nothing if the projection is older than the one in effect. Listeners hear only about features whose value or availability changed. After a switch to another tenant, or when another user signs in, call `hydrateFeatures` again with a new projection. A projection does not name its user, so nothing refuses that of another one unless its `audience` differs.

## Client configuration

A projection is a fixed answer. If the browser should react to changes without asking the server, let it evaluate `client-resolved` features itself. Send it a configuration that `clientConfig` has reduced to those features:

::example features-hydration#public-config

Everything that remains is public, including rules and any customer ids or attributes in their conditions. `clientConfig` throws if a `client-resolved` feature requires, or shares an exclusion group with, a feature that is not `client-resolved`, because the browser could then decide differently from the server. It accepts tenant configurations as well. `serializeForHtml` also works for the result.

After the first render, hand over:

::example features-hydration#follow

From then on the local scope decides `client-resolved` features, and all others still follow projections. Give the scope the same identity, attributes and preferences as on the server, or decisions may change at that moment. If a `client-resolved` feature has `authority.tenant`, also apply the tenant's reduced configuration first, or its denials are not known. Keep the local engine current with a [provider](providers.md).

## Caching

A page that contains a projection belongs to one user.

- Send it with `Cache-Control: private, no-store`, and do not keep it in a CDN, a shared cache or a cache of rendered pages.
- To cache a page for everyone, leave the projection out of it and fetch it in a separate request that is not cached.
- The same client configuration of a project goes to every user, so a shared cache may keep it. A changed kill switch then takes as long as the cache keeps the old document. A tenant's configuration must not reach other tenants.

## Several tenants in one process

One engine serves all tenants of a project. Apply each tenant's configuration under its id:

::example features-hydration#tenants

The `tenantId` in the context selects which one counts. State the id you expect as the second argument, and a document of another tenant is refused.

- Load a tenant's configuration before you decide for that tenant. Until then its denials are not known. A feature with `authority.tenant` is decided without them in the meantime and may be on, unless it has `bootstrap: 'unavailable'`, or `authority.server` without `bootstrap: 'default'`.
- Offering the same or an older revision again gives `stale-revision`. That is not a failure: what is in effect stays.
- `features.removeTenant(id)` frees the memory of a tenant, which also lifts its denials until you load it again.
- Another project or environment needs its own engine.

See [Tenants](tenants.md) for what a tenant may decide.

## Next

- [Security](security.md): the complete list of what flags do not protect.
- [React](react.md), [Angular](angular.md), [Vue](vue.md) and [Svelte](svelte.md): use hydrated features in components.
