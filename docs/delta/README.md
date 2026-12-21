# JoinBud Delta

Delta is a reactive computation engine for JavaScript and TypeScript. One small graph holds signals, derived values, effects, structured stores, atoms, resources and keyed collections. Derived results over collections are maintained row by row: changing one line of a 100,000-line invoice updates its total without adding up the other 99,999.

Status: built and tested, **not published**. The packages are `private` until the name is cleared ([release checklist](release.md)). In public material the name is always "JoinBud Delta", never "Delta" alone.

| Package                                               | What it is                                                                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `@joinbud/delta`                                      | Signals, `computed`, `batch`, `effect`, `watch`, scopes, `linkedSignal`, `combine`, `mergeSignals`, `select`, `observe` |
| `@joinbud/delta/collections`                          | Keyed collections and incremental operators                                                                             |
| `@joinbud/delta/store`, `/atoms`, `/resources`        | Structured stores with field handles, scoped atoms, cancellable async resources                                         |
| `@joinbud/delta/transaction`                          | Experimental all-or-nothing writes                                                                                      |
| `@joinbud/delta/devtools`                             | `inspect`, `trace`, `graph`, `label`, `whyUpdated`                                                                      |
| `@joinbud/delta-react`, `-angular`, `-preact`, `-vue` | Framework bindings                                                                                                      |
| `joinbud delta explain`                               | Static checks in the JoinBud CLI                                                                                        |

The core has no dependencies and uses only ECMAScript built-ins: it runs in browsers, Node, Bun and workers. A scalar-only import is about 2.6 KB gzipped.

## Quick start

```ts
import { batch, computed, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { store } from '@joinbud/delta/store';

const invoice = store({ customer: 'Acme', taxBasisPoints: 1800 });
const lines = collection({
  key: (line: { id: string; quantity: number; unitPriceMinor: number }) => line.id,
  initial: [
    { id: 'A', quantity: 2, unitPriceMinor: 5000 },
    { id: 'B', quantity: 1, unitPriceMinor: 10_000 },
  ],
});
const discountMinor = signal(0);

const subtotal = lines.sum((line) => line.quantity * line.unitPriceMinor); // maintained per line
const base = computed(() => subtotal() - discountMinor());
const tax = computed(() => Math.round((base() * invoice.field('taxBasisPoints')()) / 10_000));
const total = computed(() => base() + tax());

batch(() => {
  lines.patch('A', { quantity: 3 });
  discountMinor.set(500);
});
total(); // 28910
```

The runnable version, with an effect and its scope, is [`apps/delta-docs-examples/quick-start.ts`](../../apps/delta-docs-examples/quick-start.ts). Every example in these guides is type-checked and run by `bun run test`.

## The rules

- **Signals are functions.** `count()` reads and subscribes the running computation; `count.peek()` reads without subscribing; `count.set(1)` and `count.update((n) => n + 1)` write. Call methods on the signal: a detached `const { set } = count` throws.
- **Writes are synchronous.** A read right after a write sees it. `batch` delays notifications to its end; it does not roll anything back.
- **Derived values are lazy and cached.** A `computed` runs when read and an input has changed, and an equal result notifies nobody.
- **Effects need an owner.** Create `effect` and `watch` inside `scope.run(...)` and `activate()` the scope. Disposing it stops them. There is no global root, so concurrent server requests cannot share state by accident.
- **Money is integers.** Sums over collections are exact over safe integers (`sumBig` for `bigint`). A total that does not fit throws `RangeError` on read instead of rounding (`sumFloat` opts into floating point).

## Guides

- [Collections](collections.md): operators, ordering, joins, failures, transactions.
- [Frameworks](frameworks.md): React, Preact, Vue and Angular, server rendering, hydration, long lists.
- [Tooling](tooling.md): `joinbud delta explain` and devtools.
- [Migrating from @joinbud/signals](migration.md).
- [Performance](performance.md): every measured number, generated from the committed raw results.
- Design decisions: [ADR-26](../decisions/ADR-26-delta-standalone-kernel.md) to [ADR-33](../decisions/ADR-33-delta-integration-and-release.md); requirement status: [ledger](../specification/delta-ledger.md).
