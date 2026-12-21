# Migrating from @joinbud/signals

Delta keeps the shape of `@joinbud/signals`: callable signals with `peek`, `subscribe`, `set`, `update` and `asReadonly`, and the same names for `computed`, `batch`, `untracked`, `linkedSignal`, `combine`, `mergeSignals`, `select`, `effect`, `watch`, `createReactiveScope` and `flushEffects`. Runnable: [`apps/delta-docs-examples/migration.ts`](../../apps/delta-docs-examples/migration.ts).

`@joinbud/signals` and Delta stay separate for now, with no bridge; `@joinbud/signals` will later be deprecated in favour of Delta ([ADR-33](../decisions/ADR-33-delta-integration-and-release.md)). The two are separate graphs: a `@joinbud/signals` signal read inside a Delta computed is not tracked, and the other way round. Move a feature's state over as a whole.

## Differences

|                                             | `@joinbud/signals`                                  | Delta                                                    |
| ------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------- |
| Detached write, `const { set } = s; set(1)` | works                                               | throws; call `s.set(1)`                                  |
| `effect` and `watch` outside `scope.run`    | allowed                                             | throws: they need an owner                               |
| `captureSignalReads`                        | exported (render-time capture for `@joinbud/react`) | not provided; use `useDeltaValue`                        |
| Cycle error text                            | its own format                                      | `Reactive cycle: a -> b -> a`, by computed function name |
| Computed writes a signal                    | `…write during…`                                    | `A reactive computation cannot write a signal`           |

Measured by running `@joinbud/signals`' own test suite against Delta: 14 of 19 tests pass; the five that do not are the rows above plus one test that reads private internals ([ADR-33](../decisions/ADR-33-delta-integration-and-release.md)).

## What is new

- Collections with maintained aggregates, ordering and joins replace hand-written totals over `reactiveMap`.
- `store(...).field(...path)` replaces selecting one property out of a whole-object store.
- `observe(signal, notify)` reports failures and recoveries, which `subscribe` does not.

## From Preact Signals

`signal.value` becomes `signal()` to read and `signal.set(v)` to write; `computed`, `effect` and `batch` keep their names; `effect` needs a scope.
