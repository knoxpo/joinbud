# @joinbud/delta-vue

Vue bindings for [`@joinbud/delta`](../delta). Not published.

```ts
import { toVueRef, toVueRow } from '@joinbud/delta-vue';

export default defineComponent(() => {
  const total = toVueRef(invoice.total);
  return () => h('output', null, total.value);
});
```

- `toVueRef(signal)` is a read-only Vue ref (a `customRef`) that follows a Delta signal; use it in templates, `computed` and `watch`. Reading it rethrows the error of a failing computed. Writing it throws: write the Delta signal.
- `toVueRow(collection, key)` is the ref for one row of a list: a map entry per row, no signal per row.
- Call either in `setup()` or inside `effectScope().run()`; the subscription ends with that scope.
- During server rendering nothing is subscribed, since Vue does not dispose component scopes on the server.

One-way: Delta owns the value. There is no Vue-to-Delta bridge.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
