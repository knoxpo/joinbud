# JoinBud Gate semantics, version 1

This document defines what every implementation must decide. The TypeScript engine (`packages/gate/core`) and the Rust evaluator (`crates/joinbud-gate`) are held to it by the fixtures in [`conformance/`](conformance). The words must, must not and may are normative.

## 1. Documents

| Document              | Owner    | Contents                                                                  |
| --------------------- | -------- | ------------------------------------------------------------------------- |
| Manifest              | code     | feature keys, kinds, defaults, authority, visibility, dependencies        |
| Project configuration | policy   | kill switches, windows, eligibility, assignments, rules, segments         |
| Tenant configuration  | a tenant | denials and, where allowed, values                                        |
| Preferences           | a user   | choices by feature key                                                    |
| Context               | the host | identity, environment, channel, capabilities, attributes, evaluation time |

[`schema.json`](schema.json) describes the shape of the first three. The rules below that a schema cannot express are also part of validation.

- Data must be plain JSON. NaN, infinities, half surrogate pairs, accessors, symbols, functions, and the field names `__proto__`, `constructor` and `prototype` are rejected. `-0` is read as `0`.
- Unknown fields are rejected, never ignored: an older build must not silently skip a restriction it does not understand.
- Repeated object fields are rejected where the input is JSON text. An already parsed object no longer shows them.
- Limits: 10,000 features; 100 rules per feature; 256 conditions per tree, nested at most 8 deep; value schemas nested at most 16 deep; 1,000 list items, or 50,000 members of a segment; 4,096 UTF-8 bytes per string, including field names; 16 MiB per text document; a dependency chain of 256.
- Integers must be at most 2^53 - 1 in magnitude, so that every language represents them exactly.
- A rollout key must not be `__proto__`, `constructor` or `prototype`, because hosts store assignments under it.
- Feature keys are dot-separated segments matching `[a-z][a-zA-Z0-9_]*`. Names of variants and segments match `[a-zA-Z0-9][a-zA-Z0-9_-]*`. Keys must not be reused for another purpose.
- An invalid document has no effect. The previously accepted one stays in force.

### Accepting a configuration

A configuration is accepted only when it is valid, names the engine's project, environment and manifest, and has a larger revision than the accepted one of the same scope. The host states whether a document is the project's or a given tenant's; a document that says otherwise is refused. Every tenant has its own revision sequence. An engine that forgets a tenant's configuration keeps its last revision, and then accepts that revision or a larger one. A rollback is a new, larger revision with old content and `rollbackOf`.

Replacing a configuration is atomic: a reader sees the whole old revision or the whole new one.

## 2. Pipeline

One decision uses one manifest, one project configuration, at most one tenant configuration, one context and one evaluation time. The first step that denies ends the evaluation and supplies the reason.

| Step | Test                                                                                       | Reason when it denies |
| ---- | ------------------------------------------------------------------------------------------ | --------------------- |
| 1    | The engine has a project but configuration is missing, and the feature waits for it        | `not-ready`           |
| 2    | The project configuration, or for features with tenant authority the tenant's, has expired | `expired`             |
| 3    | `killSwitch` is true and `killSwitchUntilMs` is absent or not reached                      | `kill-switch`         |
| 4    | The time is outside the feature's `window`                                                 | `outside-window`      |
| 5    | `eligibility` is not known to hold                                                         | `not-eligible`        |
| 6    | `entitlement` is not known to hold                                                         | `not-entitled`        |
| 7    | The tenant denies the feature                                                              | `tenant-denied`       |
| 8    | The client lacks one of the feature's `requiredCapabilities`                               | `incompatible-client` |
| 9    | A value is assigned (section 3), then checked for variant compatibility (section 4)        |                       |
| 10   | A prerequisite is not met (section 5)                                                      | `prerequisite`        |
| 11   | A higher-priority active member of the exclusion group exists (section 6)                  | `conflict`            |

