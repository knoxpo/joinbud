# The navigation lifecycle

Every navigation runs the same ordered steps, from matching the URL to publishing a new snapshot, and nothing on screen changes until all of them succeed.

Read this page when you write guards or resolvers and need to know what has already run, what an attempt can see, and what happens to services and data when a navigation is refused, fails or is replaced by a newer one.

## Starting a navigation

A navigation starts in one of four ways, and all four take the same path:

- `navigation.navigate(target)` from your code, with a URL or a typed target such as `{ routeId: 'product', params: { productId: 'desk-lamp' } }`.
- A click on a `RouterLink`, which calls `navigate` with the link's `href`.
- Back or forward in the browser. The [location](locations.md) reports the history entry, and the navigation navigates to it without writing history.
- `navigation.hydrate(...)` on the first page load after server rendering, which reuses the server's data instead of running resolvers; see [Resolvers](resolvers.md#data-from-the-server).

## From a click to the rendered page

This is one successful navigation from a product page to its reviews. The leaving route is the one that is not in the new plan; routes in both plans are kept:

```mermaid
sequenceDiagram
  actor User
  participant Link as RouterLink
  participant Nav as Navigation
  participant Matcher
  participant Old as Leaving route
  participant New as Entering route
  participant Outlet as RouterOutlet
  User->>Link: click
  Link->>Nav: navigate(href)
  Nav->>Nav: abort the older attempt, if any
  Nav->>Matcher: recognize(href)
  Matcher->>Nav: allow this prefix?
  Nav->>New: create route injector, run canMatch
  Matcher->>Matcher: load lazy children
  Matcher-->>Nav: plan
  Nav->>Old: canDeactivate, deepest first
  Nav->>New: canActivateChild on ancestors, then canActivate
  Nav->>New: resolve, parents before children
  Nav->>New: loadComponent
  Nav->>Nav: commit services, write history, publish snapshot
  Nav->>Old: retire route injector
  Nav-->>Outlet: notify subscribers
  Outlet->>New: render and retain
  Nav-->>Link: committed
```

The same steps, as a list:

