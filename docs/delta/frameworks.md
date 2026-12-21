# Frameworks

Each binding reads Delta through the framework's own public primitives. None of them owns business state, renders anything itself, or patches framework internals.

## React

```tsx
import { useDeltaRow, useDeltaValue } from '@joinbud/delta-react';

function Total({ total }: { total: ReadonlySignal<number> }) {
  return <output>{useDeltaValue(total)}</output>;
}
```

- `useDeltaValue(signal)`: any signal, through `useSyncExternalStore`. A failing computed throws to the nearest error boundary.
- `useDeltaRow(collection, key)`: one row of a list.
- `useDeltaSignal(initial)`, `useDeltaScope()`, `useDeltaEffect(callback)`: state, a scope and an effect owned by the component. Strict Mode and abandoned renders are handled.
- On the server the hooks read and subscribe to nothing.

## Preact

`@joinbud/delta-preact` has the same hooks. It does not depend on Preact Signals.

## Vue

```ts
import { toVueRef, toVueRow } from '@joinbud/delta-vue';

setup() {
  const total = toVueRef(invoice.total);
  return () => h('output', null, total.value);
}
```

Read-only refs for templates, `computed` and `watch`, ended with the current Vue scope. Nothing is subscribed during server rendering.

## Angular

```ts
import { fromAngularSignal, toAngularSignal } from '@joinbud/delta-angular';

readonly total = toAngularSignal(invoice.total);            // Delta -> Angular
readonly discount = fromAngularSignal(this.discountInput);  // Angular -> Delta
```

`toAngularSignal` returns a native Angular signal and works zoneless or with zones. `fromAngularSignal` updates when Angular runs its effects, not at the instant of the Angular write. Server rendering with `@angular/platform-server` and hydration work.

## Long lists

On a 10,000-row list in production React (from [performance](performance.md)):

| Pattern                                                | Server render | Hydrate |  Mount | One-row update, p95 |
| ------------------------------------------------------ | ------------: | ------: | -----: | ------------------: |
| plain memoised React                                   |       1.06 ms |  4.1 ms | 4.0 ms |              0.9 ms |
| parent reads `snapshot`, rows `memo` on the row object |       1.11 ms |  4.6 ms | 4.0 ms |              0.8 ms |
| `useDeltaRow` in each row                              |       1.19 ms |  7.2 ms | 5.9 ms |              0.5 ms |

Render from `snapshot` when a list is mostly shown, use a row hook per row when it is edited row by row, and window it with `sortBy(...).limit(...)` when it is long.

## Examples

`apps/delta-react-invoice` and `apps/delta-angular-invoice` are the same invoice editor in each framework. Run either with `bun run dev` in its folder.
