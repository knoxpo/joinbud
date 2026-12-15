# Reactivity and ownership

## Synchronous reads and writes

A signal call records a read in the current synchronous computation. `peek()` and `untracked(fn)` suspend collection for the caller. Nested computed evaluations still collect their own inputs. No collector survives a callback return, exception or asynchronous continuation. Read-only views expose the same stored reference. Application code replaces mutable values explicitly.

Writes compare the candidate with the current value using `Object.is` by default. Equal writes preserve the existing reference. `update` obtains the previous value without capturing it. Computations and comparators must be synchronous and free of writes. A detected write during either operation is an error.

## Computations and composition

A computed value is lazy and memoized. Each evaluation records the dependencies it actually read, including reads before an exception. On the next invalidation it checks dependency versions and reevaluates only when necessary. A failed computation caches its exception and can recover when an input it read changes. Reentrant reads report the dependency cycle. Equal derived values retain the last accepted reference and version. A dirty mark alone cannot publish a changed value.

`select` projects one value with optional custom equality. `combine` reads a tuple in order and optionally projects its values. `mergeSignals` produces a read-only record of the supplied names and reuses the previous object while their values compare equal. Aggregates represent the latest snapshots. A linked signal remembers the previous source and effective value, including a manual override. A changed source runs its computation again so the application can preserve a still-valid selection or choose a replacement. Manual writes never write back to the source. Supply explicit source and output type arguments when TypeScript must infer the output from a callback that also reads its previous value, for example `linkedSignal<string[], string>(...)`.

## Detached members

A signal is one function: calling it reads the value. That call and `set` are bound to the signal and can be passed around on their own, for example `onChange={draft.set}` or the signal itself as a `getSnapshot`. The other methods (`peek`, `subscribe`, `update`, `asReadonly`) are shared by every signal and find theirs through the call, so they must be called on the signal: `draft.update(fn)`. `useSignalValue` binds `subscribe` and `peek` for React's external store.

Form controls keep every method on the control: call `field.setValue(next)`.

## Batches and observers

Values change synchronously. Even inside a batch, an explicit read sees coherent derived values from all preceding writes. The outermost batch deduplicates pending observer work. Value subscribers receive the settled value only when it differs from their last delivery. Unsubscription is idempotent and suppresses queued delivery. A throwing value observer leaves unrelated observers runnable; synchronous notification reports callback errors after the queue settles.

A throwing batch retains earlier writes. Collector and batch state are restored, then pending observers settle before the exception is reported. Nested batches have a single notification boundary. Async callbacks cannot extend this boundary across an await.

Explicitly owned effects schedule a deduplicated microtask at activation or after a change. A reaction records the dependencies a callback reads, checks their versions before rerunning and detaches on disposal. Watch records only the source reads. Its callback and user cleanup run untracked. Core effects use their scope's scheduler independently of React commits. Scope-specific lifecycle, cleanup and test-flush rules belong with the lifecycle implementation.

## Acceptance evidence

| Check | Executable observation                                                                                                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A-07  | Switch a computed between two branches, edit the old branch, then edit an untracked input. Verify the computation count and subscription history.                                          |
| A-08  | Build a diamond and observe its final sum. Change a source while a selected value remains equal. Verify coherent reads, reference reuse and the exact delivery count.                      |
| A-09  | Write during nested batches, read explicitly before their outer exit and throw. Verify the retained value, settled notification count and successful subsequent subscriptions and updates. |

The [v1.4 PRD](specification/v1.4/Joinbud_PRD.md) describes the reactive contract in §7 and A-07–09.

## Scope lifetime and error delivery

A new scope is inactive. Register effects and watches synchronously inside `scope.run`, then call `activate`. Each active period starts with a fresh observation. Deactivation detaches subscriptions and invokes cleanups in reverse registration order. Disposal also runs finalizers in reverse registration order. Each scope owns its own scheduling queue.

A queued job checks whether an observed value changed. Callbacks in one microtask settle even if a sibling throws. The scope's `onError` receives the failure or an aggregate after the queue drains. Without one the failure is reported to the page's global `error` event, or logged where no document exists; it is never rethrown from the microtask. An explicit `flushEffects(scope)` reports failures synchronously. A single flush permits up to 100 rounds of requeued work before reporting a loop.
