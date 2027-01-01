# @joinbud/delta-react

React bindings for [`@joinbud/delta`](../delta). Not published.

```tsx
import { useDeltaValue } from '@joinbud/delta-react';

function InvoiceTotal({ total }: { total: ReadonlySignal<number> }) {
  return <output>{useDeltaValue(total)}</output>;
}
```

- `useDeltaValue(signal)` reads any Delta signal through `useSyncExternalStore`. A component re-renders only when the value it reads changes.
- `useDeltaRow(collection, key)` reads one row of a collection; the hook for the rows of a list.
- `useDeltaSignal(initial)` is a signal owned by the component.
- `useDeltaScope()` is a scope active while the component is mounted; create collection views and resources inside `scope.run(...)`.
- `useDeltaEffect(callback)` runs a Delta effect while mounted.
- `useHostListener(target, type, handler, options?)` listens for a window, document or element event while mounted.

## Rendering a list

Measured on a 10,000-row list in production React ([all results](../../apps/docs/content/docs/delta/performance.md)):

| Pattern                                                                         | Server render | Hydrate |  Mount | One-row update (p95) |
| ------------------------------------------------------------------------------- | ------------: | ------: | -----: | -------------------: |
| memoised React, no Delta                                                        |       1.06 ms |  4.1 ms | 4.0 ms |               0.9 ms |
| Parent calls `useDeltaValue(items.snapshot)`, rows are `memo` on the row object |       1.11 ms |  4.6 ms | 4.0 ms |               0.8 ms |
| Each row calls `useDeltaRow(items, id)`                                         |       1.19 ms |  7.2 ms | 5.9 ms |               0.5 ms |

Rendering from `snapshot` costs what plain React costs at every step: unchanged rows keep their object identity, so `memo` skips them. A row hook per row makes updates about twice as fast and pays React's own price for a subscription per row at hydration and mount. Pick `snapshot` for large lists that are rendered once and rarely edited, row hooks for lists edited row by row. For a long list, render a `sortBy(...).limit(...)` window either way.

On the server the hooks only read; nothing is subscribed.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
