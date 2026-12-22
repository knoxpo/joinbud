# ADR-37: Feature caching, conflicts and notification

- Status: Accepted (built and tested)
- Scope: `packages/features/src/engine.ts`, `project.ts`, `evaluator.ts`, `definitions.ts`
- Source: JoinBud Features PRD, dependency graph, subscriptions and atomic updates
- Ledger: [Features ledger](../specification/features-ledger.md)

## Decision

**One immutable state.** An engine holds one frozen reference to the project configuration, the tenant configurations and a stamp per feature. Accepting a configuration replaces the reference, so a reader sees one whole revision.

**Stamps instead of cache clearing.** Accepting a configuration compares policies and gives a new stamp to the features that changed and to everything that depends on them. A scope reuses a cached decision while its stamps match. Arrival of the first configuration and a change of its expiry restamp every feature.

**Snapshots have stable identity.** `getSnapshot` returns the same object until `value` or `available` changes, which is what external-store adapters need. `evaluate` always reports the current revision.

**Delivery is queued.** All affected decisions are computed before the first listener runs. A change made inside a listener is delivered after the current round, so every listener sees changes in commit order. A listener that throws is reported through `onError` and affects nobody else, even if `onError` throws too. Disposing a scope or the engine also silences deliveries that are already queued.

**Conflicts are resolved by unique priority.** The highest-priority active member of an exclusion group wins. Equal priorities are an invalid manifest, not a tie to break. A group is decided as one step, and the dependency graph with every group collapsed must have no cycle, so the outcome does not depend on evaluation order.

## Consequences

- A pinned scope keeps its revision, as a server request needs.
- Moving time re-evaluates every feature that is read or subscribed in that scope.
- The engine never schedules a timer. The host calls `refreshTime` when a window or an expiry may have passed.

## Evidence

Tests whose names start with `A-08` and `A-09` in `packages/features/src/features.test.ts`, and the retention test `disposed scopes and subscriptions are released`.
