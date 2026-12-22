# ADR-36: Rollout bucketing

- Status: Accepted (built; checked against vectors from an independent implementation)
- Scope: `packages/features/src/bucket.ts`; `spec/features/v1/conformance/rollouts.json`
- Source: JoinBud Features PRD, deterministic rollouts
- Ledger: [Features ledger](../specification/features-ledger.md)

## Context

The PRD proposes 32-bit FNV-1a over the rollout key and identity. FNV-1a mixes its last bytes poorly, and sequential identifiers differ only in their last bytes.

Measured with sequential identifiers and pairs of unrelated 10% rollouts, the share of one cohort that was also in the other ranged from 0% to 35% with plain FNV-1a. Independent rollouts should give 10%. A second check with other identifiers found a smaller effect in the same direction, 5% to 15%.

## Decision

Apply the murmur3 32-bit finalizer to the FNV-1a hash, and name the result `fnv1a32-fmix32-v1`. The algorithm name is itself the first hashed field.

Every field is preceded by its length in bytes as a big-endian 32-bit integer, so `ab` + `c` and `a` + `bc` differ. Text is hashed as UTF-8 without normalization. Text with half a surrogate pair is rejected earlier, because languages disagree about encoding it.

## Consequences

- In the two checks the overlap became 9% to 11% and 8% to 12%.
- Buckets cannot be compared with those of a system that uses plain FNV-1a.
- Any change to the algorithm reassigns users and needs a new name.
- It is not cryptographic. A rollout is not an access control.

## Evidence

- `conformance: buckets` compares 217 vectors that a separate Python implementation produced, including non-Latin, combining, astral and NUL text.
- `two rollouts over sequential identifiers are independent` checks all pairs of 12 rollouts over 20,000 identifiers.
- Removing one multiplication of the finalizer makes five tests fail.
