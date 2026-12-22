# ADR-35: Standalone feature engine

- Status: Accepted for the core (built and tested). Adapters, providers and the control plane have their own records.
- Scope: `packages/features`; `spec/features/v1`
- Source: JoinBud Features PRD 1 to 8, 20.2
- Ledger: [Features ledger](../specification/features-ledger.md)
- Related: [ADR-36](ADR-36-features-bucketing.md), [ADR-37](ADR-37-features-invalidation.md)

## Context

Feature management has to be usable by an application that uses nothing else from JoinBud, and the same inputs have to give the same decision in every language. The PRD leaves several rules open or contradictory.

## Decision

**Boundary.** `@joinbud/features` has no dependencies and uses no host API: no clock, no random numbers, no network, no DOM or Node types in its build. The host passes time and identity in. Behavior is defined by `spec/features/v1/semantics.md` and its fixtures, not by the TypeScript code.

**Kind and purpose are separate.** A kind (Boolean, variant, string, number, JSON) decides which values are valid. A purpose is descriptive, with one exception: a default-on `operational` Boolean feature must say what happens before configuration arrives.

**Denials come before values.** Expiry, kill switch, window, eligibility, entitlement, tenant denial and capabilities are tested before any value is chosen, so no source of values can bypass one. Values are then tried in this order: build, development override, enforced, environment, tenant, preference, rules, default.

**Unavailable is not off.** A denied feature returns `safeDefault`, never `default`, and callers can tell the two apart by `available`.

**Unknown never grants.** A comparison with a missing or wrongly typed attribute is unknown, including `ne`.

**Unknown fields are rejected.** An older build must not skip a restriction that it does not understand.

**Configuration support is a separate import.** `createFeatures({ project: configured('shop') })` accepts configuration. Without `configured`, targeting, rollouts and their validation are not bundled.

**The host names the tenant.** `apply(document)` accepts only project configuration and `apply(document, tenantId)` only that tenant's, so a tenant cannot supply project configuration by omitting a field. A feature that waits for configuration also waits for its tenant's. A forgotten tenant leaves its revision number behind, so that an older document cannot return.

**Issues are a path and a code.** They carry no prose, which keeps the client small and never echoes a rejected value.

## Consequences

- The PRD's `app.home` example tests the beta channel in `eligibility`, which would deny the home page to every stable user. The channel test belongs in `labs.channels`. A fixture covers the stable user.
- The PRD's key grammar rejects its own `app.pageSize`, and Vite cannot define keys that contain hyphens. Keys are camel case segments.
- New optional fields need a new schema version.
- A host has to supply an empty configuration for a tenant without policies if a feature waits for it. Forgotten tenants cost one number each until the engine is disposed.
- `project` takes the result of `configured`, not text.

## Evidence

- Fixtures: `bun test packages/features/src/conformance.test.ts`. The expected decisions were written by hand from the specification.
- Mutation: 26 deliberate faults in conditions, boundaries, precedence, authority, tenant isolation, validation and invalidation each made at least one test fail.
- Independent review: two rounds attacked semantics, state and trust boundaries. Nineteen defects were reproduced and fixed, each with a regression test. In the second round, 45,000 random sequences of operations agreed with an evaluator written separately from the specification. The most serious was a repeated-field check built on a regular expression, which engines abandon on strings of about 2 MB, so a document could hide a kill switch. It is now a plain scan.
- Size: a Boolean-only client was 11,044 bytes minified and gzipped before configuration support became a separate import and issues lost their prose. The limit is 8,192 bytes, checked by the A-15 test, which also proves that bucketing is absent from that bundle.
- Speed on one Apple silicon machine, with 1,000 features of ten rules each: a cached read takes 16 ns, a first evaluation 0.5 microseconds at the 95th percentile, and building the engine from nothing 9 ms. Other machines will differ.
