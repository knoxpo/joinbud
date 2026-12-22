# JoinBud router and DI

`@joinbud/features-joinbud` lets a feature decide which routes of `@joinbud/router` match, and which implementation `@joinbud/di` provides. This page covers both. Each part works without the other.

## Install

::pm add @joinbud/features @joinbud/features-joinbud @joinbud/di @joinbud/router

The package has two entry points: `@joinbud/features-joinbud/router` and `@joinbud/features-joinbud/di`. `@joinbud/router` is needed only for the first.

## Provide the features

Both parts read the token `FEATURES` from the injector. Its value is a scope, or the result of `hydrateFeatures`. You create it and you dispose it:

::example features-router#features

A service can read the token too. This one reads the feature each time it is asked, so it follows a change:

::example features-di#read

The token accepts the features of any definitions, so keys are plain text here. A misspelled key is not a compile error. It throws when it is read.

## Guard a route

`featureGuard(key, options)` returns a guard for `canMatch`. The complete code is in [Routes behind a feature](/docs/examples/features-router).

::example features-router#routes

The guard admits the route while the feature is available and its value is the wanted one:

| Option       | Meaning                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `equals`     | The wanted value, compared with `===`. It is `true` unless you set it. Set it for a variant                         |
| `redirectTo` | Where a denied visitor goes. Without it, the router tries the next route. When none matches, the navigation rejects |

A feature that is unavailable denies the route, even when its safe default is the wanted value.

::example features-router#navigate

`navigate` follows a redirect only with `maxRedirects`. The target must be reachable without the feature. Otherwise the navigation ends with the status `redirect-loop`.

When the key is not defined, or no `FEATURES` are provided, the navigation rejects.

### Why canMatch

The router asks `canMatch` before it loads anything. The component and the children of a denied route are never requested. `canActivate` runs too late for that: prefetching ignores it and would load the code of a disabled feature.

The cost is that the router does not prefetch a route with a `canMatch` guard, even while the feature is on. The code is loaded when the visitor navigates.

### Why there is no feature field on a route

The router ignores fields it does not know. A misspelled `feature` field would leave the route open without a word. A misspelled import or a misspelled key of `featureGuard` fails instead.

### When a feature changes

A change does not leave the current route. If a page must close when its feature is switched off, navigate again:

::example features-router#leave

## Choose an implementation

`provideFeature(token, options)` returns a provider that picks one of several services. The complete code is in [Services selected by a feature](/docs/examples/features-di).

::example features-di#implementations

- Name the implementations after the variants, or `on` and `off` for a Boolean feature.
- `fallback` is used while the feature is unavailable, and for a value that has no implementation.
- Only the factory of the chosen service runs. Its `onDispose` cleanup runs with the injector that has the provider.
- The value belongs to the token. Injecting `ranked` itself gives another instance.

### Once per injector

The choice is made when the injector first creates the value, and it holds for the life of that injector. A later change of the feature, including a kill switch, does not replace a service that code already holds. A new injector chooses again.

To choose for each user, put `FEATURES` and the provider into the injector of the request:

::example features-di#request

`FEATURES` must be provided by the same injector as the provider, or by an ancestor.

If a kill switch must also stop a service that already exists, let the service read the feature each time it works, like the banner [above](#provide-the-features). This needs a scope without `pinned: true`, because a pinned scope never sees the kill switch.

## Server rendering

Use one scope for each request, with `pinned: true`, and provide it in the injector of that request. In the browser, provide the result of `hydrateFeatures` as `FEATURES`. Routes and implementations are then chosen from the decisions of the server. See [Server](server.md).

## Limits

- A route guard is not an access control. It hides a page in the browser, where anybody can change it. The server must authorize every request.
- Neither part follows changes on its own. Navigate again, or create a new injector.
- To show or hide something inside a page, read the feature in the component. See [React](react.md) and [JoinBud Delta](delta.md).
