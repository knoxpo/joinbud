# Dependency injection

`@joinbud/di` organizes application state and behavior into services with explicit owners. An injector constructs services on demand, caches them, and controls when they start and stop external work. Injectors nest, so an application, a feature, a route or a server request can each have their own instances while sharing the ones above them.

## Why use it

Most apps have two kinds of state. Some is shared by everything: configuration, the API client, the signed-in user. Some belongs to one screen: an editor's unsaved draft, a wizard's current step. When a second editor opens, it needs its own draft but the same API client.

Dependency injection gives each piece of state an owner. You describe _what_ a service needs, and an injector decides _which instance_ each part of the app gets, when it starts its work and when it is cleaned up. It also makes testing simple: swap the API URL or the whole API client without touching the code that uses it.

## Tokens and services

A dependency is identified by a key. There are two kinds:

- `token<T>(name)` names a value you provide yourself, such as configuration.
- `service(factory, options)` names a value and also knows how to build it. The factory runs the first time something asks for the service.

::example injector#define

`providedIn: 'root'` makes one instance available to the whole application without listing it anywhere. The `name` appears in error messages and dependency paths.

Keys are compared by identity, so define each token or service once, at module level, and import it where you need it.

## Using a service

A service is plain TypeScript, so the same service works in React and without it. Here is a todo list for one screen:

::example feature#service

In React, a screen with its own instance lists the service in an `InjectionProvider`. Components below it resolve the service with `useInject`, and read its signals with the [signal hooks](signals.md#using-signals-in-react). Without React, an injector you create owns the instance:

::tabs React=feature#components | Without React=feature#headless

Each mounted `TodoScreen` gets its own `TodoList`. `useInject` never subscribes a component to anything; only the signals you read through hooks do. See [React](react.md) for the details of providers in React.

## Starting and stopping work

A factory should only create objects. Work that has effects outside the service, such as subscriptions, timers and requests, goes in lifecycle hooks:

::example injector#lifecycle

- `onActivate(start)` runs when the owning injector becomes active. It may return a cleanup, which runs on deactivation.
- `onDispose(cleanup)` runs once, when the owner is disposed.

This is what lets Joinbud work with React's concurrent rendering. A render that React throws away can resolve services, but it never starts their work.

## Providers

An injector's `providers` list accepts these forms:

| Form                                        | Meaning                                           |
| ------------------------------------------- | ------------------------------------------------- |
| `{ provide: key, useValue: value }`         | A borrowed value. The injector never disposes it. |
| `{ provide: key, useFactory: () => value }` | A value built and cached by this injector         |
| `{ provide: key, useExisting: otherKey }`   | An alias for another binding                      |
| `someService`                               | Provide a service descriptor in this injector     |

Add `multi: true` to contribute to a multi token. Registering a second single provider for the same key is an error unless you wrap it in `override(...)`, which makes replacements visible in code review.

## Creating injectors

Outside React, or when you create an application or request root yourself, use injectors directly. `createInjector({ providers })` creates a root. `injector.createChild({ providers })` creates a child that inherits from its parent and can provide its own instances:

::example injector#injectors

Lookup starts at the requesting injector and walks toward the root. A factory runs in the injector that registered it, so the shared `Api` resolves `ApiUrl` from the root.

`get(key)` resolves a value and throws if nothing provides it. `inject(key)` does the same from inside a factory or `runInInjectionContext(injector, fn)`. Both accept lookup options:

| Option                | Effect                                                                 |
| --------------------- | ---------------------------------------------------------------------- |
| `optional: true`      | Return `undefined` instead of throwing when nothing provides the key   |
| `self: true`          | Look only in the requesting injector                                   |
| `skipSelf: true`      | Start at the parent                                                    |
| `includeParent: true` | For multi tokens, combine contributions from all ancestors, root first |

`self` and `skipSelf` cannot be combined.

## Injector lifecycle

An injector starts inactive. `activate()` starts its committed services; `deactivate()` stops their external work but keeps the instances, so a later `activate()` resumes them; `dispose()` disposes children first, then its own services in reverse order of construction. Disposal is final and safe to repeat.

Every factory gets its own reactive scope, so signal effects created during construction also wait for activation.

## Testing

Registering a second provider for the same key is an error, unless you wrap it in `override(...)`. That keeps replacements visible in code review:

::example injector#testing

`runInInjectionContext(injector, fn)` runs `fn` as if it were a factory, so `inject` works inside it.

## Staged resolution

Renderers like React may start a render and then abandon it. Joinbud supports this by separating resolution from publication:

1. `injector.beginResolution()` returns a `Resolution`. Its `get` constructs candidates without starting any of their work, even when the provider lives in an ancestor that is already active.
2. `commit()` publishes the candidates, dependencies first, and activates them if their owner is active.
3. `discard()` drops them. Discarded candidates are never activated.

A plain `injector.get(key)` follows the same protocol and commits before returning. `construct(key)` creates a fresh instance owned by the requesting injector, with the same lifecycle. The [React adapter](react.md) uses staged resolution so that a render React throws away can never start network requests or subscriptions.

## Guidelines

- Keep factories pure and synchronous. Do network and timer work in `onActivate`.
- Call `inject` only during construction. Store what you need on the service instead of injecting later.
- Use `providedIn: 'root'` for application-wide services and explicit providers for per-feature or per-route instances.
- Give each server request its own root injector. See [Server rendering](server-rendering.md).

## API reference

- [`createInjector`](/docs/api/di/createInjector), [`Injector`](/docs/api/di/Injector), [`Resolution`](/docs/api/di/Resolution)
- [`token`](/docs/api/di/token), [`service`](/docs/api/di/service), [`ServiceOptions`](/docs/api/di/ServiceOptions)
- [`inject`](/docs/api/di/inject), [`runInInjectionContext`](/docs/api/di/runInInjectionContext), [`LookupOptions`](/docs/api/di/LookupOptions)
- [`onActivate`](/docs/api/di/onActivate), [`onDispose`](/docs/api/di/onDispose)
- [`override`](/docs/api/di/override), [`Provider`](/docs/api/di/Provider), [`ProviderDefinition`](/docs/api/di/ProviderDefinition)
