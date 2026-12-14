# 1.R2 · Navigation and route ownership

Create one navigation controller per application mount or server request. Give it the headless matcher and an explicit root injector. The matcher shares static route metadata. A controller owns its active plan, route injectors, pending attempts, listeners and browser history subscription. [Runnable invoice example](../apps/docs/examples/route-navigation.ts)

## Policy ordering

1. Recognition evaluates each prefix's `canMatch` before importing that prefix's child definitions. A false decision checks the next declared sibling. Prefix injectors remain provisional. Query codecs expose validated `route.queryParams`, repeated raw `route.queryParamMap` values and the optional browser fragment.
2. Exiting routes evaluate `canDeactivate` in reverse plan order, with descendants before their owners. A leave callback receives `current`, its committed `data` and injector, a separate destination `to`, and the attempt's `abortSignal`. A confirmation authorizes continuation only. Application code keeps its draft until navigation actually retires that owner.
3. Entry checks run parent before child. For each candidate, ancestor `canActivateChild` policies see the affected child as `route` and their declaring ancestor as `policyOwner`; dependency lookup begins at that ancestor. `canActivate` then runs at the candidate injector. This initial policy rechecks authorization even on retained matches during a new navigation, including query-only changes.
4. An expected route/outlet plan, when supplied by a data-request client, must match the independently recognized and authorized instance keys. A mismatch returns `route-match-conflict` before critical resolution. No same-URL automatic retry takes place.
5. Named resolvers run in declaration order, after all required guards, with parents resolved before children. Each receives its route's immutable candidate match and its immediate parent's `parentData`. A resolver may explicitly pass its `abortSignal` to I/O. The router publishes the complete plan and data together after all checks succeed.

Any guard may return `false` (denial) or `{redirectTo: href}`. Redirects return an explicit outcome. The host decides whether to initiate a new navigation. Invalid input, imports and failed resolvers reject the attempt. Starting a new navigation aborts the older one. A callback that ignores cancellation can finish later, but its data cannot publish. Cancellation also discards uncommitted service resolutions. Guard/resolver callbacks can consult a draft, but should keep writes representing a successful save or confirmed navigation outside speculative work.

## Revalidation, redirects and leave confirmation

ROUTE-21: a retained route instance reruns its entry checks and resolvers only when its effective path parameters or declared query values change. Opening a sibling named outlet, changing an undeclared query key or a fragment keeps its accepted checks and data, and its children keep theirs unless an ancestor changed. A same-URL navigation, or `navigate(href, { revalidate: true })`, reruns them; leave guards do not run for a retained owner. Resolvers of one route start together; parents still resolve before children.

`maxRedirects` (default 0) follows redirect chains; a repeated target or an exhausted budget settles as `redirect-loop`, and a newer navigation settles the chain as `superseded`. Leave guards that need a user decision resolve `LEAVE_CONFIRMATION` (create the provider with `createLeaveConfirmation`): the operation settles exactly once for leave, stay, dismiss, abort or supersession, removes its listeners, and a "leave" answer keeps the draft until the navigation commits. `prefetch(href)` on the matcher imports lazy children and components only; it runs no guards and creates no injectors.

## Ownership and React

`current()` retains the same snapshot object while a new attempt is pending or denied. `subscribe` announces committed snapshots only. Each route instance has a child injector under its actual matched parent and accepts local `providers`. Navigation reuses a retained instance's injector while staging its new route data separately. Failed or abandoned candidates release their newly created services.

A renderer can use `retain(match.instanceKey, snapshot)` from a commit-phase lifecycle hook. It receives an idempotent release callback. A lease activates the route and its ancestors. Retired services stay alive until mounted consumers release their leases. Reading a snapshot during render has no activation effect. The owner of the supplied application/request injector disposes that root after disposing the navigation controller and releasing mounted consumers.

## Browser unload

Reload, tab closure and leaving the document for another site are browser unloads, not navigations (ROUTE-19). The router never runs `canDeactivate` or `LEAVE_CONFIRMATION` for them, because a browser cannot wait for an asynchronous answer while unloading. It also adds no `beforeunload` listener of its own. Work in flight is abandoned with the document, and a completed server mutation is not rolled back.

An application that wants the browser's native prompt for unsaved work registers `beforeunload` itself, reading the same state its leave guard reads:

```ts
addEventListener('beforeunload', (event) => {
  if (draft.text) event.preventDefault();
});
```

The browser decides whether and how to show that prompt. It needs prior user interaction on the page and cannot show custom text. Dismissing it keeps the document, the committed route and its state. Leave guards still handle in-app navigation, including back and forward between router-owned entries.

## Browser history and verification

A denied or failed pop between known history entries restores the last committed entry using its lineage, index and key. The controller consumes the matching restoration notification once. A foreign entry with an unknown index reports `history-recovery-required` through `onHistoryError` and preserves the committed UI/draft. The host can present an explicit recovery action. A managed push during an outstanding restoration fails with `history-recovery-pending`.

Run `bun test packages/router` plus the [browser fixture](routing-headless.md). The Chrome fixture checks an edited invoice, a denied back navigation, restoration after exactly one leave check, an unknown-entry recovery without a repeated guard call, and the browser-unload policy: a reload never runs the leave guard, and an application `beforeunload` handler prompts only while the draft is dirty. Unit tests also exercise failed and late resolvers, preserved route identities, DI activation/disposal, typed outcomes, interleaved request roots and the expected-plan check. HTTP transport, streaming completion, HTML fallback boundaries and hydration have separate 1.R4/1.6 gates.
