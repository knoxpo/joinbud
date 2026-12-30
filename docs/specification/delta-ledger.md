# Delta requirements ledger

Maps each requirement of the JoinBud Delta PRD v1.0 to the test that proves it. A milestone closes only when every row it owns names a passing test. Tests live in `packages/delta/src/kernel.test.ts` unless noted.

Decisions: [ADR-26](../decisions/ADR-26-delta-standalone-kernel.md), [ADR-27](../decisions/ADR-27-delta-numeric-domain.md), [ADR-28](../decisions/ADR-28-delta-change-and-ownership-semantics.md), [ADR-29](../decisions/ADR-29-delta-graph-algorithm.md).

## M0 — definition

| Deliverable                              | Where                                                            | State |
| ---------------------------------------- | ---------------------------------------------------------------- | ----- |
| Reference evaluator and seeded generator | `packages/delta/src/testing.ts`                                  | done  |
| Versioned §11.1 harness with raw output  | `benchmarks/delta/aggregate.ts`, `results/aggregate-*.json`      | done  |
| Package export design                    | ADR-26; root entry only until M2 adds subpaths                   | done  |
| Dependency and version lock              | zero dependencies; competitors pinned in the root `package.json` | done  |

## M1 — reactive kernel

| Requirement                                 | Test (name starts with)                                                               | State                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------- |
| CORE-01 synchronous writes                  | A-01                                                                                  | pass                          |
| CORE-02 lazy, dynamic dependencies          | A-02, A-03                                                                            | pass                          |
| CORE-03 glitch freedom                      | A-04; random dynamic graphs                                                           | pass                          |
| CORE-04 clean reads, equality               | A-01, A-02, A-04                                                                      | pass                          |
| CORE-05 `untracked`, `peek`                 | A-06                                                                                  | pass                          |
| CORE-06 cycles, derived writes              | A-07                                                                                  | pass                          |
| CORE-07 synchronous computations            | A-07                                                                                  | pass                          |
| CORE-08 effects                             | A-08 (two tests)                                                                      | pass                          |
| CORE-09 cached error and retry              | A-07                                                                                  | pass                          |
| CORE-10 `watch`                             | A-14                                                                                  | pass                          |
| CORE-11 `linkedSignal`                      | A-13                                                                                  | pass                          |
| CORE-12 `combine`, `mergeSignals`, `select` | A-11, A-14                                                                            | pass                          |
| CORE-13 scopes                              | CORE-13; A-08                                                                         | pass                          |
| CORE-14 scalar path free of collection code | `benchmarks/delta/size.ts` (2,490 B gzip)                                             | pass                          |
| CORE-15 no internal exposure                | node held under an unexported symbol; `asReadonly` view has no `set` (A-11)           | pass                          |
| TX-01 nested batch                          | A-09                                                                                  | pass                          |
| TX-02 `A -> B -> A`                         | A-11 A-12                                                                             | pass                          |
| TX-07 diamonds under dynamic edges          | A-04; random dynamic graphs                                                           | pass                          |
| TX-08 async misuse, cycles, disposed scope  | A-07, A-08                                                                            | pass                          |
| A-05 deep graph                             | A-05 (10,000 levels; cold first read excepted, ADR-29)                                | pass                          |
| A-10 observation order                      | A-10                                                                                  | pass                          |
| B-01–B-04                                   | `bun run bench:delta` → `results/kernel.json`                                         | measured                      |
| T-01 within 20% of fastest                  | best of 3: `subscribe` 0.85× (JavaScriptCore), 1.19–1.20× (V8); `effect` 0.90×, 1.25× | pass; V8 margin thin (ADR-29) |
| T-06 scalar ≤ 5 KiB gzip                    | `results/size.json`                                                                   | pass                          |

B-04 reclamation after disposal is asserted in M2 (`state.test.ts`, B-04 T-05). A byte figure for retained heap per node is in `results/kernel.json` creation rows of `signals-compare.ts`.

## M2 — stores, atoms, resources

Tests in `packages/delta/src/state.test.ts`.

