# Making client code server-safe

Code written only for the browser often breaks or leaks on a server; this page lists the usual causes and how Joinbud's injector scopes fix each one.

Read this before you add server rendering, or when you write services that should work in both places. Code that follows these rules also runs in tests without a DOM.

## Why browser code is not enough

In the browser, one JavaScript module instance serves one user in one tab. On a server, one process serves many users at once, often with requests interleaved at every `await`. Three things that are harmless in the browser go wrong there:

| Problem                                                  | In the browser            | On a server                                          | Fix                                                                  |
| -------------------------------------------------------- | ------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------- |
| Module-level state                                       | One copy per tab          | One copy shared by every request and user            | A service with `providedIn: 'root'`, and a root injector per request |
| Browser-only APIs (`window`, `document`, `localStorage`) | Always there              | `ReferenceError` while rendering                     | Use them only in `onActivate`                                        |
| Effects and `onActivate` work                            | Start when the app starts | Never start: a request's injector is never activated | Do nothing on the server that must happen for the page to render     |

## Module-level state leaks between requests

A cart kept in a module variable is shared by everyone the process serves. One user's items appear in another user's page:

::tabs Leaks between requests=rendering-server-safe#leak | One per request=rendering-server-safe#scoped

A service with `providedIn: 'root'` has one instance per root injector. In the browser you create one root, so there is still one cart per tab. On the server, [each request gets its own root](request-scopes.md), so each request gets its own cart, built with that request's `CurrentUser`.

The same applies to caches, counters, "current user" variables and anything memoized at module level. Constants and pure functions are fine.

## Browser APIs and effects belong in onActivate

A service's factory runs wherever the service is first resolved, including on the server. Work that needs the browser, or that should keep running, goes in `onActivate`. Effects created in the factory also wait for activation:

::example rendering-server-safe#browser-only

A request's injector starts inactive and stays that way, so on the server the cart starts empty and `localStorage` is never touched. In the browser, your entry calls `app.activate()`, the saved cart is restored and the effect saves every change. See [Lifecycle](../dependency-injection/lifecycle.md).

The same rule holds for components: `useSignalEffect` and React's `useEffect` run only in the browser after commit.

## Rendering with a request's injector

To render on the server, pass the request's injector to `InjectionProvider`. Components then resolve that request's services:

::example rendering-server-safe#render

Each call renders its own user's cart. React never activates an injector passed this way, so nothing starts.

## Pitfalls

- **Reading `window` during render.** It works with client rendering and throws on the server. Move it into `onActivate`, an effect, or an event handler.
- **Expecting effects to load data on the server.** They never run there. Load what the page needs in a [resolver](routes.md) or with [`scope.load`](request-scopes.md), and send it with the page.
- **Server and browser rendering different values.** A value from `Date.now()`, `Math.random()` or `localStorage` makes the hydrated HTML differ from the server's, and React discards it. [Transfer the value](hydration.md) instead.
- **Creating an effect inside `onActivate`.** It throws `Register reactive work inside scope.run()`. Create effects in the factory; they already wait for activation.
- **One injector for all requests.** A root created once at server startup brings back the shared-state problem. Create a root per request.

## API reference

- [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf), [`token`](/docs/api/di/token), [`onActivate`](/docs/api/di/onActivate), [`createInjector`](/docs/api/di/createInjector)
- [`InjectionProvider`](/docs/api/react/InjectionProvider), [`useInject`](/docs/api/react/useInject), [`useSignalEffect`](/docs/api/react/useSignalEffect)
- [`createRequestScope`](/docs/api/ssr/server/createRequestScope)
