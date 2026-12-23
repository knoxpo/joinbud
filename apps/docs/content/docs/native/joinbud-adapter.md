# JoinBud adapter

`@joinbud/native-joinbud` lets a native app use JoinBud signals, services, routing and forms. It is the only native package that depends on the framework, and it is optional: a plain React app never needs it.

Services, signals, route definitions and form models are the same objects you would write for the web. The adapter supplies the pieces that differ on the desktop, where there are no links, no inputs and no browser history.

```layers What stays the same and what the adapter adds
# Your application | The same objects as on the web
- [Signals](../signals/index.md): State that components read and react to
- [Services](../dependency-injection/index.md): Classes provided by an injector
- [Routes](../routing/index.md): Definitions, guards and resolvers
- [Form models](../forms/index.md): Fields and their validation
# * @joinbud/native-joinbud | The pieces that differ on the desktop
- Route provider: NativeRouterProvider renders the matched route, without the browser's focus and scroll handling
- Route button: NativeRouteButton takes the place of a link
- Field binding: useNativeField connects a form field to a native control
- Submit button: NativeSubmitButton validates a form and submits it
# Native renderer | Draws the result in a window
- [Commits and events](how-it-works.md): The same as for any other React app
```

## Install

The adapter uses your app's copies of the framework packages, so the React contexts are shared:

::pm add @joinbud/delta @joinbud/di @joinbud/react @joinbud/router @joinbud/forms

Add `@joinbud/native-joinbud` from the packed tarballs as described in [installation](installation.md).

## What it provides

| Export                                             | Use                                                           |
| -------------------------------------------------- | ------------------------------------------------------------- |
| `InjectionProvider`, `useInject`                   | Provide an injector and read services, as in `@joinbud/react` |
| `useSignal`, `useSignalValue`, `useSignalEffect`   | Read and react to signals                                     |
| `NativeRouterProvider`, `RouterOutlet`, `useRoute` | Render the matched route                                      |
| `NativeRouteButton`                                | A button that navigates when pressed                          |
| `useNativeField`                                   | Connect a form field to native controls                       |
| `NativeSubmitButton`                               | A button that validates and submits a form                    |

## Routing

There is no address bar, so create navigation over a memory location and go to the first route yourself:

```ts
import { createMemoryLocation, createNavigation, createRouteMatcher } from '@joinbud/router';

const location = createMemoryLocation();
const navigation = createNavigation(createRouteMatcher(routes), { injector, location });
await navigation.navigate(location.current().href, { history: 'none' });
```

`NativeRouterProvider` is the router provider with the browser's focus and scroll handling turned off. Guards, resolvers, cancellation and route-owned services behave as on the web. The app owns the injector and the navigation and disposes both when it closes. `NativeRouteButton` replaces a link: it takes the navigation, a `target` such as `{ routeId: 'order', params: { id: '42' } }` and an optional `onResult` callback that receives the outcome, so a denied navigation can be shown to the user.

## Forms

`useNativeField(node)` returns what a native control needs:

| Property                                    | Meaning                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------- |
| `value`                                     | The field's current value                                               |
| `write(value)`                              | Set a new value                                                         |
| `touch()`                                   | Record that the user visited the field                                  |
| `disabled`, `hidden`, `readOnly`, `invalid` | The field's state                                                       |
| `messages`                                  | Validation messages to show                                             |
| `registerDraft`                             | Register text that is not yet a valid value, so submission waits for it |

`NativeSubmitButton` takes a `form` and a `save` function. Pressing it validates the form, calls `save` with the parsed value when valid, and reports the result through `onResult`.

## A complete screen

::example native-joinbud

## API reference

- [`NativeRouterProvider`](/docs/api/native-joinbud/NativeRouterProvider), [`NativeRouteButton`](/docs/api/native-joinbud/NativeRouteButton), [`useNativeField`](/docs/api/native-joinbud/useNativeField), [`NativeSubmitButton`](/docs/api/native-joinbud/NativeSubmitButton)
