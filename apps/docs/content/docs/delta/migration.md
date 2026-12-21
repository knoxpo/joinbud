# Migrating from @joinbud/signals

Delta keeps the shape of `@joinbud/signals`: callable signals with `peek`, `subscribe`, `set`, `update` and `asReadonly`, and the same names for `computed`, `batch`, `untracked`, `linkedSignal`, `combine`, `mergeSignals`, `select`, `effect`, `watch`, `createReactiveScope` and `flushEffects`.

The JoinBud framework packages now run on Delta ([ADR-33](https://github.com/knoxpo/joinbud/blob/main/docs/decisions/ADR-33-delta-integration-and-release.md)), so new code imports from `@joinbud/delta`. There is no bridge to `@joinbud/signals`: the two are separate graphs, and a `@joinbud/signals` signal read inside a Delta computed is not tracked, nor the other way round. Move a feature's state over as a whole.

## Differences

|                                             | `@joinbud/signals`                                  | Delta                                                    |
| ------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------- |
| Detached write, `const { set } = s; set(1)` | works                                               | throws; call `s.set(1)`                                  |
| `effect` and `watch` outside `scope.run`    | allowed                                             | throws: they need an owner                               |
| `captureSignalReads`                        | exported (render-time capture for `@joinbud/react`) | [`captureReads`](/docs/api/delta/captureReads)           |
| Cycle error text                            | its own format                                      | `Reactive cycle: a -> b -> a`, by computed function name |
| Computed writes a signal                    | `…write during…`                                    | `A reactive computation cannot write a signal`           |

Measured by running `@joinbud/signals`' own test suite against Delta: 14 of 19 tests pass; the five that do not are the rows above plus one test that reads private internals ([ADR-33](https://github.com/knoxpo/joinbud/blob/main/docs/decisions/ADR-33-delta-integration-and-release.md)).

## What is new

- Collections with maintained aggregates, ordering and joins replace hand-written totals over `reactiveMap`.
- `store(...).field(...path)` replaces selecting one property out of a whole-object store.
- `observe(signal, notify)` reports failures and recoveries, which `subscribe` does not.

## From Preact Signals

`signal.value` becomes `signal()` to read and `signal.set(v)` to write; `computed`, `effect` and `batch` keep their names; `effect` needs a scope.
