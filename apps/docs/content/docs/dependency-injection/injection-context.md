# Injection context

`inject(key)` reads a dependency from the injector that is building the current value, so it works only while an injection context is active. This page explains where that is and how to create one yourself with `runInInjectionContext`.

## Where inject works

An injection context is active, synchronously, in three places:

| Where                                   | Lookups start at                      |
| --------------------------------------- | ------------------------------------- |
| A service factory                       | The injector that owns the service    |
| A `useFactory` provider                 | The injector that lists the provider  |
| The callback of `runInInjectionContext` | The injector or resolution you passed |

Anywhere else, including after an `await` inside one of these, `inject` throws `inject requires a synchronous injection context`.

## Helper functions

Because the context is tied to the call stack, not to a function, any helper called during construction can use `inject`. Name such helpers `inject…` so readers know they need a context:

::example di-context#helper

Use `runInInjectionContext(injector, fn)` when code outside a factory needs the same helpers: a test, a startup script or an event handler that builds something once. It runs `fn` synchronously, returns its result and restores the previous context afterwards, even if `fn` throws. Contexts nest: an inner `runInInjectionContext` wins until it returns.

`inject` inside `runInInjectionContext(injector, fn)` behaves like `injector.get`: it builds and commits what it needs at once. Pass a `Resolution` from `beginResolution()` instead to stage everything it resolves until you commit, as described in [Lifecycle](lifecycle.md#staged-resolution).

## Async code

The context ends when the synchronous part of the function ends. Read every dependency before the first `await`:

::example di-context#async

The same applies to callbacks that run later: timers, event listeners, promise handlers and `onActivate` callbacks. Inject in the factory, keep the value in a local variable and use it from the callback.

## What a context does not allow

`runInInjectionContext` provides lookups, not ownership. Lifecycle hooks need a service being built, so `onActivate` and `onDispose` throw `onActivate requires a service factory` (or `onDispose requires…`) inside it. To own work, put it in a service and resolve the service.

## Pitfalls

- **Injecting lazily.** Calling `inject` from a method of a service, after construction, throws. Inject in the factory and close over the value.
- **Injecting after `await`.** The context has ended. Capture first, then await.
- **Using `runInInjectionContext` as a service locator.** It is meant for edges such as tests and startup code. Inside the app, prefer services that declare their dependencies with `inject`.
- **A disposed injector.** `runInInjectionContext` throws `Injector has been disposed`.

## API reference

- [`inject`](/docs/api/di/inject), [`LookupOptions`](/docs/api/di/LookupOptions)
- [`runInInjectionContext`](/docs/api/di/runInInjectionContext)
- [`Resolution`](/docs/api/di/Resolution)
