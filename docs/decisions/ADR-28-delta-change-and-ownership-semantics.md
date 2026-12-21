# ADR-28: Delta change, snapshot and ownership semantics

- Status: Proposed (subscription and scope rules built in M1; collection rules decided for M3)
- Scope: `packages/delta`
- Source: Delta PRD §4.3, §6.1, §6.2, §7, §8, D-03, D-09, D-14

## Built in M1

- A write is synchronous. `subscribe` listeners run after the outermost `batch`, in subscription order, untracked. A listener that writes is settled in a later round of the same flush; 1,000 rounds is an error.
- A listener sees a value only when it differs from the last one it was given, under the node's own equality. `A -> B -> A` inside one batch publishes nothing (TX-02).
- A failing listener does not stop the others; the write throws the error, or an `AggregateError` for several. If the batch callback itself throws, its error wins.
- `effect` and `watch` belong to the scope that was running when they were created. They start on `activate`, stop on `deactivate` or `dispose`, and are delivered by the scope's scheduler: a promise microtask by default, `flushEffects(scope)` for deterministic tests. Tests never await a microtask to observe an effect.
- A scope with a `parent` is disposed with it and removes its registration when disposed first.
- Signals and computed values are not registered with a scope. An unobserved computed holds no subscription on its inputs and is reclaimed by the garbage collector.

## Decided for M3

- An operator (`filter`, `map`, `sum`, …) is owned by the scope active at creation, or by an explicit `dispose()`. Creating one inside a tracked read throws in development: it would be rebuilt on every run.
- Operators consume raw changes immediately. Public `subscribeDelta` listeners receive net changes per key after the outermost batch (insert then remove of an absent key is nothing). The per-batch buffer exists only while such a listener does.
- One revision counter per collection, a JavaScript number that throws at `Number.MAX_SAFE_INTEGER`. Version-gap detection and replay wait for a cross-process transport.
- `row(key)` and `field(key, property)` handles are cached for present keys and dropped on remove. A handle for an absent key is not cached, so probing keys retains nothing.
- Row selectors and predicates run untracked. A development build throws when one reads a signal; production pays nothing.
- A lazily active operator needs to know when its output gains or loses its last subscriber. The kernel already tracks this (`LIVE`); M3 exposes it to `collections/` as an internal hook, not a public export.