| Requirement                                 | Test (name starts with)                                                                        | State |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----- |
| UNI-01 one computed over several primitives | A-20 (collection aggregate joins in M3)                                                        | pass  |
| UNI-02 one snapshot protocol                | A-20: every handle is a `ReadonlySignal`                                                       | pass  |
| UNI-03 no unrelated notification            | A-16, A-17                                                                                     | pass  |
| UNI-04 scope disposal is local              | A-19                                                                                           | pass  |
| UNI-05 atom stores isolate values           | A-15                                                                                           | pass  |
| UNI-06 basic signals need nothing else      | `benchmarks/delta/size.ts`: scalar fixture 2,193 B gzip, no store, atom or resource code       | pass  |
| UNI-07 JoinBud read semantics               | callable read, `peek`, `subscribe`, `set`, `update`, `asReadonly` on every handle (A-13, A-16) | pass  |
| A-15 scopes and atom stores                 | A-15                                                                                           | pass  |
| A-16 field references, sibling isolation    | A-16                                                                                           | pass  |
| A-17 root replacement                       | A-17                                                                                           | pass  |
| A-18 resource cancellation, stale result    | A-18 (two tests)                                                                               | pass  |
| A-19 disposal and leak                      | A-19; B-04 T-05 (WeakRef reclamation of 200 disposed scopes)                                   | pass  |
| A-20 multi-primitive invoice                | A-20                                                                                           | pass  |
| SSR baseline isolation                      | A-47 (20 interleaved request scopes)                                                           | pass  |

Deferred, with reason:

- Resource SSR serialisation (PRD §5.4 "optional"): no consumer until the adapters in M5.
- `store.field` revalidates every live field after any store write (one path walk each); only a changed field notifies. Marked `ponytail:` in `store.ts`; a node per path segment is the upgrade if a profile asks for it.
- Direct property access (`invoice.taxBasisPoints()`) is left to the compiler or an optional facade, as the PRD allows.

## M3 — incremental collections

Tests in `packages/delta/src/collections/collections.test.ts`. Engine in `collections/core.ts` (no imports), binding in `collections/index.ts`.

| Requirement                                               | Test (name starts with)                                                                                                                                        | State |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| COL-01 lookup, row handles                                | A-21, A-22                                                                                                                                                     | pass  |
| COL-02 insert, patch, remove                              | A-21                                                                                                                                                           | pass  |
| COL-03 `map`                                              | A-24 A-25                                                                                                                                                      | pass  |
| COL-04 `filter`                                           | A-24 A-25; A-29                                                                                                                                                | pass  |
| COL-05 `sum`, `count`                                     | A-26 A-28                                                                                                                                                      | pass  |
| COL-06 `average`                                          | A-26 A-28                                                                                                                                                      | pass  |
| COL-08 `groupBy` + aggregate                              | A-27                                                                                                                                                           | pass  |
| COL-13 `replaceAll`, reset                                | A-21; random operations                                                                                                                                        | pass  |
| COL-14 disposal, cold activation, release when unobserved | A-29; COL-14 ADR-28 release                                                                                                                                    | pass  |
| COL-15 operator chain                                     | random operations (`filter -> groupBy -> sum`)                                                                                                                 | pass  |
| A-21 mutations, duplicate, rekey, reset                   | A-21                                                                                                                                                           | pass  |
| A-22 snapshot stability                                   | A-22                                                                                                                                                           | pass  |
| A-23 normalised net change                                | A-23                                                                                                                                                           | pass  |
| A-24 filter entry and exit                                | A-24 A-25                                                                                                                                                      | pass  |
| A-25 identical map output                                 | A-24 A-25                                                                                                                                                      | pass  |
| A-26 exact sums, count, empty, overflow                   | A-26 A-28                                                                                                                                                      | pass  |
| A-27 group move                                           | A-27                                                                                                                                                           | pass  |
| A-28 numeric policy                                       | A-26 A-28; ADR-27                                                                                                                                              | pass  |
| A-29 lazy cold and warm                                   | A-29                                                                                                                                                           | pass  |
| A-30 no full scan for a sparse change                     | A-30 T-03: 100 patches at 100,000 rows cost 100 predicate and 200 selector calls                                                                               | pass  |
| TX-05 duplicate key, overflow                             | A-21, A-26 A-28                                                                                                                                                | pass  |
| TX-06 derived error is recoverable                        | TX-06                                                                                                                                                          | pass  |
| UNI-01 collection aggregate in a computed                 | A-20 PRD §16 (25000 / 24500 / 4410 / 28910)                                                                                                                    | pass  |
| Reference comparison                                      | 10,000 seeded operations in five runs, with batches, checked after every commit against `collectionReference` and against a mirror built from `subscribeDelta` | pass  |
| Conformance op-log                                        | `packages/delta/conformance/collections-v1.json`, regenerated and compared by the "conformance" test (`DELTA_WRITE_CONFORMANCE=1` to rewrite)                  | done  |

