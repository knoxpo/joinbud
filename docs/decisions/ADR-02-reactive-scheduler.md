# ADR-02: Reactive scheduler, exceptions, equality and disposal order

- Status: Accepted
- PRD: §23.2 item 2, §7, D-08
- Detail: [reactivity guide](../reactivity.md)

## Context

Signals, computed values and effects need fixed rules for dependency tracking, equality, batching, exception delivery and cleanup order before DI, React and forms build on them.

## Decision

Implemented in `packages/signals/src`:

- Reads are tracked only in the current synchronous computation. `peek()` and `untracked(fn)` suspend tracking. No collector survives an `await`.
- Writes compare with `Object.is` by default; equal writes keep the existing reference. Writes inside a computation or comparator throw.
- Computed values are lazy and memoized, record the dependencies actually read (including before a throw), cache a thrown error and recover when an input changes. Reentrant reads report a cycle.
- Batches deduplicate observer work at the outermost boundary. A throwing batch keeps earlier writes, restores collector state, settles observers, then rethrows.
- Effects belong to an explicit reactive scope. Each scope has its own deduplicated microtask queue. A sibling's throw does not stop other callbacks; the scope's `onError` receives the failure or an aggregate.
- Deactivation and disposal run cleanups and finalizers in reverse registration order.
- `flushEffects(scope)` is the deterministic test flush. It reports failures synchronously and allows 100 requeue rounds before reporting a loop.

## Alternatives considered

- Eager push-based computed values: wastes work on unread branches and can publish intermediate states.
- Synchronous effects on every write: breaks batching and makes ordering depend on write order.
- A global scheduler: request and root isolation would need extra bookkeeping; per-scope queues give it directly.

## Consequences

Effects never run during React render. Test code flushes through `flushEffects` from `@joinbud/signals`, because the PRD's `@joinbud/testing` package does not exist yet (ADR-21).

## Evidence

- `bun test packages/signals` (`graph.test.ts`, `lifecycle.test.ts`, `signal.test.ts`): A-07 branch switching, A-08 diamond and equality, A-09 nested throwing batches.
- `bun run bench:signals`: raw data in `benchmarks/iteration-1.1/signals.json`.
