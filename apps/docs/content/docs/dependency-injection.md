# Dependency injection

`@joinbud/di` organizes application state and behavior into services with explicit owners. An injector constructs services on demand, caches them, and controls when they start and stop external work. Injectors nest, so an application, a feature, a route or a server request can each have their own instances while sharing the ones above them.

## Tokens and services

A dependency is identified by a key object. There are two kinds:

- `token<T>(name)` creates a key for a value you provide yourself, such as configuration. `token<T>(name, { multi: true })` creates a key for an ordered collection of contributions.
- `service(factory, options)` defines a service: a key that also knows how to construct its value. The factory does not run until something asks for the service.

```ts
import { inject, service, token } from '@joinbud/di';
import { signal } from '@joinbud/signals';

const currency = token<string>('Currency');
const cart = service(() => ({ currency: inject(currency), items: signal(0) }), {
  name: 'Cart',
  providedIn: 'root',
});
```

The `name` appears in error messages and dependency paths. `providedIn: 'root'` makes the service available in every application or request root without listing it. With `providedIn: null`, a service must be listed in some injector's `providers`, which is how you give a feature its own instance.

Keys are compared by identity, so define each token or service once at module level and import it where needed.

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

`createInjector({ providers })` creates an application or request root. `injector.createChild({ providers })` creates a child that inherits from its parent and can provide its own instances. Lookup starts at the requesting injector and walks toward the root. A selected factory runs with the injector that registered it.

`get(key)` resolves a value and throws if nothing provides it. `inject(key)` does the same from inside a factory or `runInInjectionContext(injector, fn)`. Both accept lookup options:

| Option                | Effect                                                                 |
| --------------------- | ---------------------------------------------------------------------- |
| `optional: true`      | Return `undefined` instead of throwing when nothing provides the key   |
| `self: true`          | Look only in the requesting injector                                   |
| `skipSelf: true`      | Start at the parent                                                    |
| `includeParent: true` | For multi tokens, combine contributions from all ancestors, root first |

`self` and `skipSelf` cannot be combined.

## Service lifecycle

A factory should only allocate. Capture dependencies with `inject` while the factory runs, and register external work with lifecycle hooks:

- `onActivate(start)` registers work that starts when the owning injector is active. It may return a cleanup that runs on deactivation.
- `onDispose(cleanup)` registers final cleanup.

Every factory gets its own reactive scope, so signal effects created during construction also wait for activation.

An injector starts inactive. `activate()` starts committed services; `deactivate()` stops their external work but keeps the instances, so a later `activate()` resumes them; `dispose()` disposes children first, then its own services in reverse order of construction. Disposal is final and safe to repeat, and cleanup continues past individual failures before reporting them together.

## Staged resolution

Renderers like React may start a render and then abandon it. Joinbud supports this by separating resolution from publication:

1. `injector.beginResolution()` returns a `Resolution`. Its `get` constructs candidates without starting any of their work, even when the provider lives in an ancestor that is already active.
2. `commit()` publishes the candidates, dependencies first, and activates them if their owner is active.
3. `discard()` drops them. Discarded candidates are never activated.

A plain `injector.get(key)` follows the same protocol and commits before returning. `construct(key)` creates a fresh instance owned by the requesting injector, with the same lifecycle. The [React adapter](react.md) uses staged resolution so that a render React throws away can never start network requests or subscriptions.

## Example

Two editors share a lazily built configuration from the root while each owns its own invoice service. Nothing starts until the first editor's resolution is committed and its injector activated:

::example injector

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