Measured (`bun run bench:delta`, `node benchmarks/delta/aggregate.ts`; Apple M5 Max, median of 7):

| Workload                                                            | Bun 1.4.5 | Node 24.17.0 |
| ------------------------------------------------------------------- | --------: | -----------: |
| B-05 2,000 single-row updates + read total, 100,000 rows: full scan |  293.7 ms |     298.9 ms |
| same through a Delta collection                                     |   0.60 ms |      1.06 ms |
| T-03 full scan / Delta (target 10×)                                 |      488× |         281× |
| Delta / hand-maintained mutable total                               |       18× |          10× |
| B-06 cold build of a sum, 100,000 rows                              |    1.5 ms |       2.0 ms |
| B-06 `replaceAll` with every row changed and a live sum             |     16 ms |        36 ms |
| B-07 patch through `filter -> groupBy -> sum`, per update           |   0.45 µs |      0.89 µs |
| B-09 patch then full `snapshot()`, per update                       |    389 µs |       286 µs |

B-06 dense updates at 100,000 rows with a live `filter -> groupBy -> sum` (ms):

| Rows changed | Patch each row in one batch, Bun / Node | `replaceAll`, Bun / Node |
| ------------ | --------------------------------------: | -----------------------: |
| 1%           |                             0.28 / 0.56 |               6.7 / 15.2 |
| 10%          |                               2.1 / 3.5 |               9.4 / 13.7 |
| 50%          |                              9.8 / 14.5 |              12.4 / 22.2 |
| 100%         |                             17.8 / 24.8 |              16.7 / 30.4 |

Row-by-row maintenance wins until nearly every row changes; at 100% the two meet. A global predicate change is a new predicate, so the view is rebuilt from every row: 5.8 ms (Bun), 17.6 ms (Node) for `filter -> groupBy -> sum`. That cost is O(n) by design (PRD §6.2).

T-04, TanStack DB 1.0.0-rc.1.10 (`benchmarks/delta/tanstack.ts`, `results/tanstack-*.json`): `where quantity > 2 -> groupBy department -> sum(amount)`, 2,000 single-row updates each followed by a read of one group, same rows and updates, sums of all reads equal.

| Rows    | Delta update, Bun / Node | TanStack DB update, Bun / Node | Delta setup, Bun / Node | TanStack DB setup, Bun / Node |
| ------- | -----------------------: | -----------------------------: | ----------------------: | ----------------------------: |
| 1,000   |           0.27 / 0.41 µs |                 13.0 / 14.5 µs |            0.3 / 0.3 ms |                  2.0 / 2.7 ms |
| 10,000  |           0.22 / 0.32 µs |                 11.5 / 15.1 µs |            1.3 / 2.0 ms |                14.5 / 23.8 ms |
| 100,000 |           0.52 / 0.92 µs |                  8.8 / 19.6 µs |          12.4 / 29.6 ms |                  126 / 274 ms |

T-04 target is at most 1.5× TanStack DB's update time; Delta is at 0.02–0.06×. Scope of the claim: this one query shape, in-memory, through each library's ordinary mutation call. TanStack DB's update also runs its optimistic-transaction and sync machinery, which Delta does not have. Memory was not measured. Sorted and joined queries are compared in M4.

T-01 after M3: M3 added two exported helpers off the hot paths (`tracking()` in `graph.ts`, `owned()` in `scope.ts`). An A/A/B run on V8 (8 process samples per arm, lowest per case, against alien) read 1.18 and 1.19 without them and 1.17 with them, so they cost nothing measurable. The same data puts run-to-run spread at about ±0.03: single `bench:delta` runs have read 1.19, 1.20 and 1.22. T-01 on V8 is at the 1.20× line, not clear of it. After the liveness hook for the release rule was added to `graph.ts`, `bench:delta` read 0.81× (JavaScriptCore) and 1.21× (V8): inside that spread.

Strict selectors are built: `collection({ strict: true })`, test "ADR-28 strict". Releasing a derived view a tick after its last subscriber leaves is built to the rule in ADR-28, test "COL-14 ADR-28 release".

## M4 — ordered views, joins, transactions

Tests in `collections/advanced.test.ts` and `transaction.test.ts`. Decisions in [ADR-30](../decisions/ADR-30-delta-ordered-views-joins-transactions.md).

