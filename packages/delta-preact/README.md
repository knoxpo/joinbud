# @joinbud/delta-preact

Preact bindings for [`@joinbud/delta`](../delta). Not published.

```ts
import { useDeltaRow, useDeltaValue } from '@joinbud/delta-preact';

function Total({ total }) {
  return h('output', null, useDeltaValue(total));
}
```

- `useDeltaValue(signal)` re-renders on a new value, a failure or a recovery. A failing computed throws during render, to the nearest error boundary.
- `useDeltaRow(collection, key)` reads one row; the hook for the rows of a list.
- `useDeltaSignal`, `useDeltaScope`, `useDeltaEffect`, `useHostListener`: as in [`@joinbud/delta-react`](../delta-react).

Subscriptions are made after mount, so server rendering (`preact-render-to-string`) subscribes to nothing. No dependency on Preact Signals; a Delta signal and a Preact signal do not see each other.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
