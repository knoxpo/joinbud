# Injector hierarchy

Injectors form a tree: a lookup starts at one injector and walks toward the root, and the injector that holds the provider owns the instance. This page explains how to shape that tree and predict which instance you get.

## When to add a child injector

Create a root with `createInjector` once per application, or once per server request. Add a child with `injector.createChild({ providers })` for each part of the app that needs its own instances and its own lifetime:

- a screen or editor that can be open more than once;
- a route, which the [router](../routing/index.md) gives its own injector;
- a dialog, wizard or feature that should clean up when it closes.

In React, each `withProviders` component or `InjectionProvider` creates a child of the nearest enclosing one. See [DI in React](react.md).

## Parents and children

A child sees everything its parent provides, and can add or shadow providers of its own:

::example di-hierarchy#children

Each editor lists `EditorDraft`, so each gets its own. Neither lists `ApiClient`, so the lookup walks up to the root, where `providedIn: 'root'` binds it once for both.

## Resolution order

`injector.get(key)` and `inject(key)` follow the same steps:

```mermaid
flowchart TD
  Start[get key] --> Skip{skipSelf?}
  Skip -- yes --> Up[move to parent]
  Skip -- no --> Here
  Up --> Here{provider here?}
  Here -- yes --> Use[build or reuse here]
  Here -- no --> Root{root and providedIn root?}
  Root -- yes --> Use
  Root -- no --> Self{self?}
  Self -- yes --> Miss{optional?}
  Self -- no --> Parent{has parent?}
  Parent -- yes --> Up
  Parent -- no --> Miss
  Miss -- yes --> None[return undefined]
  Miss -- no --> Fail[throw Missing provider]
```

1. Start at the requesting injector, or at its parent with `skipSelf`.
2. If this injector lists a provider for the key, it is the owner. Stop.
3. If this injector is a root and the key is a `providedIn: 'root'` service, the root binds it and becomes the owner. Stop.
4. Otherwise move to the parent and repeat. With `self`, stop after the first injector.
5. If no injector matches, throw `Missing provider: <name>` with how to fix it (in React development builds, also the component that asked), or return `undefined` with `optional`.

The owner then returns its cached instance, or runs the factory once and caches the result.

## Where an instance lives

The owner is the injector that matched, not the one that asked. That has three consequences:

- **Sharing.** Every descendant that reaches the same owner gets the same instance.
- **Dependencies resolve from the owner.** A factory runs inside its owner, so its own `inject` calls start there. A root service never sees a child's providers:

::example di-hierarchy#owner

- **Lifetime follows the owner.** An instance lives until its owner is disposed, however short-lived the injector that first asked for it. A screen that reads a root service does not keep it alive or end it.

Each root binds `providedIn: 'root'` services separately, so two applications, or two server requests, never share instances.

## Lookup options

`get` and `inject` accept options that change where the search starts and how a miss is reported:

::example di-hierarchy#lookup

| Option                | Effect                                                                 |
| --------------------- | ---------------------------------------------------------------------- |
| `optional: true`      | Return `undefined` instead of throwing when nothing provides the key   |
| `self: true`          | Look only in the requesting injector                                   |
| `skipSelf: true`      | Start at the parent                                                    |
| `includeParent: true` | For multi tokens, combine contributions from all ancestors, root first |

`self` and `skipSelf` cannot be combined. `optional` only covers a missing provider: an error thrown by a factory still propagates.

## Multi tokens across injectors

A multi token returns the contributions of the nearest injector that has any. `includeParent: true` adds every ancestor's contributions in front:

::example di-hierarchy#multi

The combined array is frozen and cached, so repeated lookups return the same array.

## Disposing a subtree

`dispose()` on an injector disposes its children first, newest first, then its own services. After that, every lookup through it or through a descendant throws `Injector has been disposed`. The order is covered in [Lifecycle](lifecycle.md#disposal-order).

A child that has never been activated, and has never committed a service of its own, is not yet attached to its parent. If nothing references it, it is simply garbage collected. This is what lets React create an `InjectionProvider`'s injector during a render it may throw away.

## Pitfalls

- **Expecting a root service to pick up a child's configuration.** It resolves from the root. List the service in the child to get a child-owned instance.
- **One injector for all server requests.** Root services would then be shared between users. Create a root per request; see [Server rendering](../rendering/index.md).
- **Using `skipSelf` in a root.** There is no parent, so the lookup misses.
- **Holding a child after its parent is disposed.** It throws on every lookup. Create a new child from a live parent.

## API reference

- [`createInjector`](/docs/api/di/createInjector), [`Injector`](/docs/api/di/Injector)
- [`LookupOptions`](/docs/api/di/LookupOptions), [`Resolver`](/docs/api/di/Resolver)
- [`inject`](/docs/api/di/inject)
