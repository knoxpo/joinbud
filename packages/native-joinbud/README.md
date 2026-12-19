# @joinbud/native-joinbud

Use JoinBud signals, service scopes, routing and form models from a JoinBud Native React app. This package targets the JoinBud SDK `0.1.1` and React `19.3.1`.

- Use `InjectionProvider`, `useInject` and the signal hooks with the same services and signals you use on the web.
- Create navigation with `createNavigation` and `createMemoryLocation` from `@joinbud/router`. Navigate to the initial path with `history: 'none'`. The app owns and disposes its root injector and navigation.
- Render `NativeRouterProvider` and `RouterOutlet` for route-owned views. Use `NativeRouteButton` to navigate from the desktop UI. Browser effects for route focus and scroll stay disabled, and routing uses the SDK's guards, cancellation and route-service lifetimes.
- Connect an existing form node to a control with `useNativeField`. Its `write` callback accepts a value and its `touch` callback records a visit to the field. `NativeSubmitButton` delegates validation and submission to the form model.

The adapter uses the same SDK peers as the consuming app to share React contexts and runtime ownership. Install `@joinbud/native` and `@joinbud/native-react` in the app to build and run it on GPUI.
