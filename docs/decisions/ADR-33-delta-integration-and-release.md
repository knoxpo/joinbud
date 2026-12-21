# ADR-33: Delta integration with JoinBud, and release readiness

- Status: Proposed. Each decision below is the owner's; this records the evidence and a recommendation.
- Scope: `@joinbud/delta` and its adapters, `@joinbud/signals`, `@joinbud/store`, `@joinbud/react`
- Source: Delta PRD §0.1, §12, M7, D-10, D-15
- Related: [ADR-26](ADR-26-delta-standalone-kernel.md) (Delta is a separate kernel), [ledger](../specification/delta-ledger.md)

## 1. Should `@joinbud/signals` adopt the Delta kernel?

Evidence:

- **Compatibility.** `@joinbud/signals`' own tests were run against Delta (imports redirected; a test-only stand-in for `captureSignalReads`). 14 of 19 pass. The five that do not:
  - detached `set`, which Delta does not support (one closure per signal instead of two, ADR-26);
  - the wording of two error messages (cycle path, write inside a computed);
  - `captureSignalReads`, which Delta does not export and `@joinbud/react` needs for `useRenderValue`;
  - one test that reads `@joinbud/signals`' private node layout.
    Two real API mismatches found by this run were fixed in Delta before this record: `combine`'s projection now receives the tuple, and a batch whose callback and listeners both throw now reports both as an `AggregateError` instead of dropping the listeners' errors.
- **Speed.** Median over 15 kernel workloads as a multiple of alien-signals ([performance](../delta/performance.md)): Delta about 0.8× on JavaScriptCore and 1.2× on V8; `@joinbud/signals` about 1.25× and 1.5×.
- **Size.** Delta's scalar entry is about 2.6 KB gzipped.

Options:

|                                                        | Cost                                                                                                                                                                                                            | Gain                                                                                             |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A. Re-implement `@joinbud/signals` on the Delta kernel | Add `captureSignalReads` to Delta (deferred subscription of a tracked read); keep detached `set` in a compatibility wrapper; accept or align error text; run the whole JoinBud suite, forms and router included | One graph in the repository; JoinBud gets Delta's speed and collections can read JoinBud signals |
| B. Keep both, bridge explicitly                        | A small bridge in each direction                                                                                                                                                                                | No risk to JoinBud; two graphs stay                                                              |
| C. Keep both, no bridge                                | Nothing                                                                                                                                                                                                         | Nothing                                                                                          |

Recommendation: **B now, A later.** Ship Delta on its own first, as ADR-26 intends. Plan A as its own piece of work once Delta has users, starting with `captureSignalReads`, since that is the only missing capability; the rest is wording and one wrapper.

## 2. Is Delta ready to publish?

What has been checked, in this repository, on one machine (Apple M5 Max):

- Every PRD gate is green except T-02/CMP-05 (static compilation not worth it, ADR-32) and CMP-07 (editor integration not done). T-01 on V8 sits on its 1.20× line.
- Packed as npm would publish them, all five packages install into a fresh project, type-check under `bundler` and `nodenext` resolution, run in Node, and a scalar-only import bundles no collection, store or transaction code (`bun scripts/delta/pack-smoke.ts`).
- Tarballs hold only `dist`, the README, both licence files and `package.json`. No runtime dependencies; adapters have peer dependencies only.
- Licences: the packages are `MIT OR Apache-2.0` like the rest of the repository. Development dependencies are MIT or Apache-2.0. The `delta-analysis` crate's dependency tree is MIT, Apache-2.0 or dual, Unicode-3.0 (ICU data, through Oxc), with one `Apache-2.0 OR GPL-2.0-only` (`self_cell`) and one `Unlicense OR MIT` (`memchr`), each used under its permissive option; all already ship in the JoinBud CLI through Oxc.
- Names: `@joinbud/delta`, `-react`, `-angular`, `-preact`, `-vue` are not taken on npm, and the `@joinbud` scope is the project's. Whether "Delta" can be used as a product name has not been checked and is not something code can check.
- No telemetry or network access in any package. Devtools keep values only when asked.

Not done, and what each would take:

- Editor diagnostics (CMP-07): publish `joinbud delta explain` findings through the existing language server.
- Results from a second machine and from Firefox and Safari: the browser fixtures run in Chrome only.
- An Angular CLI (AOT) build of the example app.

Decisions for the owner before a release:

1. Publish at all, and under which names; trademark check of "Delta".
2. Version: the repository releases every public package at one shared version. The Delta packages are `0.0.0` and would join that version when `private` is removed.
3. Integration path (section 1).
4. Whether `transaction` ships as experimental or is held back.

The steps for a release are in [docs/delta/release.md](../delta/release.md).
