# Dependency injection

`@joinbud/di` gives each piece of application state an owner, which decides who shares it, when it starts its work and when it is cleaned up. You describe what a service needs. An injector builds it on demand, caches it and starts and stops its external work. Injectors nest, so an application, a screen, a route or a server request can each have their own instances while sharing the ones above them.

## The problem it solves

Most apps have two kinds of state. Some is shared by everything: configuration, the API client, the signed-in user. Some belongs to one screen: an editor's unsaved draft, a wizard's current step. When a second editor opens, it needs its own draft but the same API client.

Without a plan, shared state ends up in module globals, which leak between server requests and are hard to replace in tests. Per-screen state ends up in components, where it is tied to rendering and hard to use outside React. Timers and subscriptions start whenever the code happens to run.

Dependency injection answers three questions for every piece of state:

- **Who gets which instance?** Each screen gets its own draft; every screen gets the same API client.
- **When does its work start and stop?** Only while its owner is active, never during a render React throws away.
- **How do you swap it?** Provide a different value in a test, without touching the code that uses it.

## The mental model

Four ideas build on each other:

| Idea         | What it is                                                                          | Created with                         |
| ------------ | ----------------------------------------------------------------------------------- | ------------------------------------ |
| **Token**    | A key that names a value and its type. A service is a token that can build itself.  | `token`, `service`                   |
| **Provider** | A rule that tells an injector how to produce the value for a key.                   | an entry in `providers`              |
| **Injector** | A container that looks up providers, builds values and caches them.                 | `createInjector`, `createChild`      |
| **Owner**    | The injector that registered the provider. It holds the instance and its lifecycle. | the injector where the binding lives |

A request for a key starts at one injector and walks up toward the root until it finds a provider. The injector that holds that provider is the owner: it runs the factory, caches the instance and later starts, stops and disposes it.

Here is an API URL token and a shared API client service:

::example injector#define

A service is plain TypeScript, so the same service works in React and without it. Here is a todo list for one screen:

::example feature#service

In React, a screen that lists the service in an `InjectionProvider` gets its own instance, and components below it resolve it with `useInject`. Without React, an injector you create owns the instance:

::tabs React=feature#components | Without React=feature#headless

Each mounted `TodoScreen` gets its own `TodoList`. `useInject` never subscribes a component to anything; only the signals you read through hooks do. See [Signals](../signals/index.md) for those hooks.

## A typical hierarchy

An application usually has one root injector and a child injector per screen, route or feature. Shared services live in the root. Per-screen services live in the child that lists them.

```mermaid
flowchart TD
  Root[App root injector] --> A[Editor A injector]
  Root --> B[Editor B injector]
  Root --- Shared[(ApiUrl and Api)]
  A --- DraftA[(InvoiceDraft for A)]
  B --- DraftB[(InvoiceDraft for B)]
```

When Editor A asks for `InvoiceDraft`, it finds the provider in its own injector. When it asks for `Api`, it finds nothing locally and walks up to the root, so both editors share one client. [Injector hierarchy](hierarchy.md) covers lookup in detail.

## Lifecycles at a glance

A factory only builds objects. Work with effects outside the service, such as timers, subscriptions and requests, goes in lifecycle hooks:

::example injector#lifecycle

- An injector starts **inactive**. `activate()` starts the work of its services, `deactivate()` pauses it and `dispose()` ends it for good.
- `onActivate(start)` runs each time the owner activates. Its returned cleanup runs when the owner deactivates.
- `onDispose(cleanup)` runs once, when the owner is disposed.

Resolution is separate from activation. A service can be built without starting anything, which is what makes a render React abandons harmless. [Lifecycle](lifecycle.md) explains the stages and their order, and [DI in React](react.md) shows how they line up with mounting and unmounting.

## Pages in this section

- [Tokens and services](tokens-and-services.md): naming values with `token`, building them with `service`, and `providedIn`.
- [Providers](providers.md): values, factories, aliases, multi tokens and `override`.
- [Injector hierarchy](hierarchy.md): parents and children, where an instance lives, lookup options.
- [Lifecycle](lifecycle.md): `onActivate`, `onDispose`, staged resolution and disposal order.
- [Injection context](injection-context.md): where `inject` works, and `runInInjectionContext`.
- [DI in React](react.md): `InjectionProvider`, `useInject` and component versus service lifecycles.
- [Testing](testing.md): fakes, `override` and driving lifecycles by hand.

## Guidelines

- Keep factories pure and synchronous. Do network and timer work in `onActivate`.
- Call `inject` only during construction. Store what you need on the service instead of injecting later.
- Use `providedIn: 'root'` for application-wide services and explicit providers for per-screen or per-route instances.
- Give each server request its own root injector. See [Server rendering](../server-rendering.md).

## API reference

- [`createInjector`](/docs/api/di/createInjector), [`Injector`](/docs/api/di/Injector), [`InjectorOptions`](/docs/api/di/InjectorOptions)
- [`token`](/docs/api/di/token), [`service`](/docs/api/di/service), [`ServiceOptions`](/docs/api/di/ServiceOptions)
- [`inject`](/docs/api/di/inject), [`runInInjectionContext`](/docs/api/di/runInInjectionContext)
- [`onActivate`](/docs/api/di/onActivate), [`onDispose`](/docs/api/di/onDispose)
- [`override`](/docs/api/di/override), [`Provider`](/docs/api/di/Provider)
