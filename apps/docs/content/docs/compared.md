# Comparison

This page builds one small app four ways: with plain React, with [Zustand](https://zustand.docs.pmnd.rs/), with [Preact Signals](https://preactjs.com/guide/v10/signals/) and with Joinbud. Comparing them is the quickest way to see what Joinbud changes and what it keeps.

The app is a cart. A badge shows the number of items, a second component shows the total, and a button adds an item. The three components share one cart, and the count and total are derived from its items.

All four versions render the same HTML, and CI renders each one on every change.

## See it live

The playground runs the same scenarios on the real libraries. Each box is a component; it flashes and counts every time React re-renders it. Pick a scenario, interact with it, and compare Joinbud with each library side by side.

::playground

## Plain React

React has no shared state of its own, so the cart lives in `useState` inside a provider component, and context passes it down.

::example cart-react#state

Components read the whole cart from context and derive what they need while rendering.

::example cart-react#components

This works well for small apps. Two costs show up as the app grows:

- **Re-renders.** Every component that reads the context re-renders on any cart change, even when its own value is the same. Avoiding that means splitting contexts or adding memoization.
- **Hand-written stability.** The provider has to memoize its callback and its context value, or every consumer re-renders whenever the provider does.

## Zustand

Zustand moves the cart out of React into a store. Components select the slice they need, so a component re-renders only when its selected value changes.

::example cart-zustand#state

::example cart-zustand#components

Components stay short and there's no provider. The trade-off is that the store is a module-level singleton:

- **One cart per module.** Server rendering needs a separate cart per request, and tests usually want a fresh one. For that, Zustand recommends `createStore` with your own React context, which brings back a provider.
- **Selectors rerun.** Derived values are selector functions, and they run again after every store change.

## Preact Signals

Preact Signals keeps the cart in signals, and the count and total become cached `computed` values. It's the closest of the three to Joinbud's state model.

::example cart-preact#state

React components subscribe to the signals they read. This version uses a small `useSyncExternalStore` hook; in an app you would use `@preact/signals-react`, which does the same with `useSignals()` or a Babel transform.

::example cart-preact#components

Updates are as precise as Joinbud's. The gaps are in what surrounds the signals:

- **One cart per module.** Like the Zustand store, the signals are module singletons. A separate cart per request or per test means writing your own factory and React context.
- **State only.** There's no dependency injection, forms, router or server rendering. You assemble those from other libraries and wire their lifetimes together yourself.

## Joinbud

Joinbud splits the job into two parts. [Signals](signals/index.md) hold the data and derive values from it, and a [service](dependency-injection/index.md) owns one cart's signals.

::example cart-joinbud#state

Components get the service with `useInject` and subscribe to exactly the signal they display. The same cart also works without React, from a test, a route resolver or a server handler:

::tabs React=cart-joinbud#components | Without React=cart-joinbud#outside-react

Compared with the other three versions:

- **Fine-grained updates.** `CartBadge` subscribes to `count`, so a change that leaves the count the same, such as a new price, doesn't re-render it. Nothing needs to be memoized by hand.
- **Cached derived values.** `count` and `total` recalculate only when `items` changes, not on every read or every store update.
- **A cart per injector.** The service is created by the injector that owns it. One app gets one cart, each server request gets its own cart, and each test gets a fresh one, with no extra wiring. See [Server rendering](rendering/index.md).
- **Usable outside React.** The cart is plain TypeScript, so you can test it or drive it without rendering anything, as the Without React tab shows.

## At a glance

|                                     | Plain React                    | Zustand                                 | Preact Signals                  | Joinbud                         |
| ----------------------------------- | ------------------------------ | --------------------------------------- | ------------------------------- | ------------------------------- |
| Where state lives                   | A component, shared by context | A module-level store                    | Module-level signals            | A service, owned by an injector |
| What re-renders                     | Every context consumer         | Components whose selected value changed | Components whose signal changed | Components whose signal changed |
| Derived values                      | Recomputed during render       | Selectors, rerun on each change         | Cached computed signals         | Cached computed signals         |
| A separate cart per request or test | A new provider                 | `createStore` plus your own context     | Your own factory and context    | Automatic, one per injector     |
| Usable without React                | No                             | Yes                                     | Yes                             | Yes                             |
| Services, forms and routing         | No                             | No                                      | No                              | Yes                             |

## When to use which

- Plain React is enough when state is local to a few components.
- Zustand suits client-only apps that want a small global store.
- Preact Signals suits apps that want fine-grained updates and will bring their own structure for everything else.
- Joinbud fits apps that also need server rendering, per-request or per-screen state, typed forms, routing with data loading, or services you test without rendering.

Next: [Signals](signals/index.md) explains the reactive model, and [Dependency injection](dependency-injection/index.md) explains services and injectors.
