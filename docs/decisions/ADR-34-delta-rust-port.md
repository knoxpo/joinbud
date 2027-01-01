# ADR-34: Delta for Rust

- Status: Accepted (built; checked against the JavaScript conformance logs). Not published, like the npm packages.
- Scope: `crates/joinbud-delta`; the conformance logs in `packages/delta/conformance`
- Source: Delta plan, "After M7": port the collection engine, then the kernel, validated by replaying the conformance logs
- Related: [ADR-26](ADR-26-delta-standalone-kernel.md), [ADR-29](ADR-29-delta-graph-algorithm.md), [ADR-30](ADR-30-delta-ordered-views-joins-transactions.md)

## Decision

A dependency-free crate with two modules:

- `collections`: `Collection`, views and every operator of the JavaScript engine (`filter`, `map`, exact and floating-point sums, `group_by`, `distinct`, `min`, `max`, `sort_by`, `limit`, `join`, `left_join`), with the same semantics: rows in insertion order, sort ties by key, join placeholders that leave on the first match and return after the last.
- `kernel`: `Signal`, `Computed`, `batch`, `untracked`, and `subscribe` that tells a subscriber once per batch when its value differs from the last one it was told.

Both are single-threaded (`Rc`, `RefCell`), as the JavaScript engine is. Rows are `Clone + PartialEq`; large rows should be `Rc<Row>` so clones are cheap.

## Conformance

The JavaScript tests write three logs and fail if a committed copy is stale; the Rust tests replay them and compare the state after every step:

| Log                     | Covers                                                                                                                                                                                   | Size              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `collections-v1.json`   | inserts, upserts, patches, removes, clears and `replaceAll` through `filter -> groupBy -> sum` and a total                                                                               | 300 ops           |
| `ordered-joins-v1.json` | two collections: sort order, a window, a filtered top 1, `min`, `max`, `distinct`, inner and left join                                                                                   | 120 batched steps |
| `kernel-v1.json` (new)  | 30 random graphs whose computeds read a data-dependent subset in a data-dependent order: writes, batches, subscribes, unsubscribes and reads, with every node's value and every delivery | 1,200 steps       |

The kernel log was added for the port. Its values come from the reference evaluator; its deliveries are what the JavaScript kernel delivered, checked against those values.

The replay was mutation-tested: breaking a group's running total, the sort tie-break, or the "A then B then A in one batch is no change" rule each made exactly the log that covers it fail.

## Differences from JavaScript

|                      | JavaScript                                                            | Rust                                                                                 |
| -------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| View lifetime        | built on first read, released a tick after its last subscriber leaves | built when created, maintained until dropped                                         |
| Selector that fails  | its view reports the error on read and recovers on the next change    | a panic propagates; selectors are expected not to fail                               |
| Exact sums           | safe integers, `bigint` variant, `NaN` past 2^53                      | `i128` running total, read as `Option<i64>`                                          |
| Change notification  | net changes per batch (`subscribeDelta`)                              | each change as it happens (`subscribe`)                                              |
| Kernel               | effects, watches, scopes, `linkedSignal`, `combine`, `transaction`    | signals, computeds, batch, untracked, subscriptions; scopes and watches since ADR-46 |
| Computed that panics | error cached, retried when an input changes                           | panic propagates                                                                     |
| Deep graphs          | validation is iterative                                               | validation recurses once per level                                                   |

Each is a deliberate first-port simplification. None changes the results the conformance logs check.

## Performance

Apple M5 Max, `cargo run --release -p joinbud-delta --example bench`, against the JavaScript results in [performance](../../apps/docs/content/docs/delta/performance.md) for the same workloads (Bun 1.4.5 / Node 24.17.0). Another process was using the machine during the Rust runs, so treat the Rust figures as conservative.

| Workload                                             |    Rust | JavaScript, Bun | JavaScript, Node |
| ---------------------------------------------------- | ------: | --------------: | ---------------: |
| 2,000 single-row updates + read total, 100,000 rows  | 0.23 ms |         0.47 ms |          0.78 ms |
| Cold build of a sum, 100,000 rows                    | 0.20 ms |         0.51 ms |          0.44 ms |
| Patch through `filter -> groupBy -> sum`, per update | 0.41 µs |         0.37 µs |          0.64 µs |
| Sorted view: patch + read top 10, per update         |  8.2 µs |         13.1 µs |          14.3 µs |
| Kernel: chain of 50 computeds, subscribed, per write | 0.85 µs |         0.72 µs |          0.93 µs |

The kernel's first version took 3.2 µs per write. What got it to 0.85 µs, in order: values stored in typed nodes instead of a heap allocation per recomputation (to 1.5 µs); validation skipped for nodes no write has reached (to 1.3 µs); one concrete node type instead of dynamic dispatch on every visit (to 0.81 µs). Reusing dependency links in place, as the JavaScript kernel does, is kept for its correctness benefit (stale links are dropped) though it did not change the time.

Rust hashes keys with the standard library's SipHash, which resists hash flooding by untrusted keys; a faster hasher would help `group_by` but is not used for that reason.

## Not done

- Bindings between the collections and the kernel (a collection view as a signal); JavaScript has them.
- Auto-tracking effects, `transaction` and devtools in Rust. Scopes, `watch` and host listeners were added later ([ADR-46](ADR-46-delta-host-listeners.md)).
- Thread-safe variants.
- Publication on crates.io, which waits on the same name clearance as the npm packages (ADR-33).