| Requirement                            | Test (name starts with)                                                                                                                                    | State                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| COL-07 `min`, `max`                    | A-32                                                                                                                                                       | pass (removal of the last extreme rescans, ADR-30)                                                 |
| COL-09 `sortBy`                        | A-31                                                                                                                                                       | pass (array splice, not O(log n), ADR-30)                                                          |
| COL-10 `distinct`                      | A-33                                                                                                                                                       | pass                                                                                               |
| COL-11 inner and left `join`           | A-34 A-35                                                                                                                                                  | pass                                                                                               |
| COL-12 window, `limit`                 | A-36                                                                                                                                                       | pass (O(count) per change, ADR-30)                                                                 |
| Float mode (§6.4)                      | COL-05 float mode                                                                                                                                          | pass                                                                                               |
| A-31 stable sort ties                  | A-31                                                                                                                                                       | pass                                                                                               |
| A-32 min/max deletion, duplicates      | A-32                                                                                                                                                       | pass                                                                                               |
| A-33 distinct reference counts         | A-33                                                                                                                                                       | pass                                                                                               |
| A-34 inner join multiplicity           | A-34 A-35                                                                                                                                                  | pass                                                                                               |
| A-35 left join placeholder transitions | A-34 A-35                                                                                                                                                  | pass                                                                                               |
| A-36 window boundary changes           | A-36                                                                                                                                                       | pass                                                                                               |
| A-37 staged read, commit               | A-37 TX-03                                                                                                                                                 | pass                                                                                               |
| A-38 abort, A-39 no observer leak      | A-38 A-39                                                                                                                                                  | pass for `subscribe` and `subscribeDelta`; an effect may re-run once with restored values (ADR-30) |
| A-40 mixed and nested policy           | A-40 TX-04                                                                                                                                                 | pass                                                                                               |
| A-41 derived error during commit       | A-41 TX-06                                                                                                                                                 | pass                                                                                               |
| A-42 async rejection                   | A-42 TX-08                                                                                                                                                 | pass                                                                                               |
| TX-03, TX-04, TX-05, TX-06, TX-08      | as above                                                                                                                                                   | pass                                                                                               |
| TX-09 no cross-request state           | TX-09                                                                                                                                                      | pass                                                                                               |
| Reference comparison                   | 10,000 seeded operations on two collections, checked after every commit: sorted order, a window, a filtered top-1, min, max, distinct, inner and left join | pass                                                                                               |

Measured at 100,000 rows (Apple M5 Max, median of 7):

| Workload                                                     | Bun 1.4.5 | Node 24.17.0 |
| ------------------------------------------------------------ | --------: | -----------: |
| B-07 patch that moves a row in a sorted view + read top 10   |   12.6 µs |      13.8 µs |
| B-07 `min`: patch a row that is not the minimum              |   0.14 µs |      0.27 µs |
| B-07 `min`: remove the only minimum (rescan)                 |   0.48 ms |      0.43 ms |
| B-08 join, one department per item: patch an item            |   0.75 µs |      1.14 µs |
| B-08 join fan-out: patch a department matched by 2,000 items |   0.37 ms |      0.48 ms |
| B-12 batch of 10 patches with a live sum                     |    1.8 µs |       2.6 µs |
| B-12 transaction of 10 patches, committed                    |    2.7 µs |       3.4 µs |
| B-12 transaction of 10 patches, rolled back                  |    4.5 µs |      12.8 µs |

T-04 with sorted queries, TanStack DB 1.0.0-rc.1.10 given the BTree index it recommends for each query (`benchmarks/delta/tanstack.ts`), per update, Bun / Node:

| Query, rows                      |          Delta |    TanStack DB |    Delta setup | TanStack DB setup |
| -------------------------------- | -------------: | -------------: | -------------: | ----------------: |
| where → groupBy → sum, 100,000   | 0.60 / 0.90 µs |  9.1 / 18.7 µs | 12.8 / 27.1 ms |      145 / 310 ms |
| orderBy desc → limit 10, 1,000   |   1.1 / 2.0 µs | 14.2 / 17.9 µs |   0.3 / 0.3 ms |      0.9 / 1.3 ms |
| orderBy desc → limit 10, 10,000  |   1.8 / 2.2 µs | 14.6 / 21.6 µs |   1.9 / 3.0 ms |      4.2 / 8.8 ms |
| orderBy desc → limit 10, 100,000 | 12.5 / 14.1 µs | 41.3 / 61.4 µs | 20.1 / 35.8 ms |     58.4 / 148 ms |

