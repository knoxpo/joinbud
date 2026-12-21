# ADR-33: Delta integration with JoinBud, and release readiness

- Status: Accepted (owner decisions of 21 December 2026, §3; revised 22 December 2026, §5). Delta is published with the framework, and the framework runs on Delta.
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
- **Speed.** Median over 15 kernel workloads as a multiple of alien-signals ([performance](../../apps/docs/content/docs/delta/performance.md)): Delta about 0.8× on JavaScriptCore and 1.2× on V8; `@joinbud/signals` about 1.25× and 1.5×.
- **Size.** Delta's scalar entry is about 2.6 KB gzipped.

Options:

|                                                        | Cost                                                                                                                                                                                                            | Gain                                                                                             |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A. Re-implement `@joinbud/signals` on the Delta kernel | Add `captureSignalReads` to Delta (deferred subscription of a tracked read); keep detached `set` in a compatibility wrapper; accept or align error text; run the whole JoinBud suite, forms and router included | One graph in the repository; JoinBud gets Delta's speed and collections can read JoinBud signals |
| B. Keep both, bridge explicitly                        | A small bridge in each direction                                                                                                                                                                                | No risk to JoinBud; two graphs stay                                                              |
| C. Keep both, no bridge                                | Nothing                                                                                                                                                                                                         | Nothing                                                                                          |

Recommendation at the time: B now, A later. **Decided: C now, then replace.** See §3.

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

## 3. Owner decisions (21 December 2026)

1. **Publication: after a trademark check.** A first screen is in §4. It does not clear the name; it is the basis for asking a trademark attorney.
2. **Version: the shared version.** Delta's five packages and the `delta-analysis` crate carry the repository's single version (now 0.4.0) and are bumped with everything else by `scripts/release.ts version`. Setting the crate's version also fixed `scripts/release.ts check`, which had failed since M6 because the crate was at 0.0.0.
3. **`@joinbud/signals` and Delta stay separate (option C).** No bridge between the two graphs. Later, `@joinbud/signals` is deprecated and Delta becomes JoinBud's reactive core. Before that deprecation: Delta needs a render-time read capture to replace `captureSignalReads` for `@joinbud/react`; detached `set` is either added to Delta or listed as a breaking change; the whole JoinBud suite (forms, router, resources) runs on Delta; and a migration guide ([the migration guide](../../apps/docs/content/docs/delta/migration.md)) is published with the deprecation. That is a separate decision record when it starts.
4. **`transaction` ships, marked experimental**: `@experimental` in its API documentation, "Experimental" in the guides and the changelog entry, with the known limit stated.

## 4. Trademark screen (not legal advice)

A web search on 21 December 2026, not a register search:

- **"DELTA" is a registered mark in computer goods.** Delta Electronics, Inc. holds DELTA (US Reg. 1811435, Class 9, renewed 2024), per a third-party register aggregator ([Trademarkia](https://www.trademarkia.com/delta-74169901)). Delta Air Lines' mark is widely known; whether it covers software classes was not confirmed.
- **"Delta" is already a name in developer software**, including data software ([Delta Lake](https://delta.io/), whose name is governed by LF Projects' trademark policy) and state management itself: [thoughtbot's Delta](https://github.com/thoughtbot/delta) (Swift, archived) and the npm packages [`delta-state`](https://npmjs.com/package/delta-state) (React state) and [`destam`](https://www.pkgstats.com/pkg:destam) ("delta based state library").
- **npm**: the `@joinbud/delta*` names are free, and the scope is JoinBud's.

Reading: "Delta" on its own is crowded in exactly this product category and is unlikely to be registrable or safely defensible as a standalone mark. "JoinBud Delta", always used together and published under the `@joinbud` scope, is much more distinctive. Recommendation: ask a trademark attorney for a clearance search of "JoinBud Delta" (and of "JoinBud", the house mark) in Classes 9 and 42 in the markets that matter, and until then use the name only as "JoinBud Delta", never "Delta" alone, in public material. A different product name is the fallback if clearance fails; the npm package names would change with it.

Decisions taken (§3):

1. Publish once a trademark attorney clears the name (§4).
2. Shared version: done.
3. Separate now, `@joinbud/signals` deprecated later.
4. `transaction` ships as experimental.

## 5. Revised decisions (22 December 2026)

The owner revised decisions 1 and 3:

1. **Publication: now, with the framework.** The trademark gate is dropped. Delta's five packages are no longer `private`, are released with every other package by `scripts/release.ts`, and the docs carry no preview notice. The §4 screen still stands as a known risk; "JoinBud Delta" stays the public name.
2. **The framework runs on Delta (option A, without a compatibility wrapper).** `@joinbud/store`, `di`, `react`, `forms`, `resource`, `interop` and `compute` import `@joinbud/delta`. Delta gained `captureReads`, the render-time read capture `@joinbud/react` needs in place of `captureSignalReads`. Detached `set` is not added: it is a breaking change for code that destructured `set`. The compiler recognises `signal` and `computed` from either package. The CLI scaffolds Delta.
   `@joinbud/signals` is now `private`: not released, not documented, not in templates. It stays in the repository only as a baseline in Delta's benchmarks, and a later record can delete it.

The steps for a release are in [docs/delta/release.md](../delta/release.md).
