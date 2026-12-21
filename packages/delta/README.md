# @joinbud/delta

Framework-independent reactive computation engine. One graph for signals, derived values, effects and (in later milestones) stores, atoms, resources and incremental keyed collections.

Status: milestones M1 (reactive kernel), M2 (`@joinbud/delta/store`, `/atoms`, `/resources`) M3 and M4 (`@joinbud/delta/collections`: filter, map, sums, groupBy, sortBy, limit, min, max, distinct, join) and experimental `@joinbud/delta/transaction` of the [Delta plan](../../docs/specification/delta-ledger.md). Not published.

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

```ts
import { collection } from '@joinbud/delta/collections';

const items = collection({
  key: (item: { id: string; quantity: number; price: number }) => item.id,
});
const subtotal = items.sum((item) => item.quantity * item.price); // maintained per changed row
items.insert({ id: 'A', quantity: 2, price: 5000 });
items.patch('A', { quantity: 3 }); // subtotal() === 15000, one row re-evaluated
```

- Zero dependencies, ESM, no DOM or host API beyond ECMAScript built-ins.
- Independent of `@joinbud/signals`; the two graphs do not see each other ([ADR-26](../../docs/decisions/ADR-26-delta-standalone-kernel.md)).
- `effect` and `watch` need an owner: create them inside `scope.run()` and call `scope.activate()`.
- Signal methods are called on the signal (`count.set(1)`); a detached `const { set } = count` throws.

Framework bindings: [`@joinbud/delta-react`](../delta-react), [`@joinbud/delta-angular`](../delta-angular). Inspection: `@joinbud/delta/devtools`.

Static checks: `joinbud delta explain <file>...` reports operators created inside computeds, selectors that read signals, async computeds and writes inside computeds, before they fail at run time.

Guides: [JoinBud Delta](https://joinbud.knoxpo.com/docs/delta/) on the docs site (`apps/docs/content/docs/delta`).

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
