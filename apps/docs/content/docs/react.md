# React

`@joinbud/react` connects signals and injectors to React components. Its rules are explicit: resolving a service never subscribes a component to anything, and a component re-renders only for the signals it reads through a hook. Services resolved during a render that React abandons never start their external work.

## Providing an injector

Most apps need less than this section describes. In the browser, `providedIn: 'root'` services need no provider at all, and `withProviders` gives a component its own injector:

```tsx
import { withProviders } from '@joinbud/react';

export const InvoiceEditor = withProviders([InvoiceDraft], function InvoiceEditor() {
  return <InvoiceForm />; // InvoiceForm and everything below share this editor's draft
});
```

`withProviders` is built on `InjectionProvider`, which makes an injector available to its subtree. It works in two modes:

- **Owned.** Pass `providers` and the provider creates a child injector of the nearest enclosing provider, or a new root injector at the top of the tree. That injector starts inactive and is activated only after React commits the provider. When the provider unmounts, it deactivates its services immediately and disposes them on the next microtask, unless the same mounted provider is acquired again first, as happens during Strict Mode's development replay.
- **External.** Pass an `injector` you created yourself, such as an application root or a server request's injector. Its creator stays responsible for activation and disposal.

Pass one or the other, not both.

```tsx
import { InjectionProvider } from '@joinbud/react';

const editorProviders = [InvoiceDraft];

<InjectionProvider providers={editorProviders}>
  <InvoiceForm />
</InjectionProvider>;
```

The provider configuration is fixed for the lifetime of a mount, and it is compared by identity: define the `providers` array outside the component (or memoize it) rather than writing a new array literal on every render, which throws. To switch to different providers, give the `InjectionProvider` a new React `key` so it remounts.

Server rendering needs a provider per request: pass the request's injector. See [DI in React](dependency-injection/react.md#root-services-without-a-provider).

## Resolving services

`useInject(key)` resolves a token or service from the nearest provider during render. When nothing provides it, the error names the requesting component in development builds. The resolution is staged: React may render a component several times, or not commit it at all, so `useInject` only publishes the resolved services from an effect after commit. A lazily constructed service that is reached in a render React later abandons is dropped without ever activating, even if its provider is already active.

Concurrent renders that resolve the same service from the same owner share one candidate instance.

## Reading signals

`useInject` hands you a service, but reading a signal inside it does not subscribe the component. Use one of the signal hooks:

| Hook                        | Use it for                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `useSignalValue(signal)`    | Subscribe to one signal and return its current value                                                    |
| `useRenderValue(() => ...)` | Compute a value from any signals read in the callback; the component re-renders when any of them change |
| `useSignal(initial)`        | Private component state backed by a writable signal for this mount                                      |
| `useSignalEffect(fn)`       | Run a signal-tracked effect after commit; it restarts when the callback changes                         |

`useSignalValue` subscribes through React's `useSyncExternalStore`, so it works with concurrent rendering and server rendering. Pass a second argument, `getServerSnapshot`, when the value during hydration must come from somewhere other than the signal's current value.

`useRenderValue` should be a pure calculation. Each render attempt records its own reads, and the subscription is kept only if those reads are still current when React commits.

Effects registered with `useSignalEffect` run only in the browser after commit. Server rendering never starts them.

::demo framework-renders Change the quantity or the price and see which components render again. A component that uses a hook renders only for the signals it reads. One that calls the signal directly keeps showing the old value.

## Example

This example renders a scoped counter on the server. The provider owns the service, `useSignalValue` reads it, and the effect does not run during server rendering:

::example feature

## Rendering routes

The router adapter lives at `@joinbud/react/router`. `RouterProvider` takes a navigation controller, `RouterOutlet` renders the matched child of the nearest route, `RouterLink` renders a real anchor that runs guarded navigation on click, and `useRoute()` returns the active route's match, data and injector. Each mounted route provides its own injector to `useInject`. See [Routing](routing/index.md#rendering-with-react).

## Forms

`@joinbud/forms/react` binds form nodes to native inputs with accessible labels and error messages. See [Forms](forms/index.md#react-bindings).

## Rules of thumb

- Read signals through hooks. Calling `count()` directly in render gives the current value but will not re-render the component when it changes.
- Keep service factories free of side effects. Use `onActivate` for subscriptions and requests so abandoned renders stay harmless.
- Develop with `React.StrictMode`. Joinbud's providers are designed for its double render and effect replay.
- Hold one stable injector per application root or server request, and dispose it yourself when you created it.

## API reference

- [`InjectionProvider`](/docs/api/react/InjectionProvider), [`InjectionProviderProps`](/docs/api/react/InjectionProviderProps)
- [`useInject`](/docs/api/react/useInject)
- [`useSignalValue`](/docs/api/react/useSignalValue), [`useRenderValue`](/docs/api/react/useRenderValue), [`useSignal`](/docs/api/react/useSignal), [`useSignalEffect`](/docs/api/react/useSignalEffect)
- [`RouterProvider`](/docs/api/react/router/RouterProvider), [`RouterOutlet`](/docs/api/react/router/RouterOutlet), [`RouterLink`](/docs/api/react/router/RouterLink), [`useRoute`](/docs/api/react/router/useRoute)