T-04 (at most 1.5× TanStack DB) holds on both queries. The sorted view's cost grows with row count (the array splice) where TanStack DB's stays nearly flat, so the gap narrows from 0.08× at 1,000 rows to 0.30× at 100,000 and would close somewhere above that.

B-08 with skew: half of 100,000 items share one join value that five departments also carry (300,000 output rows, 250,000 of them from that value):

| Workload                                   | Bun 1.4.5 | Node 24.17.0 |
| ------------------------------------------ | --------: | -----------: |
| Patch an item with 5 matches               |    1.1 µs |       1.5 µs |
| Patch a department matched by 50,000 items |    6.4 ms |      10.9 ms |
| Cold build of the 300,000 pairs            |     67 ms |       136 ms |

Cost follows output size: 0.13–0.22 µs per affected pair at a fan-out of 50,000, 0.18–0.24 µs at 2,000.

T-05, retained bytes per row at 100,000 rows (`benchmarks/delta/memory.ts`, heap after build minus before, best of 5):

| Structure                              | Bun 1.4.5 | Node 24.17.0 |
| -------------------------------------- | --------: | -----------: |
| The row objects alone (plain array)    |        56 |           64 |
| Collection, on top of its rows         |        68 |           37 |
| `filter` keeping every row             |        61 |           37 |
| `map` to a number                      |        68 |           37 |
| `sum`, `min`, `groupBy` with 50 groups |         0 |            0 |
| `sortBy`                               |        79 |           46 |
| `join`, one match per row              |       192 |          129 |
| A subscribed `row()` handle, per row   |     1,258 |        1,258 |

Memory is linear in retained rows and index entries; aggregates cost per group, not per row; nothing allocates a signal per row until a row is read. A subscribed row handle is the expensive item (a cell, a computed, a listener and their links): subscribing to every row of a large collection costs more than the collection, so a list should subscribe to `snapshot` or a window. Reducing the handle is a candidate for later work, not a gate.

Also covered since the first M4 pass:

- Conformance op-log for ordered views and joins: `packages/delta/conformance/ordered-joins-v1.json` (120 steps on two collections; sorted order, window, filtered top-1, min, max, distinct, inner and left join), kept current by the "conformance" test in `advanced.test.ts`.
- TX-09: test "TX-09" in `transaction.test.ts`, 20 interleaved requests each committing, aborting and misusing a transaction across awaits; each sees only its own state.
- T-01 after M4 (the transaction journal shares the existing write test): `bench:delta` read 0.83× (JavaScriptCore) and 1.22× (V8), the same band as before.

## M5 — framework adapters and devtools

Decisions in [ADR-31](../decisions/ADR-31-delta-framework-adapters.md). Browser fixtures run in Chrome through Playwright: `bun run --cwd packages/delta-react test:browser`, `bun run --cwd packages/delta-angular test:browser`.

| Requirement                                                | Where                                                                                                                     | State                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| §9.1 snapshot + invalidation contract                      | `observe`; `kernel.test.ts` "§9.1 observe"                                                                                | pass                                 |
| A-43 React stable snapshots, Strict Mode, abandoned render | `delta-react/fixture/run.ts`: every check runs under Strict Mode and without; abandoned render disposed after GC          | pass                                 |
| A-44 Angular lifecycle, zoneless, SSR, Angular to Delta    | `delta-angular/src/bridge.test.ts`; fixture: zoneless and zone, server render, hydration, `fromAngularSignal`             | pass                                 |
| A-45 Preact, Vue                                           | `delta-preact/src/adapter.test.ts`, `delta-vue/src/adapter.test.ts`; both browser fixtures                                | pass                                 |
| A-46 SSR concurrent isolation                              | server tests in delta-react, delta-preact and delta-vue (20 interleaved requests each)                                    | pass                                 |
| A-47 hydration matches                                     | browser fixtures for React, Preact, Vue and Angular: server markup kept, no hydration error, tree live afterwards         | pass                                 |
| A-48 subscription selectivity                              | React fixture: one row patch commits that row and the aggregates containing it, nothing else; equal value commits nothing | pass                                 |
| A-49 unmount disposal                                      | React fixture: view released and effect stopped after unmount. Angular fixture: view released after `destroy()`           | pass                                 |
| A-50 headless import                                       | `server.test.tsx` A-50 renders with no DOM                                                                                | pass                                 |
| §9.5 batched update, error path, remount                   | both fixtures (mount, unmount, mount again in the other mode)                                                             | pass                                 |
| §12 devtools                                               | `devtools.test.ts`: `inspect`, `trace`, `graph`, `label`, `whyUpdated`                                                    | pass (no all-nodes registry, ADR-31) |

