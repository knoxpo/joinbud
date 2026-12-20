# ADR-04: Form model, shape descriptors, aggregate status and reset identity

- Status: Accepted
- PRD: §23.2 item 4, D-12, A-13–A-20
- Detail: [forms guide](../forms.md)

## Context

Forms need one authoritative value model, stable identity for array rows, defined aggregate statuses and a reset rule before validation and React bindings can be built.

## Decision

Implemented in `packages/forms/src` (`@joinbud/forms`, React bindings in `@joinbud/forms/react`):

- A form is built from an initial-value factory and a structure descriptor. Fields are atomic (including array-valued fields); groups, arrays, records, tuples, nullable branches and variants create addressable nodes. Interface and object-alias models are both accepted (QUAL-02).
- Moves and swaps keep handles. Reconcile matches rows by unique string or finite numeric business keys. Removal disposes the whole removed generation; old handles fail with `FORM_NODE_DISPOSED`.
- Dirty, modified and touched follow the transition table in the forms guide. Reset restores accepted values and topology, reuses surviving baseline nodes and gives missing baseline IDs fresh handles.
- Validation status is one of valid, unvalidated, pending, invalid (revision-tagged) or disabled. An edit supersedes in-flight validation; late results from an older revision cannot attach to new nodes.
- Root validation uses Standard Schema; Zod is not a runtime dependency.
- Snapshots (version 1) hold plain data, node IDs and topology. Opaque values fail; `field({ sensitive: true })` blocks snapshotting.

## Alternatives considered

- Flat string-path model: loses row identity on reorder.
- Index-keyed arrays: handles point at the wrong row after a move.
- Schema as the model: ties the runtime to one schema library, against D-12.

## Consequences

Callers must supply business keys to reconcile. The 1,000-field performance gap is tracked under ADR-22, not here.

## Evidence

- `bun test packages/forms` (`forms.test.ts`): A-13 to A-19.
- `bun run test:forms` (`scripts/forms-browser.ts`): A-20 in Chrome, including IME composition and keyed row removal.
