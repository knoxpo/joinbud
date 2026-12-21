# Providers

A provider tells an injector how to produce the value for a key: use a value, call a factory, alias another key or build a service. You list providers when you create an injector, and the list is fixed from then on.

## When to use providers

You need a provider whenever a key has no default binding:

- every `token`, since a token cannot build itself;
- a service without `providedIn` (`@injectable()`), to choose which injector owns it;
- a `providedIn: 'root'` service that a child should own separately, or that a test should replace.

A `providedIn: 'root'` service needs no provider for its default, shared instance.

Provider lists go in `createInjector({ providers })`, `injector.createChild({ providers })`, `<InjectionProvider providers={…}>` and [`withProviders(providers, Component)`](react.md#providers-on-a-component).

## Provider kinds

An injector's `providers` array accepts four forms:

::example di-providers#kinds

| Form                                        | Meaning                                                   | Disposed by the injector |
| ------------------------------------------- | --------------------------------------------------------- | ------------------------ |
| `{ provide: key, useValue: value }`         | A value you created. The injector borrows it.             | No                       |
| `{ provide: key, useFactory: () => value }` | A value built on first use and cached by this injector.   | Yes, through `onDispose` |
| `{ provide: key, useExisting: otherKey }`   | An alias. Resolves `otherKey` and returns the same value. | Through the target       |
| `someService`                               | The service's own factory, owned by this injector.        | Yes, through `onDispose` |

Each object provider must use exactly one of `useValue`, `useFactory` and `useExisting`. TypeScript checks that the value, factory result or alias target matches the token's type, as long as you pass the array directly. An array you have widened to `Provider[]` has lost those types.

## Factory providers

A `useFactory` function behaves like a service factory. It runs inside the injector that lists it, can call `inject`, and can register `onActivate` and `onDispose`:

::example di-providers#factory

Because the injector built the value, it owns the cleanup. A `useValue` is different: the injector never calls anything on it, even if it has a `dispose` method. Whoever created the value cleans it up.

## Aliases

`useExisting` resolves the target key **from the injector that lists the alias**, then walks up from there. The alias and the target return the same instance with the same lifecycle. An alias in the root cannot see a target that only a child provides; the lookup fails with `Missing provider`.

## Multi providers

Add `multi: true` to contribute one item to a [multi token](tokens-and-services.md#multi-tokens). Each injector collects its own contributions in registration order and returns them as one frozen array. `useValue`, `useFactory` and `useExisting` can all contribute, and a `useFactory` contribution can inject and register lifecycle hooks.

## Overriding

Listing a second single provider for the same key throws `Duplicate provider`. That catches accidental double registration. When you do mean to replace a provider, for example when you reuse a shared providers array, wrap the replacement in `override(...)`. When the list is written inline in `createInjector`, the compiler, `joinbud check` and the editor report the same mistake as `JB-DI-003` before the code runs, and a single/multi mix as `JB-DI-004`:

::example di-providers#override

The replacement must come after the provider it replaces, in the same `providers` array. It is type-checked like any other provider. You cannot override a contribution to a multi token; add or leave out contributions instead.

To provide a different value in a child, you do not need `override`: a child's provider shadows its parent's. See [Injector hierarchy](hierarchy.md).

## Keys that are never provided

[`joinbud check`](../cli/check.md) and the [editor](../editors/index.md) report `JB-DI-005` for an explicit service or token that some code injects, with `inject`, `useInject` or `injector.get`, but no provider list in the app mentions. The check follows imports, re-exports, spread arrays and `serviceOf`. It never reports a `providedIn: 'root'` service, and it stays silent when a provider list is built at run time, because it cannot prove what such a list contains.

## Pitfalls

- **Spreading a shared array.** `[...shared, override(...)]` type-checks only if `shared` is a tuple. Declare it `as const`, as in the example above.
- **Expecting cleanup of a `useValue`.** The injector borrows it. Wrap it in `useFactory` with `onDispose` if the injector should close it.
- **Changing providers later.** Provider lists are read once. To change configuration, create a new injector; in React, remount the `InjectionProvider` with a new `key`.
- **Aliasing across levels.** An alias resolves from where it is listed, not from where it was requested.

## API reference

- [`Provider`](/docs/api/di/Provider), [`ProviderDefinition`](/docs/api/di/ProviderDefinition)
- [`override`](/docs/api/di/override)
- [`InjectorOptions`](/docs/api/di/InjectorOptions), [`createInjector`](/docs/api/di/createInjector)

## Cycles

Two services whose factories inject each other on every call can never be built: resolving either throws `Injection cycle`. `joinbud check`, `joinbud build` and the editor report such a cycle across the whole project as `JB-DI-006`, at the `inject` call that closes it. Only injections a factory always makes count. One inside a nested function, a branch, a loop or a `try`, or one with options such as `{ optional: true }`, is left to run time, and so is a cycle in which any service is registered with `provide:` somewhere, since that registration can replace its factory. Break a real cycle by injecting one side lazily, inside a function that runs later, or by providing it with `useValue` or `useFactory`.