B-10 / T-07, invoice list in production React 19.3.1, Chrome 159, one synchronous update through DOM commit (`bun run --cwd packages/delta-react bench`, 300 updates, 5 runs, heap collected before each; the browser clock resolves 0.1 ms):

| Rows   | Implementation                                           |  Mount |     p50 |    p95 |    p99 |
| ------ | -------------------------------------------------------- | -----: | ------: | -----: | -----: |
| 1,000  | memoised React (rows in state, total reduced in render)  | 0.7 ms |  0.1 ms | 0.2 ms | 0.2 ms |
| 1,000  | Delta, `useDeltaRow` per row                             | 0.9 ms | <0.1 ms | 0.1 ms | 0.2 ms |
| 1,000  | Delta, parent reads `snapshot`, memoised rows            | 0.6 ms |  0.1 ms | 0.2 ms | 0.2 ms |
| 10,000 | memoised React                                           | 3.8 ms |  0.8 ms | 0.9 ms | 1.2 ms |
| 10,000 | React floor: a do-nothing `useSyncExternalStore` per row | 4.5 ms |     n/a |    n/a |    n/a |
| 10,000 | Delta, `useDeltaRow` per row                             | 6.1 ms |  0.4 ms | 0.5 ms | 0.7 ms |
| 10,000 | Delta, `useDeltaValue(items.row(id))` per row            | 6.6 ms |  0.4 ms | 0.5 ms | 0.5 ms |
| 10,000 | Delta, parent reads `snapshot`, memoised rows            | 4.0 ms |  0.7 ms | 0.8 ms | 1.1 ms |

Every variant renders two components per update (three for the snapshot variant: parent, row, total).

Mount was 11.2 ms for the per-row pattern before the work recorded in ADR-31. What is left over memoised React at 10,000 rows:

- Rendering from `snapshot`: +0.2 ms. Mount parity; updates cost what memoised React costs.
- Per-row subscription: +2.3 ms, of which +0.7 ms is React's own cost of a subscription per row (the floor) and about +0.5 ms is Delta's `subscribeRow`, `get` and closures; the rest is hook bookkeeping in the adapter. Updates take about half the time.

T-07: update latency is better with per-row subscription at 10,000 rows (p95 0.5 ms against 0.9 ms) and equal at 1,000, where both are at the clock's resolution. No pattern regresses mount by more than 2.3 ms at 10,000 rows or 0.2 ms at 1,000.

Retained memory per row after the same work (ADR-30 table superseded for this row): a subscribed `row()` handle 604 B (was 1,258), a `subscribeRow` listener 229–252 B.

T-01 after the kernel `observe` listener: `bench:delta` read 0.80× (JavaScriptCore) and 1.21× (V8), the same band.

Angular to Delta bridge: `fromAngularSignal`, exercised in the Angular fixture (an Angular signal written by a click reaches a Delta computed rendered back through `toAngularSignal`).

B-13, invoice list, production React (`bun run --cwd packages/delta-react bench:hydrate`, `ROWS=1000` for the second table). Server render in Bun, state built outside the timed call, 60 interleaved runs. Hydration in Chrome 159, forced synchronous so the time is work rather than scheduler gaps, DOM reuse asserted. Medians.

10,000 rows:

| Implementation                                           | Server render | Hydrate |
| -------------------------------------------------------- | ------------: | ------: |
| memoised React                                           |       1.16 ms |  4.3 ms |
| React floor: a do-nothing `useSyncExternalStore` per row |       1.36 ms |  6.5 ms |
| Delta, `useDeltaRow` per row                             |       1.34 ms |  7.1 ms |
| Delta, parent reads `snapshot`, memoised rows            |       1.21 ms |  4.6 ms |

1,000 rows:

| Implementation               | Server render | Hydrate |
| ---------------------------- | ------------: | ------: |
| memoised React               |       0.10 ms |  0.9 ms |
| React floor                  |       0.13 ms |  1.2 ms |
| Delta, `useDeltaRow` per row |       0.12 ms |  1.3 ms |
| Delta, `snapshot`            |       0.12 ms |  1.0 ms |

