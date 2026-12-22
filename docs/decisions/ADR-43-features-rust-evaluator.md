# ADR-43: Feature evaluator for Rust

- Status: Accepted (built and tested)
- Scope: `crates/joinbud-features`
- Source: JoinBud Features PRD 5 and 13.2
- Ledger: [Features ledger](../specification/features-ledger.md)
- Related: [ADR-34](ADR-34-delta-rust-port.md), [ADR-36](ADR-36-features-bucketing.md)

## Decision

**A second implementation proves the specification.** The crate is written from [the semantics](../../spec/features/v1/semantics.md), and replays the same fixtures as TypeScript. A rule that only one of them follows is a defect in the code or in the text.

**Only evaluation is ported.** `parse_manifest`, `parse_config`, `parse_tenant_config`, `evaluate` and `bucket` are pure functions. Providers, scopes, subscriptions and the control plane stay in TypeScript. The host keeps the state.

**The crate stays in this repository**, like the Delta port. It is not on crates.io.

**Its only dependency is `serde_json`.** Documents are checked while they are read, with the limits of the specification, because `serde_json` alone accepts repeated fields.

## Consequences

- A change of semantics needs a fixture, and both implementations in the same change.
- Both refuse the same documents, but may list different problems for one.

## Evidence

- `crates/joinbud-features/tests/conformance.rs` replays every fixture and fails if one is missing.
- An independent check compared both implementations with 80,000 random cases and 539 documents at the limits. Validity and all 356,964 decisions agreed. That comparison is not part of the repository.
- Of 64 deliberate faults, 62 made a test fail. The other two do not change a result.
