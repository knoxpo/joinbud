# @joinbud/delta

Framework-independent reactive computation engine. One graph for signals, derived values, effects and (in later milestones) stores, atoms, resources and incremental keyed collections.

Status: milestones M1 (reactive kernel) and M2 (`@joinbud/delta/store`, `/atoms`, `/resources`) of the [Delta plan](../../docs/specification/delta-ledger.md). Not published.

```ts
import { batch, computed, signal } from '@joinbud/delta';

const price = signal(100);
const quantity = signal(5);
const subtotal = computed(() => price() * quantity());

subtotal.subscribe((value) => console.log(value));
batch(() => {
  price.set(120);
  quantity.set(6);
}); // logs 720 once
```

- Zero dependencies, ESM, no DOM or host API beyond ECMAScript built-ins.
- Independent of `@joinbud/signals`; the two graphs do not see each other ([ADR-26](../../docs/decisions/ADR-26-delta-standalone-kernel.md)).
- `effect` and `watch` need an owner: create them inside `scope.run()` and call `scope.activate()`.
- Signal methods are called on the signal (`count.set(1)`); a detached `const { set } = count` throws.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