1. **Start.** The navigation aborts any attempt that is still running, then builds the URL if you passed a typed target.
2. **Match.** The matcher walks the route tree in declaration order. Before it imports a prefix's lazy children, it asks the navigation, which creates that route's injector and runs its `canMatch` guards. A `false` makes the matcher try the next sibling. The result is a plan of every matched route, from the root down, then named outlet branches.
3. **Redirect routes.** If the plan contains a `redirectTo` route, the attempt ends with a `redirect` result.
4. **Leave guards.** For each committed route that is not in the new plan, `canDeactivate` runs, deepest route first. It sees the committed route, its data and injector, and the proposed plan as `to`.
5. **Entry guards.** For each route in the new plan, from the root down: every ancestor's `canActivateChild`, then the route's own `canActivate`. Kept routes skip this step unless their parameters or declared query values changed; see [Kept routes](#kept-routes).
6. **Server data.** With a `loadData` endpoint, the navigation asks the server to authorize and resolve the plan; see [Resolvers](resolvers.md#data-from-the-server).
7. **Resolve.** Each route's resolvers start together and settle as a group. A parent's group settles before its children's start, so a child reads `parentData`. Then the route's `loadComponent` runs, if it has one.
8. **Commit.** Services resolved during the attempt are committed to their injectors, the history entry is written, and the new snapshot replaces the old one in one step.
9. **Retire.** Injectors of routes that left are retired, deepest first.
10. **Notify.** Subscribers run. `RouterProvider` re-renders, and each mounted route retains its injector.

Every step can stop the attempt. Until step 8, `navigation.current()` returns the previous snapshot, unchanged.

## Watching the order

This shop's account area writes a line from every guard and resolver, so you can read the order they run in:

::example routing-lifecycle#trace

A first visit runs every entry guard and resolver. Moving to a sibling page runs the leaving page's leave guard, then the entry guards of the new page only, because the `account` route is kept:

::example routing-lifecycle#order

::demo routing-lifecycle Navigate between the pages and read which guards and resolvers ran. The account route keeps its injector while you move between its children, and gets a new one after you left. Let orders load slowly and go elsewhere before it finishes: that attempt ends as superseded, and its data is never published.

## Results

`navigate` resolves to a result. Failures that are bugs or broken input reject the promise instead:

```mermaid
stateDiagram-v2
  state "running" as Running
  state "committed" as Committed
  state "denied" as Denied
  state "redirect" as Redirect
  state "redirect-loop" as Loop
  state "superseded" as Superseded
  state "cancelled" as Cancelled
  state "route-match-conflict" as Conflict
  state "rejected promise" as Failed
  [*] --> Running: navigate()
  Running --> Committed: every step passed
  Running --> Denied: a guard returned false
  Running --> Redirect: a guard or route redirected
  Redirect --> Running: followed within maxRedirects
  Redirect --> Loop: repeated target or budget spent
  Running --> Superseded: a newer navigate()
  Running --> Cancelled: your abort signal, or dispose()
  Running --> Conflict: server plan differs
  Running --> Failed: import, resolver or input error
  Committed --> [*]
  Denied --> [*]
  Redirect --> [*]
  Loop --> [*]
  Superseded --> [*]
  Cancelled --> [*]
  Conflict --> [*]
  Failed --> [*]
```

| Status                 | Meaning                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `committed`            | The new snapshot is published; `result.snapshot` is it                                |
| `denied`               | A guard returned `false`, or the server refused the data request                      |
| `redirect`             | A guard or a `redirectTo` route asked for another URL; `result.href` is it            |
| `redirect-loop`        | Following redirects with `maxRedirects` repeated a URL or ran out of budget           |
| `superseded`           | A newer navigation started before this one finished                                   |
| `cancelled`            | Your `abortSignal` or the `generationSignal` aborted, or the navigation was disposed  |
| `route-match-conflict` | The server recognized a different plan, root or deployment generation than the client |

A failed lazy import, a throwing resolver or guard, and an invalid URL or target reject the promise with the error. In every case except `committed`, the current route, its data and its drafts are untouched.

## Superseded and cancelled attempts

Only one attempt runs at a time. Starting a new one aborts the old one's `abortSignal`, and the old one settles as `superseded` straight away, even if a guard or resolver it is waiting for never settles:

::example routing-lifecycle#supersede

```mermaid
sequenceDiagram
  actor User
  participant Nav as Navigation
  participant A as Attempt to /report
  participant B as Attempt to /
  User->>Nav: navigate('/report')
  Nav->>A: start
  A->>A: resolver waits for data
  User->>Nav: navigate('/')
  Nav->>A: abort signal
  A-->>User: superseded
  A->>A: discard staged services and data
  Nav->>B: start
  B->>B: guards and resolvers
  B-->>User: committed
```

A callback that ignores its `abortSignal` can still finish later, but its result is never published. Pass `ctx.abortSignal` to `fetch` and other I/O so abandoned work also stops using the network.

## Route owners

Each route instance owns a child injector, created under its parent route's injector with the route's `providers`. The navigation creates it when the route first takes part in an attempt, so guards and resolvers can already resolve the route's services. [The demo above](#watching-the-order) numbers these injectors.

- Services a guard or resolver creates are staged. They are committed only if the navigation commits, and discarded if it is denied, fails or is superseded.
- An injector created for a route that never commits is released when the attempt ends.
- A route that stays in the new plan keeps its injector, so its services and drafts survive. A route whose parameters change is a new instance with a new injector.
- After commit, injectors of routes that left are retired, deepest first. Without a renderer, a retired injector is disposed straight away. With React, a mounted route holds a lease through `navigation.retain`, and its injector is disposed when the last lease is released, after the old view unmounts.

::example routing-lifecycle#owners

## Kept routes

A route in both the old and the new plan keeps its instance. It also keeps its accepted guards and data, without running them again, when all of these hold:

- its path parameters and declared query values are unchanged, and every ancestor was kept too;
- the URL as a whole changed: a navigation to the same URL reruns everything;
- you did not pass `revalidate: true`;
- the navigation has no `loadData` endpoint and is not a server navigation.

Opening a named outlet, or changing a fragment or an undeclared query key, therefore reruns nothing on the routes that were already there. Leave guards never run for a kept route.

## Pitfalls

- Read everything you need from `inject()` before the first `await` in a guard or resolver. The injection context only lasts for the synchronous part of the callback.
- Do not save, send or delete anything from a guard or resolver. The attempt may still be denied or superseded; keep writes in actions the user confirms.
- `subscribe` only announces committed snapshots. To show progress, track the promise `navigate` returns.
- Reloading the page, closing the tab and leaving for another site are not navigations. No guard runs; see [Guards](guards.md#reloads-and-closing-the-tab).

## API reference

- [`createNavigation`](/docs/api/router/createNavigation), [`Navigation`](/docs/api/router/Navigation), [`NavigateOptions`](/docs/api/router/NavigateOptions), [`NavigationOptions`](/docs/api/router/NavigationOptions)
- [`NavigationResult`](/docs/api/router/NavigationResult), [`NavigationSnapshot`](/docs/api/router/NavigationSnapshot), [`ActiveRoute`](/docs/api/router/ActiveRoute)
- [`EntryContext`](/docs/api/router/EntryContext), [`LeaveContext`](/docs/api/router/LeaveContext), [`RoutePolicies`](/docs/api/router/RoutePolicies)
