# ADR-32: Delta native tooling: diagnostics yes, compiled plans no

- Status: Accepted. The static-plan compiler is not built; the measurement that decided it is reproducible. `joinbud delta explain` is built and tested.
- Scope: `crates/delta-analysis`, `crates/joinbud-cli/src/delta.rs`, `benchmarks/delta/static-plan`
- Source: Delta PRD §10, D-04, D-11, T-02, CMP-01–07, B-11
- Ledger: [delta-ledger](../specification/delta-ledger.md)

## The question

The PRD proposes an optional Rust compiler that proves a `computed`'s dependencies are fixed and emits a specialised plan, with a target of 1.5–3× over the dynamic runtime on such graphs (T-02), and says to build it only with evidence (§10.2, CMP-05).

## The measurement

Before writing a compiler, the code it would emit was written by hand and timed against ordinary `computed`. Two plans, each with kernel support prototyped for the purpose:

- **Fixed dependencies.** Links are made once at creation; a recompute sets no collector and reconciles nothing.
- **Fixed dependencies, values passed in.** As above, and the callback receives the dependency values as arguments, so it calls no signal at all.

Write one input, read the result; median of 21 runs of 200,000 iterations; Apple M5 Max.

| Workload                                         | Node 24.17.0 | Bun 1.4.5 |
| ------------------------------------------------ | -----------: | --------: |
| `price * quantity`, unobserved, fixed            |        1.23× |     1.17× |
| `price * quantity`, subscribed, fixed            |        1.24× |     1.20× |
| sum of 10 signals, unobserved, fixed             |        1.42× |     1.39× |
| invoice (base, tax, total), subscribed, fixed    |        1.23× |     1.08× |
| chain of 50, subscribed, fixed                   |        1.26× |     1.45× |
| `price * quantity`, unobserved, values passed in |        1.31× |     1.26× |
| `price * quantity`, subscribed, values passed in |        1.24× |     1.38× |
| invoice, subscribed, values passed in            |        1.21× |     1.39× |
| chain of 50, subscribed, values passed in        |        1.47× |     1.15× |

1.08× to 1.47×. No workload reaches 1.5×.

Why it is not more: dynamic tracking in this kernel is already a stamp comparison and one pointer comparison per read. What a static plan removes is that, the collector swap and the trim; what remains is the callback itself, version bookkeeping, marking and notification, which a plan does not touch.

Reproduce: `benchmarks/delta/static-plan/measure.mjs` with `kernel-prototype.patch` applied (instructions in the file).

## Decision

- **No compiled plans.** T-02 is not met, so CMP-05 fails and nothing is specialised. The prototype is not in the kernel; it lives only as a patch beside its benchmark. This follows the PRD's own rule (§13, M6: no measured win, ship diagnostics only).
- A 1.1–1.5× gain would cost a source transform in every consumer's build, a plan ABI to version, an equivalence test matrix (CMP-02) and source maps (CMP-04), and a second evaluation path in a kernel whose V8 margin is zero. Not worth it at this size; revisit if the dynamic path gets slower or a much larger static win is found.
- **Diagnostics are built**, because they catch mistakes that today only fail at run time or, worse, silently.

## What `joinbud delta explain` does

`joinbud delta explain [--json] <file>...`, from `crates/delta-analysis`. Parses with Oxc, resolves bindings with its semantic pass, rewrites nothing.

| Code      | Level   | Finding                                                                                                              |
| --------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| DELTA-001 | error   | A collection operator (`filter`, `sum`, …) created inside `computed`, `effect` or `watch`. Throws at run time.       |
| DELTA-002 | warning | A selector that reads a signal. Runs, but never sees the signal change. The static counterpart of `strict` (ADR-28). |
| DELTA-003 | error   | An `async` computed. Throws at run time.                                                                             |
| DELTA-004 | error   | A signal write inside a computed. Throws at run time.                                                                |

It also explains each `computed`: `static, reads a, b` or `dynamic: <reasons>` (a conditional read, an unknown call, an early return). The explanation is informative; no code path depends on it.

Exit status is failure when any error-level finding exists, so it can gate a commit. Warnings do not fail.

Conservative by construction (D-04, CMP-03):

- A call is Delta's only if its callee resolves to an import from a `@joinbud/delta` entry. A local `computed`, a parameter that shadows the import, another library's `computed` and a type-only import are ignored. Renamed and namespace imports are followed.
- Only `const` bindings are trusted to hold a signal or a collection. A `let` may be reassigned, so its call is "an unknown call".
- A file that does not parse reports nothing.
- Signals that arrive from another module are not followed: a computed that reads only those is reported as dynamic with the reason "reads no signal that is bound in this module".

## Compiler gates

| Gate                                                             | State                                                                                          |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| CMP-01 runtime works without the tooling                         | holds: nothing in any package imports or needs it                                              |
| CMP-02 compiled and reference execution match                    | not applicable: nothing is compiled                                                            |
| CMP-03 unknown imports, shadowing, escapes fall back or diagnose | `crates/delta-analysis/tests/analyze.rs`                                                       |
| CMP-04 diagnostics point at user source                          | same file: line and column, counted in characters; no source maps because nothing is rewritten |
| CMP-05 a meaningful measured advantage                           | **not met** (1.08–1.47×); the reason nothing is compiled                                       |
| CMP-06 no WASM, no mandatory Rust                                | holds                                                                                          |
| CMP-07 editor integration                                        | not done: the findings are not yet published by the language server                            |

## Not done

- Language-server integration (DELTA findings as editor diagnostics, plan as hover).
- A bundler plugin: there is no transform to run.
- Cross-module resolution of signals.
