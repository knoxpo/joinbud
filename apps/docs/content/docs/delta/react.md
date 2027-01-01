# React

`@joinbud/delta-react` reads Delta through React's own public primitives. It does not own application state, draw anything itself or patch React.

## Reading values

::example delta-react#list

[`useDeltaValue`](/docs/api/delta-react/useDeltaValue) reads any signal through `useSyncExternalStore`; a failing computed throws to the nearest error boundary. [`useDeltaRow`](/docs/api/delta-react/useDeltaRow) reads one row of a [collection](collections.md). On the server both only read, and nothing is subscribed.

## Component state

::example delta-react#local

[`useDeltaSignal`](/docs/api/delta-react/useDeltaSignal), [`useDeltaScope`](/docs/api/delta-react/useDeltaScope) and [`useDeltaEffect`](/docs/api/delta-react/useDeltaEffect) give a component its own state, [scope](scopes.md) and effect. Strict Mode and renders React abandons are handled.

[`useHostListener`](/docs/api/delta-react/useHostListener) listens for a [host event](scopes.md#host-events) while the component is mounted, always with the latest handler: `useHostListener('document', 'keydown', onKey)`. Keep a function target stable, a signal for example; an inline one attaches again on every render.

## Long lists

On a 10,000-row list in production React:

| Pattern                                                | Server render | Hydrate |  Mount | One-row update, p95 |
| ------------------------------------------------------ | ------------: | ------: | -----: | ------------------: |
| plain memoised React                                   |       1.06 ms |  4.1 ms | 4.0 ms |              0.9 ms |
| parent reads `snapshot`, rows `memo` on the row object |       1.11 ms |  4.6 ms | 4.0 ms |              0.8 ms |
| `useDeltaRow` in each row                              |       1.19 ms |  7.2 ms | 5.9 ms |              0.5 ms |

Render from `snapshot` when a list is mostly shown, use a row hook per row when it is edited row by row, and window it with `sortBy(...).limit(...)` when it is long. More in [Performance](performance.md#react-list).
