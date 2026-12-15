# Testing stores

Stores are plain TypeScript objects, so a test creates a fresh one, calls its actions and reads its state without any rendering or global setup. When a store lives in a service, the test creates its own injector, provides fakes and drives the lifecycle by hand.

## When to use which technique

- **The store's logic**: create the store, or the function that builds it, and call its actions directly.
- **A store inside a service with dependencies**: create a fresh root injector with fakes for those dependencies.
- **Work started in `onActivate`**, such as saving or tracking: call `activate()` yourself and check what happened.
- **Re-render behaviour**: subscribe to a selection and count its notifications.

## Testing the logic

Keep the store and its actions in one function, and the test can create as many independent copies as it needs:

::example state-store-testing#unit

Because each call returns a new store, tests never share state. The same function can be the body of a service factory.

## Testing a store service

Provide a fake for each dependency in a fresh root injector. Nothing in `onActivate` runs until you activate the root, so you can check the state before and after:

::example state-store-testing#fake

Dispose the root after each test. Disposal stops every activation and makes later lookups throw, so a test that leaks a reference fails loudly. [Testing](../dependency-injection/testing.md) in the dependency injection section covers `override` and more techniques.

## Counting notifications

To check that a change does not wake up readers it should not, subscribe to the selection and record each call:

::example state-store-testing#notifications

The listener runs only for changes after you subscribe, so an empty record means nothing was notified. This is the same check a component makes before it re-renders.

## How it relates to the other pieces

- Selections are [computed signals](../signals/computed.md), and `subscribe` works the same on every signal.
- For stores that read [resources](resource.md), fake the HTTP client as shown in [HTTP as a service](http-services.md#faking-the-client-in-tests).

## Pitfalls

- **A store exported from a module.** Every test then shares one instance. Build stores in functions or services.
- **Forgetting `activate()`.** `onActivate` work never runs, so the test checks a service that is not doing its job.
- **Forgetting to stop subscriptions.** Call the function `subscribe` returns, or dispose the injector that owns the work.

## API reference

- [`store`](/docs/api/store/store), [`Store`](/docs/api/store/Store)
- [`createInjector`](/docs/api/di/createInjector), [`override`](/docs/api/di/override)
- [`ReadonlySignal`](/docs/api/signals/ReadonlySignal)
