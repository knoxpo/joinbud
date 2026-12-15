# Testing

Services are plain TypeScript resolved from an injector, so a test creates its own root, provides fakes where needed and drives the lifecycle by hand. No test framework integration or global setup is required.

## When to use which technique

- **A fake for a whole service:** provide a replacement value for its key in a fresh root.
- **A change to shared configuration:** reuse your application's providers and replace one with `override(...)`.
- **Work that starts and stops:** call `activate()`, `deactivate()` and `dispose()` yourself and check what happened in between.
- **A helper that calls `inject`:** run it with `runInInjectionContext`.

## Replacing a service

An injector checks its own providers before it binds a `providedIn: 'root'` service. Provide a fake under the service's key, and every service that injects it gets the fake:

::example di-testing#fake

The real factory never runs. The fake is a `useValue`, so the injector does not dispose it. TypeScript checks that the fake matches the service's type.

## Replacing one provider in a shared list

When the test starts from the same providers as the application, a second provider for the same key throws `Duplicate provider`. Wrap the replacement in `override(...)` so the intent is explicit:

::example di-testing#override

The replacement must come after the provider it replaces. Declare the shared array `as const` so the spread keeps its types; see [Providers](providers.md#overriding). The same pattern appears in the overview's injector example:

::example injector#testing

## Driving the lifecycle

A fresh root is inactive, so a service's `onActivate` work does not start until you say so. That lets you inspect a service before, during and after its work:

::example di-testing#lifecycle

Create one root per test and dispose it in `afterEach`. Disposal stops every activation, runs every `onDispose` and makes later lookups throw, so a test that leaks a reference fails loudly instead of sharing state with the next test.

To test the same steps a React screen goes through, including a resolution that is never committed, use `beginResolution()`, `commit()` and `discard()` directly. [DI in React](react.md) shows the sequence.

## Testing helpers that inject

`runInInjectionContext(injector, fn)` runs `fn` as if it were a factory, so helpers that call `inject` work in a test. See [Injection context](injection-context.md).

## Pitfalls

- **Sharing a root between tests.** `providedIn: 'root'` services are cached per root, so state leaks from one test to the next.
- **Forgetting `activate()`.** Without it, `onActivate` never runs and the test checks a service that is not doing its work.
- **Forgetting `dispose()`.** Timers and subscriptions started on activation keep the test process alive.
- **Overriding a multi contribution.** `override` only replaces single providers. Build the contribution list for the test instead.

## API reference

- [`override`](/docs/api/di/override), [`Provider`](/docs/api/di/Provider)
- [`createInjector`](/docs/api/di/createInjector), [`Injector`](/docs/api/di/Injector)
- [`runInInjectionContext`](/docs/api/di/runInInjectionContext)