Before the work below, the row hook took 2.2 ms to server-render and the first hydration figures (6.0 ms) were wall-clock times that included React's time-slicing gaps. Changes:

- The React hooks are chosen once per environment: on the server (no `window`) they read and return, with no `useMemo`, store object or `useSyncExternalStore`.
- `subscribeRow` does its one-time setup once per collection instead of per call, and a source collection no longer counts row subscribers (it is never released).
- A cold `sum` adds safe integers as numbers and switches a group to `bigint` only if a partial sum leaves the safe range; it was a `BigInt` conversion per row. Cold build of a 100,000-row sum: 1.45 ms to 0.51 ms (Bun). Exactness is unchanged (test "ADR-27: a cold build is exact…").

What is left is React's. Server render of the row hook is within noise of the React floor. Its hydration is 0.6 ms over the floor, and the floor itself is 2.2 ms over memoised React at 10,000 rows: React's cost of one subscription per row, which every state library that subscribes per row pays. Rendering from `snapshot` hydrates within 0.3 ms of memoised React. Below 1 ms is reached at 1,000 rows for server render in every variant, and for hydration with `snapshot`; at 10,000 rows React alone needs 1.2 ms and 4.3 ms.

Rejected after measuring: caching each row's store object (no gain), `useState` plus `useEffect` instead of `useSyncExternalStore` (6.7 ms, loses React's tearing protection), and registering a per-row setter during render (5.6 ms, but wrong when two components read the same key and leaks setters of unmounted rows).

B-13 startup and resource churn (`bun benchmarks/delta/startup.ts`):

| Measure                                                        | Bun 1.4.5 | Node 24.17.0 |
| -------------------------------------------------------------- | --------: | -----------: |
| Import of `@joinbud/delta` in a fresh process                  |    1.8 ms |       1.6 ms |
| Import of `@joinbud/delta/collections`                         |    2.0 ms |       2.1 ms |
| Resource created, loaded, superseded and disposed, sync loader |    2.6 µs |          n/a |
| Same, async loader                                             |    3.2 µs |          n/a |

Example apps: `apps/delta-react-invoice` and `apps/delta-angular-invoice`, the same invoice model (collection, store, maintained subtotal, sorted top three) in each. Both build with Vite. The Angular one compiles components in the browser, so its bundle carries the Angular compiler; an Angular CLI build would drop it.

Browser checks are part of `bun run test` through `scripts/delta/browser-all.ts`: the four adapter fixtures and a smoke test of both example apps. It needs Chrome or `CHROME_PATH`; `DELTA_SKIP_BROWSER=1` skips it with a printed warning. Standalone: `bun run test:delta:browser`.

Not done in M5: an Angular CLI (AOT) build of the example; Vue-to-Delta and Preact-Signals bridges (not asked for).

## M6 — native tooling

Decision and full numbers in [ADR-32](../decisions/ADR-32-delta-native-tooling.md).

| Requirement                                       | Where                                                                                | State                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------- |
| T-02 static plans 1.5–3× over the dynamic runtime | `benchmarks/delta/static-plan/measure.mjs` with `kernel-prototype.patch`: 1.08–1.47× | **not met**                                 |
| B-11 no-compiler against compiled graphs          | same measurement, hand-written plans standing in for compiler output                 | measured                                    |
| CMP-05 meaningful measured advantage              | follows T-02                                                                         | **not met**: no compiled plans are shipped  |
| CMP-01 runtime-only use                           | no package depends on the tooling                                                    | pass                                        |
| CMP-02 compiled matches reference                 | nothing is compiled                                                                  | not applicable                              |
| CMP-03 conservative fallback                      | `crates/delta-analysis/tests/analyze.rs` "only_real_delta_imports_are_recognised"    | pass                                        |
| CMP-04 diagnostics point at user source           | same file, "positions_point_at_user_source…"                                         | pass (no source maps: nothing is rewritten) |
| CMP-06 no WASM, no mandatory Rust                 | by construction                                                                      | pass                                        |
| CMP-07 editor integration                         | not started                                                                          | open                                        |
| `joinbud delta explain`                           | `crates/joinbud-cli/tests/delta.rs`: output, JSON, exit status                       | pass                                        |
| DELTA-001–004                                     | `analyze.rs` "run_time_errors_are_reported_before_run_time"                          | pass                                        |

Commands: `cargo test -p delta-analysis -p joinbud-cli`, `joinbud delta explain crates/delta-analysis/fixtures/invoice.ts`.

