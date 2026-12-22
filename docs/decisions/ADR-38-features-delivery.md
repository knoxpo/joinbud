# ADR-38: Feature providers, modules and projections

- Status: Accepted (built and tested)
- Scope: `packages/features/src/{providers,orchestration,labs,hydration}.ts`; `packages/features-server`
- Source: JoinBud Features PRD 9, 11, 12.1, 13.1
- Ledger: [Features ledger](../specification/features-ledger.md)
- Related: [ADR-35](ADR-35-features-standalone-engine.md), [ADR-37](ADR-37-features-invalidation.md)

## Decision

**A connection offers, the engine decides.** `connect` moves documents from a provider to `apply` and reports a status. It cannot change a decision in any other way, so a failing provider leaves the last good configuration in effect. Everything a provider or a cache returns is validated like any other input.

**Patches are repaired by a full load.** A patch applies only to its exact base revision. Any gap loads the complete document.

**Status does not claim more than was observed.** `ready` needs a document from the provider that is the one in effect. A stored configuration alone is `stale`. An "unchanged" answer stands for the document last returned, which is offered to the engine again. A connection that knows of a newer revision than it has is `degraded`, and hearing the old one again does not renew the time of its last sync. An offline client does not learn of a new kill switch, and the documentation says so.

**An update that cannot be used is asked for again.** This covers gaps, refused documents, patches with unknown fields, and updates that arrive while a load is under way. A replica that still lags behind an announced revision, or behind the engine, is asked again with growing delays. While loads fail, updates do not cause extra ones.

**A lost subscription is retried on its own schedule.** Loads that succeed do not hide that push updates stopped.

**Modules are chosen, then loaded.** `featureModule` decides before it calls a loader and offers policy only the loaders registered in code. `activateFeature` prepares a replacement before it releases the old instance. A denial releases the active instance immediately, without waiting for a load that may hang.

**A projection carries values, not reasons.** `projectFeatures` includes the value and the status of features marked `client-resolved` or `server-resolved`. Unmarked features are server-only. The projection names its manifest, environment, tenant and, if the host supplies one, its audience, and `hydrateFeatures` refuses anything made for something else.

**Tenant revisions never go back.** The client remembers the highest tenant revision it saw, also after a projection from a server that has not loaded the tenant.

**The client never decides what it was not given.** A feature that is missing from the projection is unavailable. After hydration, `follow` hands only `client-resolved` features to a local engine. `clientConfig` refuses a configuration in which such a feature depends on a private one, because the client would then reach another decision than the server.

**A failed save returns to what was stored.** Each save contains its own choice and those already stored, never one that is still waiting. When the host replaces the preferences or the user of a scope, choices still waiting are not stored, and a failed save does not undo the replacement. A save that has started cannot be recalled, so `save` must be bound to its user.

**Preferences merge only on request.** `mergePreferences` prefers the account over the anonymous choices. Nothing merges by itself, because only the host knows that both belong to one person.

## Consequences

- A projection belongs to one user. A page that contains one must not be cached for others.
- `audience` is a guard against mix-ups, not a signature. The server still authorizes every operation.
- A provider must settle its loads. Nothing is retried while a load is under way, so its transport needs a timeout.
- Disabling a feature does not unload its JavaScript module.

## Evidence

- Tests: `packages/features/src/runtime.test.ts` and `packages/features-server/src/index.test.ts`.
- Mutation: 16 deliberate faults in the provider, module and Labs code each made at least one test fail.
- Independent review: random models of activation (60,000 runs) and of connections (40,000 runs) with fake clocks, late and failing steps, and calls from inside listeners. It confirmed 32 defects, which were then fixed. The most serious were a feature that stayed active when it was denied during activation, a connection that never recovered from a provider that threw synchronously, and a patch that was lost when it arrived during a load.
- Second review, of the corrected code: 160,000 runs of the connection model and 150,000 of the activation model. It confirmed 17 more defects, each now covered by a regression test. The most serious was a save that could store one user's choices for another after the host switched the user of a scope.
