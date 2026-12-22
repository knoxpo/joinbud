# JoinBud Delta

This page shows how to use feature decisions as [JoinBud Delta](../delta/index.md) signals, so that computed values and effects follow them. The code comes from the checked example [Features as Delta signals](/docs/examples/features-delta).

## Install

::pm add @joinbud/delta @joinbud/features @joinbud/features-delta

## Read a feature as a signal

`featureSignal` takes a scope, or the result of `hydrateFeatures`, and a key. It returns a read-only signal of the decision:

::example features-delta#signals

The same scope and key give the same signal on every call, so there is no need to store it. A new key of a disposed scope throws, and so does a key that is not defined.

Use it like any other signal:

::example features-delta#computed

### Available is not the same as the value

- `available` says whether the feature may be used at all. A kill switch, a closed time window or an unmet requirement makes it `false`.
- `value` is what was chosen. While the feature is unavailable it is the `safeDefault` from the definition, never the `default`.

For a Boolean feature the safe default is always `false`, so `value` is never `true` while the feature is unavailable. For a variant you must look at both: `value: 'classic'` can mean that classic was chosen, or that the feature was switched off.

## Follow changes

::example features-delta#effect

Features that change together reach your computed values together:

::example features-delta#change

After this change the effect runs once, with both new values. It never runs with express checkout on the classic page.

## Clean up

Two things called scope meet here. The feature scope decides the features for one user. The [reactive scope](../delta/scopes.md) of Delta owns your effects. You create and dispose both:

::example features-delta#end

The first call of `featureSignal` for a key subscribes to the feature scope, whether or not anything observes the signal. Only disposing the feature scope ends that subscription. After that the signal keeps its last decision.

A signal belongs to its feature scope. After a change of user, create a new scope and read new signals from it: `updateContext` keeps the preferences and stored assignments of the previous user.

The scope reads no clock. In a page that stays open, call `scope.refreshTime(Date.now())` when a time window or an expiry may have passed. See [How it works](how-it-works.md).

## Server rendering

Create one feature scope for each request, with `pinned: true`, and dispose it when the response has been sent. To start a browser with the decisions of the server, pass the result of `hydrateFeatures` to `featureSignal`. See [Server](server.md).

In a component, read the signal with the Delta binding of your framework, such as [`useDeltaValue` in React](../delta/react.md). These bindings show the current decision, so call `update` on hydrated features only after the page has hydrated. The [React bindings for features](react.md) also handle parts of a page that hydrate late.

## Limits

- A feature in the browser is not an access control. Anybody can change what runs there. The server must authorize every operation.
- A signal publishes when the value or the availability changes. The `revision` and `reason` of its decision may be out of date.
- A signal changes when the feature scope notifies it. A listener that you added to the same scope earlier runs before that and still reads the old signal. Use the decision that the listener receives.
