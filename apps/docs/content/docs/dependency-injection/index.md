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
| **Token**    | A key that names a value and its type. A service is a token that can build itself.  | `token`; services with `@injectable` |
| **Provider** | A rule that tells an injector how to produce the value for a key.                   | an entry in `providers`              |
| **Injector** | A container that looks up providers, builds values and caches them.                 | `createInjector`, `createChild`      |
| **Owner**    | The injector that registered the provider. It holds the instance and its lifecycle. | the injector where the binding lives |

A request for a key starts at one injector and walks up toward the root until it finds a provider. The injector that holds that provider is the owner: it runs the factory, caches the instance and later starts, stops and disposes it.

A service is a function marked `@injectable`. The injector calls it once per owner and caches what it returns; `serviceOf` gives you the key to ask for it with. With `providedIn: 'root'` a service is shared by the whole application and needs no provider anywhere, which also makes it the natural home for configuration with a default:

::example injector#define

Decorators on functions need the [decorators plugin](../decorators.md) in your Vite or Bun config. Without it, write the same service with [`service(factory, options)`](tokens-and-services.md#without-the-decorator); the two are interchangeable.

A service is plain TypeScript, so the same service works in React and without it. Here is a todo list for one screen. Without `providedIn`, each screen that lists it gets its own:

::example feature#service

In React, `withProviders` gives a component its own injector, and every component it renders resolves the service with `useInject`. Root services need no provider at all in the browser. Without React, an injector you create owns the instance:

::tabs React=feature#components | Without React=feature#headless

Each mounted `TodoScreen` gets its own `TodoList`. `useInject` never subscribes a component to anything; only the signals you read through hooks do. See [Signals](../signals/index.md) for those hooks.

## A typical hierarchy

An application has one root injector and a child injector per screen, route or feature. Shared services live in the root, which in the browser exists without you creating it. Per-screen services live in the child that lists them: a `withProviders` component, an `InjectionProvider` or a `createChild` call.

```layers An application with two editors open
# Editor components | Ask for a service with useInject
# Editor A injector, Editor B injector | One for each mounted editor, disposed when it closes
- [InvoiceDraft](tokens-and-services.md): Listed in the providers of each editor, so each has its own draft
# * App root injector | One for the application
- [Api](tokens-and-services.md): A root service, so both editors share one client
- [ApiUrl](providers.md): Configuration that the root service reads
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
- [DI in React](react.md): `withProviders`, `InjectionProvider`, `useInject`, root services without a provider, and component versus service lifecycles.
- [Testing](testing.md): fakes, `override` and driving lifecycles by hand.
- [Decorators](../decorators.md): `@injectable` and `serviceOf`, to write a service as a decorated function.

## Guidelines

- Write services as `@injectable` functions and export their `serviceOf` key next to them.
- Keep factories pure and synchronous. Do network and timer work in `onActivate`.
- Call `inject` only during construction. Store what you need on the service instead of injecting later.
- Use `providedIn: 'root'` for application-wide services and configuration defaults; they need no provider. Use explicit providers, usually `withProviders`, for per-screen or per-route instances.
- Give each server request its own root injector. See [Server rendering](../rendering/index.md).

## API reference

- [`createInjector`](/docs/api/di/createInjector), [`Injector`](/docs/api/di/Injector), [`InjectorOptions`](/docs/api/di/InjectorOptions)
- [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf), [`token`](/docs/api/di/token), [`service`](/docs/api/di/service), [`ServiceOptions`](/docs/api/di/ServiceOptions)
- [`inject`](/docs/api/di/inject), [`runInInjectionContext`](/docs/api/di/runInInjectionContext)
- [`onActivate`](/docs/api/di/onActivate), [`onDispose`](/docs/api/di/onDispose)
- [`override`](/docs/api/di/override), [`Provider`](/docs/api/di/Provider)
