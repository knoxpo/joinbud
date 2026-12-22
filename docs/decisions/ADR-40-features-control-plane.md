# ADR-40: Feature control plane

- Status: Accepted (built and tested)
- Scope: `packages/features-server/src/{control,handler,memory,roles,testing}.ts`; `packages/features/src/analysis.ts`
- Source: JoinBud Features PRD 12, 13.2, 13.3, 16
- Ledger: [Features ledger](../specification/features-ledger.md)
- Related: [ADR-35](ADR-35-features-standalone-engine.md), [ADR-38](ADR-38-features-delivery.md)

## Decision

**The control plane is optional and has no server of its own.** It is a library that the host calls, or mounts as a function from `Request` to `Response`. The engine never needs it.

**One commit writes everything.** A `ControlStore` commits an audit entry together with the revision or draft it describes. The sequence number of the audit entry is the only version, so two actions can never both succeed on the same state, and no change exists without its entry. A failed commit starts again from the newest state. Within one process, actions of a scope wait for each other, and emergencies go first.

**Only `true` allows.** The host authenticates and authorizes. Any other answer, and any failure, denies, before storage is read. The scope comes from the URL and the actor from authentication, never from a body.

**Approval is for exact content.** It binds to a digest of the draft and its base. Editing removes approvals. Nobody approves a draft they worked on. Publication computes the digest again, and `verifyAudit` compares each publication with its reviews.

**A draft cannot undo what it has not seen.** It is published only while the content it started from is still the newest. Emergency actions do not count as content, so they do not invalidate a reviewed draft. A caller who states which content a draft was made from is refused if that is no longer the newest.

**Kill switches are kept apart from content.** Drafts cannot contain them. Publications and rollbacks carry them forward, and lifting one is an action of its own with its own permission. An emergency needs a reason but no review, and is published even when unrelated content no longer fits the definitions. The result names those problems. When a killed feature leaves the definitions, its switch cannot be part of a configuration, and engines with older definitions would turn the feature on. Publications are therefore refused until the switch is lifted.

**A schedule is a wish, not a permission.** When it is due, the permission of whoever scheduled it, the approvals and the base are checked again. A draft that fails loses its schedule, and the audit log says so.

**The audit log is a hash chain.** Each entry includes the hash of the one before it and of the whole revision it published.

## Consequences

- The chain does not detect that the newest entries were removed, or that somebody with write access to the database added or rewrote entries with new hashes. The host can keep the latest hash elsewhere.
- Simulation reveals policy, so a tenant's administrator needs `read` in the project for it.
- Denied requests are not in the audit log, because strangers could then fill it. `onDenied` reports them.
- Only a memory store is included. Adapters for databases are tested with `checkControlStore`.
- Client reports are unauthenticated statements about propagation, not proof of it.

## Evidence

- Tests: `packages/features-server/src/control.test.ts`. A table drives every method and route with failing, wrong and missing permissions.
- Independent review: three agents attacked governance, concurrency with storage, and HTTP. Their 19 confirmed defects each have a regression test. The most serious were a kill switch that was lost while its feature was missing from the definitions, and an emergency time that engines refused.
- `checkControlStore` rejects eleven plausible adapter mistakes, which are part of the tests.
- Rollout warnings are compared with real assignments of 400 people for 400 random pairs of rollouts.