- **Step 1.** For a feature with tenant authority and a context with a tenant, the tenant's configuration must have arrived too. A host with nothing to say about a tenant supplies an empty one. A feature waits when `bootstrap` is `unavailable`, or when `bootstrap` is absent and `authority.server` is `enforce`. A default-on Boolean feature with the `operational` purpose must have one of the two fields, or the manifest is invalid.
- **Step 2.** A feature with `onExpired: last-known-good` skips this step. A configuration expires when `now >= expiresAtMs`.
- **Step 3.** A kill switch applies to every feature regardless of its authority. `killSwitch: false` grants nothing.
- Windows are half-open: `startMs <= now < endMs`.
- `lifecycle`, `reviewAtMs`, `owner` and other descriptive fields must not affect a decision.

A denied feature has status `unavailable`, `available: false` and its `safeDefault`, never its `default`. A Boolean `safeDefault` must be false.

## 3. Assignment

The first source that supplies a value wins:

| Order | Source                                             | Reason              | Decision source |
| ----- | -------------------------------------------------- | ------------------- | --------------- |
| 1     | Value fixed by the build                           | `static`            | `build`         |
| 2     | Development override                               | `override`          | `host`          |
| 3     | `enforce` (needs `authority.server`)               | `enforced`          | `policy`        |
| 4     | Environment `assign`                               | `environment`       | `policy`        |
| 5     | Tenant `assign` (needs `authority.tenant: assign`) | `tenant`            | `tenant`        |
| 6     | Permitted user preference                          | `preference`        | `user`          |
| 7     | First matching rule that yields a value            | `rule` or `rollout` | `policy`        |
| 8     | `default`                                          | `default`           | `definition`    |

- Every source is still subject to every denial in section 2, including steps 10 and 11.
- Overrides are accepted only for the environments `development`, `local` and `test`.
- `authority.tenant: restrict` allows a tenant to deny and nothing more.

**Preferences.** A preference is permitted when the feature has `authority.user`, is not `graduated`, its `labs.channels` (if any) include the context's channel, and `labs.eligibility` (if any) is known to hold. With `labs`, a variant feature accepts only `optInVariant` and `optOutVariant`. This is tested when a preference is stored, for opting out as well as in, and again at every evaluation. A preference that is not permitted is ignored but must not be deleted. A permitted preference, including an opt-out, precedes every rule.

`labs.channels` limits who may choose. `eligibility` limits who may have the feature at all, so putting a channel test there denies the feature to everyone else.

**Rules.** Rules are tried in list order. A rule applies when its window contains the time and its condition is known to hold. A rule with a rollout that does not select the identity yields nothing, and the next rule is tried.

## 4. Variant compatibility

If the assigned variant lists `requiredCapabilities` that the client lacks, the decision becomes `safeDefault` with status `fallback` and reason `incompatible-variant`. Lower sources are not tried. A `safeDefault` variant with required capabilities makes the manifest invalid. A `fallback` decision is available.

## 5. Prerequisites

A prerequisite is met when the final decision of the required feature, for the same inputs, is available and equals the expected scalar. A prerequisite that missed its own rollout therefore makes the dependent unavailable. Missing features, repeated prerequisites, cycles and chains longer than the limit make the manifest invalid.

## 6. Exclusion groups

A member competes when steps 1 to 10 leave it available and it is active: `true` for a Boolean feature, one of `activeVariants` for a variant feature. The competing member with the highest priority keeps its decision, and the others become unavailable with `conflict`. Members that do not compete keep their decision.

Priorities are unique within a group. A feature belongs to at most one group. The safe variant must not be active. The dependency graph, with every group collapsed to one node, must have no cycle, so no member may depend on another, even indirectly.

## 7. Conditions

A condition evaluates to true, false or unknown.

| Operator                 | Attribute type          | Literal                     |
| ------------------------ | ----------------------- | --------------------------- |
| `eq`, `ne`               | string, number, boolean | one value of that type      |
| `in`                     | string, number          | non-empty list of that type |
| `gt`, `gte`, `lt`, `lte` | number                  | number                      |
| `contains`               | string list             | string                      |
| `exists`                 | any                     | none                        |

