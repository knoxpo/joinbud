# Locations

A location adapter connects a navigation to session history, either the browser's own history or an in-memory history for tests and servers.

Pass a location when a navigation should write history entries and follow back and forward. Leave it out on the server, where one request is one navigation and there is no history to keep.

## In the browser

`createBrowserLocation(window, rootId)` adapts the browser's history. Give it the same `rootId` as the matcher. A navigation does not read the address bar by itself, so start with an explicit navigation to the current URL:

::example routing-locations#routes

::example routing-locations#browser

When you render with React, pass the same location to `RouterProvider` as `location` too. The provider then restores scroll positions: a new entry scrolls to its fragment target or to the top, and back or forward returns to the saved position.

The adapter marks the entries it writes with its root ID, an index and a key, kept in `history.state`. Entries written by other code have no such mark, and the adapter reports them with `null` coordinates. That is how the router tells its own entries from foreign ones.

## In tests and on the server

`createMemoryLocation(href)` keeps the same kind of history in memory. It behaves like the browser adapter, except that `go` is synchronous:

::example routing-locations#memory

In tests, drive it with `push`, `go` and `onPop` as a user would with the browser's buttons. A memory history that a test throws away needs no cleanup.

The older invoice example uses both adapters side by side:

::example routing#history

## Back and forward

When the user goes back or forward, the location emits a pop. The navigation hears it and navigates to that entry with `history: 'none'`, since the browser has already moved:

::example routing-locations#back

That navigation runs the full [lifecycle](navigation-lifecycle.md), guards included. If a leave guard refuses, the browser's URL already shows the earlier entry. The navigation then moves history back to the last committed entry, using the entries' indexes, and ignores the pop that move causes, so the guard is not asked twice:

```mermaid
sequenceDiagram
  actor User
  participant Browser as Browser history
  participant Nav as Navigation
  participant Guard as Leave guard
  User->>Browser: back
  Browser->>Nav: pop to /products/desk-lamp
  Nav->>Guard: canDeactivate
  Guard-->>Nav: false
  Nav->>Browser: go(+1) to the committed entry
  Browser->>Nav: pop to /checkout
  Nav->>Nav: ignore this restoring pop
  Note over Nav: page, data and draft unchanged
```

Restoring needs both entries to be the router's own, in the same lineage. When the target entry is foreign, the navigation cannot know how far to move. It keeps the committed page and calls `onHistoryError` with `RouteError('history-recovery-required')`, so you can offer the user a way back. While a restoration is still in progress, a navigation that would write history rejects with `history-recovery-pending`.

## Writing history

A committed navigation writes history according to its `history` option:

| Option      | Effect                                                            |
| ----------- | ----------------------------------------------------------------- |
| `'push'`    | Default. Adds an entry, unless the URL equals the current entry's |
| `'replace'` | Replaces the current entry, for redirects and URL clean-ups       |
| `'none'`    | Writes nothing, as for back and forward                           |

History is written at commit only. A denied, failed or superseded navigation leaves history as it was.

## Pitfalls

- Create one location per navigation, and dispose the navigation when the app unmounts. `dispose()` also stops listening to pops.
- Pass `onHistoryError` to handle recovery errors and errors thrown by subscribers or route cleanup. Without it they are reported, not thrown: a browser raises the page's global `error` event and a server logs them.
- Reloads and closing the tab are not pops. Leave guards do not run for them; see [Guards](guards.md#reloads-and-closing-the-tab).
- Two routers on one page need distinct root IDs, so each recognizes only its own history entries.

## API reference

- [`createBrowserLocation`](/docs/api/router/createBrowserLocation), [`createMemoryLocation`](/docs/api/router/createMemoryLocation), [`LocationAdapter`](/docs/api/router/LocationAdapter), [`LocationEntry`](/docs/api/router/LocationEntry), [`BrowserLocationHost`](/docs/api/router/BrowserLocationHost)
- [`NavigationOptions`](/docs/api/router/NavigationOptions), [`NavigateOptions`](/docs/api/router/NavigateOptions), [`RouterProvider`](/docs/api/react/router/RouterProvider)
