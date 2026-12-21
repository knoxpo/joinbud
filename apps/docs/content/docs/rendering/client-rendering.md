# Rendering in the browser

A client-rendered app creates its root injector, navigation and React root in the browser, then loads and renders the first page there.

Use client rendering for apps behind a sign-in, internal tools and anything where the first paint can wait for a script. It needs no server code: any static file host works, including the server from `joinbud package`.

## The app

A shop with a layout and a product page. The layout reads a root service, and the product page reads data that a resolver fetched from your public API:

::example rendering-client#routes

Nothing here is specific to the browser. The same routes and components can render on a server, which is what makes moving to [server rendering](request-scopes.md) possible later.

## Mounting it

The browser entry creates and activates one root injector, connects a navigation to browser history, waits for the first page and renders:

::example rendering-client#mount

Three things happen in order:

1. **The root injector is activated.** Services resolve whether or not their injector is active, but their `onActivate` work, such as timers, listeners and effects, starts only once it is. In the browser that is what you want, so call `app.activate()` at startup.
2. **The first navigation runs.** It matches the address bar's URL, runs guards and resolvers, and commits. `history: 'replace'` keeps the history entry the browser already made.
3. **React renders the committed page.** `RouterProvider` renders the routes, and passing `location` turns on scroll restoration for back and forward.

Until step 2 finishes, the user sees whatever the static `index.html` contains. That gap is the main cost of client rendering.

## How it relates to the other pieces

- `RouterProvider` and outlets give each route its own child injector, so services listed in a route's `providers` live as long as that page. See [DI in React](../dependency-injection/react.md).
- [Locations](../routing/locations.md) covers `createBrowserLocation` and the in-memory history used in tests.
- With server rendering, this entry changes in two places: `navigation.hydrate` replaces the first `navigate`, and `hydrateRoot` replaces `createRoot`. See [Routes and data on the server](routes.md).

## Pitfalls

- **Forgetting `activate()`.** Services still resolve and render, but their `onActivate` callbacks and effects never start.
- **Rendering before the first navigation settles.** `RouterProvider` renders nothing until a snapshot is committed. Await the first `navigate` or show a loading state.
- **Code that only works in a browser.** It runs fine with client rendering and breaks the day you add a server. [Making client code server-safe](server-safe.md) lists what to avoid.

## API reference

- [`createInjector`](/docs/api/di/createInjector), [`Injector`](/docs/api/di/Injector), [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf)
- [`createNavigation`](/docs/api/router/createNavigation), [`createBrowserLocation`](/docs/api/router/createBrowserLocation), [`createRouteMatcher`](/docs/api/router/createRouteMatcher), [`defineRoutes`](/docs/api/router/defineRoutes)
- [`RouterProvider`](/docs/api/react/router/RouterProvider), [`useRoute`](/docs/api/react/router/useRoute), [`useInject`](/docs/api/react/useInject), [`useSignalValue`](/docs/api/react/useSignalValue)