- A comparison with an absent attribute, or with one whose value has another type, is unknown. This includes `ne`, and `contains` on a list with an item that is not text.
- `exists` is never unknown. A null attribute exists.
- `all` is false if any part is false, otherwise unknown if any part is unknown. `any` is true if any part is true, otherwise unknown if any part is unknown. `not` keeps unknown.
- `all` and `any` need at least one part.
- Text is compared by code point, numbers as IEEE-754 doubles, with no conversion.
- `subjectId`, `anonymousId`, `tenantId`, `environment`, `channel` and `capabilities` are built in, and the first three and `channel` count as absent when empty. All other attributes must be declared by the manifest. A declared name cannot shadow a built-in one, and a condition on an undeclared name is invalid.

Unknown never grants anything: a rule does not match, and eligibility denies.

### Segments

A project configuration may define segments: named groups of people. `{ "segment": "beta-testers" }` is a condition, and has no other field.

- A segment has either a condition (`if`) or a list (`identity` and `members`). `identity` is `subjectId`, `anonymousId` or `tenantId`.
- A segment with a condition is what that condition is: true, false or unknown.
- A segment with a list is true when the identity is a member and false when it is not. It is unknown when the identity is absent or empty. An empty list has no members. Members are compared like text.
- A condition may use only segments of the same configuration. Segments may use each other without a cycle. The limits for conditions apply as if the condition of each segment stood where it is used. A list counts as one part.
- `labs.eligibility` in a manifest must not use a segment, because a manifest has none.
- The policies of a `client-resolved` feature are public. They must not use a list, directly or through other segments, or the configuration is invalid (`authority`).
- A configuration for clients contains only the segments that its features use.

## 8. Bucketing

Algorithm `fnv1a32-fmix32-v1` maps an identity to a bucket from 0 to 9999.

1. Take these fields as UTF-8, without normalization: `fnv1a32-fmix32-v1`, project, environment, rollout key, salt (empty when absent), identity kind (`subjectId`, `anonymousId` or `tenantId`), identity.
2. Hash each field's length in bytes as a big-endian unsigned 32-bit integer, then its bytes, with 32-bit FNV-1a (offset basis `0x811c9dc5`, prime `0x01000193`), continuing over all fields.
3. Mix the result `h` with the murmur3 finalizer: `h ^= h >>> 16; h *= 0x85ebca6b; h ^= h >>> 13; h *= 0xc2b2ae35; h ^= h >>> 16`, modulo 2^32.
4. The bucket is `floor(h * 10000 / 2^32)`.

- A binary rollout selects buckets below `percentageBps`. Raising the percentage keeps everyone already selected.
- Weighted allocations take consecutive intervals in list order. Buckets beyond the total are not assigned. Changing weights may reassign identities.
- An absent or empty identity is never assigned.
- A `holdout` is tested first, with the holdout's key as rollout key and an empty salt. Held-out identities are not assigned.
- A stored assignment for the rollout key is used instead of the bucket while its value is still an outcome with a positive weight. A holdout precedes it.
- Revision, time and unrelated edits are not hashed.

This is not cryptographic. A rollout must not be used as an access control.

## 9. Decisions

| Field              | Meaning                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`           | `resolved`, `fallback`, `unavailable`, or `error` for an undefined feature                                                                      |
| `available`        | true for `resolved` and `fallback`                                                                                                              |
| `reason`, `source` | from the tables above; `incompatible-variant` has source `definition`; a client that shows a server's decision reports `projected` and `server` |
| `revision`         | project revision in effect, 0 before the first                                                                                                  |
| `tenantRevision`   | tenant revision in effect, when there is one                                                                                                    |
| `ruleId`           | the rule that supplied the value                                                                                                                |

Denials have source `policy`, except `tenant-denied` and an expired tenant configuration (`tenant`), and `not-ready`, `incompatible-client`, `prerequisite` and `conflict` (`definition`).

Observers are notified when `value` or `available` changes. A change of any other field is not a change of the decision.

## 10. Compatibility

- Changing any decision for unchanged inputs needs a new algorithm identifier or schema version.
- An implementation must reject a schema version it does not know.
- New optional fields need a new schema version, because unknown fields are rejected.
- A project configuration has `schemaVersion: 2` if and only if it has `segments`, which may be empty. Everything else has `schemaVersion: 1`. So an implementation that does not know segments keeps its last configuration as soon as they are used, and is not affected before.