## M7 — release preparation

Decisions in [ADR-33](../decisions/ADR-33-delta-integration-and-release.md); steps in [docs/delta/release.md](../delta/release.md).

| Deliverable                                 | Where                                                                                                                                     | State                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| A-57 package exports and bundle isolation   | `scripts/delta/pack-smoke.ts`: packed tarballs installed in a fresh project, scalar bundle free of collection, store and transaction code | pass                        |
| A-58 package and type checks in a fresh app | same script: type-checked under `bundler` and `nodenext`, run in Node                                                                     | pass                        |
| A-59 numeric and selector documentation     | `apps/docs/content/docs/delta/index.md`, `collections.md`                                                                                 | done                        |
| A-60 raw benchmark reproduction             | `benchmarks/delta/report.ts` regenerates `apps/docs/content/docs/delta/performance.md` from `benchmarks/delta/results`                    | done                        |
| Guides with checked examples                | `apps/docs/content/docs/delta/*.md` (docs site, module "Delta"); code in `apps/docs/examples/delta-*.ts`, checked by `examples:check`     | done                        |
| Migration notes                             | `apps/docs/content/docs/delta/migration.md`, backed by running `@joinbud/signals`' tests against Delta (14 of 19 pass)                    | done                        |
| Integration with JoinBud                    | ADR-33 §3: separate, no bridge; `@joinbud/signals` deprecated later                                                                       | decided                     |
| Licence and dependency review               | ADR-33 §2                                                                                                                                 | done                        |
| Name                                        | npm names free, `@joinbud` scope owned; trademark screen in ADR-33 §4: "Delta" alone is crowded, "JoinBud Delta" needs attorney clearance | screened, clearance pending |
| Version                                     | packages and the `delta-analysis` crate at the shared 0.4.0; `scripts/release.ts check` passes again                                      | done                        |
| `transaction`                               | ships, marked `@experimental`                                                                                                             | decided                     |
| Changelog                                   | entry text staged in `docs/delta/release.md`, added to `CHANGELOG.md` at release                                                          | staged                      |
| Release                                     | packages stay `private` until the name is cleared                                                                                         | waiting on clearance        |

Found while preparing: `combine`'s projection took spread arguments where `@joinbud/signals` passes the tuple, and a batch whose callback and listeners both threw dropped the listeners' errors. Both fixed (`kernel.test.ts`). The `delta-analysis` crate at version 0.0.0 had made `scripts/release.ts check` fail since M6; it now carries the shared version. The machine was recorded as Apple M1 Max in earlier Delta records; the results files say Apple M5 Max, and the records now do too.

## After M7 — Rust port

Decision and numbers in [ADR-34](../decisions/ADR-34-delta-rust-port.md).

| Deliverable                                                     | Where                                                                                  | State                                                     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Collection engine in Rust                                       | `crates/joinbud-delta/src/collections.rs`                                              | done                                                      |
| Kernel in Rust                                                  | `crates/joinbud-delta/src/kernel.rs`                                                   | done                                                      |
| Kernel conformance log                                          | `packages/delta/conformance/kernel-v1.json`, written by `kernel.test.ts` "conformance" | done                                                      |
| Replay of all three logs                                        | `crates/joinbud-delta/tests/conformance.rs`; mutation-tested                           | pass                                                      |
| Rust against JavaScript                                         | `cargo run --release -p joinbud-delta --example bench`                                 | faster on collections, between Bun and Node on the kernel |
| Bindings, auto-tracking effects, transactions, devtools in Rust |                                                                                        | not started                                               |

## Host listeners

Decision in [ADR-46](../decisions/ADR-46-delta-host-listeners.md).

| Deliverable                                     | Where                                                                             | State                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------- |
| `hostListener`                                  | `packages/delta/src/scope.ts`; `kernel.test.ts` "hostListener"                    | pass                         |
| `useHostListener` for React and Preact          | browser fixtures of `packages/delta-react` and `packages/delta-preact`            | pass                         |
| The same call in JoinBud Native                 | `tests/fixtures/native/renderer/host-listener.test.mjs`                           | pass, at the worker protocol |
| `Scope` and `HostEvents` in Rust                | `crates/joinbud-delta/src/scope.rs`                                               | pass                         |
| Native host sends every key press to `document` | `packages/native/host/src/main.rs` "keys_reach_the_worker_with_and_without_focus" | pass                         |
