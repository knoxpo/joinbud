# Tokens and services

Tokens name the values your application depends on, and services are tokens that also know how to build their value. Every lookup in `@joinbud/di` starts with one of them.

## When to use which

- Use `token<T>(name)` for a value that something else supplies: a value created at startup, or an interface with several implementations.
- Use an `@injectable` function for state and behaviour you write yourself: an API client, a settings store, a per-screen draft. Configuration with a sensible default is a `providedIn: 'root'` service too, so it needs no provider until you want to change it.
- Use `token<T>(name, { multi: true })` when several providers each contribute one item to a list, such as search sources or menu entries.

## Tokens

A token is a frozen object with a `name` and a type. It has no value of its own; an injector gets the value from a [provider](providers.md):

::example di-tokens#token

The `name` appears in error messages such as `Missing provider: ApiUrl` and in cycle paths. Keys are compared by identity, not by name: two calls to `token('ApiUrl')` create two different keys. Define each token once, at module level, and import it where you need it.

## Services

A service is a function marked `@injectable`, and `serviceOf(fn)` is its key: the object you list in providers and pass to `inject` and `useInject`. The function runs the first time something asks for the service, and its result is cached by the injector that owns it:

::example di-tokens#service

`providedIn` decides where the service is available without being listed:

| `providedIn`     | Where it is bound                                                       |
| ---------------- | ----------------------------------------------------------------------- |
| `'root'`         | Lazily, in each root injector. One instance per application or request. |
| `null` (default) | Nowhere. An injector must list it in `providers`.                       |

In the browser a React app needs no provider at all for `'root'` services; see [DI in React](react.md#root-services-without-a-provider).

### Per-screen services

Leave `providedIn` unset for state that belongs to one screen or feature. Each injector that lists the service in its providers gets its own instance:

::example di-tokens#scoped

A child that lists a `providedIn: 'root'` service also gets its own instance. Listing a service is how you choose its owner. See [Injector hierarchy](hierarchy.md).

## Factories

A factory is a synchronous function with no arguments. It reads its dependencies with `inject` and returns the value:

::example di-tokens#factory

The factory runs inside the injector that owns the service, not the one that asked for it, so a root service always sees root configuration. While it runs, you can also call [`onActivate` and `onDispose`](lifecycle.md) to register work and cleanup.

A factory must:

- **Return synchronously.** A factory that returns a promise throws `Service factories must be synchronous`. Load data in `onActivate`, or with a [resource](../resources/index.md).
- **Only allocate.** Create objects and signals; do not start timers, open sockets or send requests. A factory may run during a render that React throws away, and that instance is never started or cleaned up.
- **Inject during construction.** `inject` works only while the factory runs. See [Injection context](injection-context.md).

## Without the decorator

`@injectable` needs the [decorators plugin](../decorators.md). Without it, or in a library that should not need it, call `service` with the same function and options. These two declarations are the same service:

```ts
@injectable({ providedIn: 'root' })
export function createSettings() {
  return { theme: signal('light') };
}
export const Settings = serviceOf(createSettings);

// Without the plugin:
export const Settings = service(() => ({ theme: signal('light') }), {
  name: 'Settings',
  providedIn: 'root',
});
```

`@injectable` names the service after its function, without a leading `create`, so `createSettings` appears as `Settings` in errors and cycle paths. Pass `name` to choose another.

## Multi tokens

A multi token resolves to a frozen array of contributions, in the order they were registered:

::example di-tokens#multi

Every provider for a multi token must set `multi: true`, and you cannot mix single and multi providers for one key. By default, a lookup returns the contributions of the nearest injector that has any. Pass `includeParent: true` to combine contributions from all ancestors; see [Injector hierarchy](hierarchy.md#multi-tokens-across-injectors).

## Pitfalls

- **Creating tokens inside functions or components.** Each call creates a new key, so lookups miss. Keep tokens and services at module level.
- **Two tokens with the same name.** They are different keys. Error messages show the same name for both, which can be confusing.
- **Doing work in the factory.** A timer started in a factory runs before the owner activates, keeps running while it is deactivated, and never stops if React drops the instance. Use `onActivate`.
- **A root service that needs per-screen configuration.** It resolves its dependencies from the root, not from the screen. List it in the screen's providers instead.

## API reference

- [`token`](/docs/api/di/token)
- [`service`](/docs/api/di/service), [`ServiceOptions`](/docs/api/di/ServiceOptions)
- [`inject`](/docs/api/di/inject)
- [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf)
