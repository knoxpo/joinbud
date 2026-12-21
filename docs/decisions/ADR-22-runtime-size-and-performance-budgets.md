# ADR-22: Initial runtime size and performance budgets

- Status: Proposed (size budgets met; forms mount and trace at 1.5× the React control, release at 3.4×, route trace gap open)
- PRD: §19.5; review item O8 in [the v1.4 review](../reviews/phase-1-v1.4-review.md)

## Context

§19.5 lists design budgets that must be confirmed or amended by an ADR at the first working baseline. This record is supplementary to the twenty §23.2 ADRs. The router budget is ADR-17; editor budgets are ADR-20.

## Measured baseline

From `benchmarks/iteration-1.9/size.json` (`bun run bench:sizes`, `benchmarks/size/run.ts`; Vite/Rolldown minified ESM, gzip level 9, React external):

| Scenario                                        | Budget        | Incremental gzip |
| ----------------------------------------------- | ------------- | ---------------- |
| Signals + DI + React adapter (`apps/ownership`) | 15 KiB        | 4,409 bytes      |
| Optional forms                                  | 20 KiB        | 6,763 bytes      |
| Router + React outlets                          | none (ADR-17) | 6,785 bytes      |

Phase 1 compute overhead is zero: `bun run analyze` and `tests/phase-dependencies.test.ts` reject WASM, compute and Go paths.

## Open item

The invoice 1,000-field validation/edit trace measured 18.55 ms for Joinbud against 1.70 ms for the React control ([measurements](../../benchmarks/iteration-1.9/README.md)). Root cause: every edit and `validate()` swept all ~2,000 nodes. After tracking only nodes that can hold a status, a paired local rerun (30 rounds, Chrome, M1 Max) measured 4.6 ms warm against a 1.2 ms React control, down from 12.3 ms on the same setup. The remainder is whole-value recomputation of 1,000 per-field signals per `validate()`. The archived dataset still shows the pre-fix numbers until `benchmarks/integration/run.ts` reruns on a committed head. One of 1,260 client drafts stayed reachable after three GCs and is unexplained.

## Hardening pass, December 16, 2026

Head `9cf2441` against `origin/main` at `614ff01`, same machine, same harness (`benchmarks/integration/run.ts`, 30 paired rounds, Chrome 159, M1 Max). The signal graph moved from closure-built nodes to class nodes with in-place dependency lists, and form controls build `valid`, `invalid`, `pending`, `modified`, `initialValue`, `touched`, `readonly`, `hidden` and their child mappings on first access.

Median milliseconds, invoice with 1,000 quantity fields:

| Measure      | React control | Joinbud before | Joinbud after |
| ------------ | ------------: | -------------: | ------------: |
| Warm trace   |          1.20 |           4.50 |          3.35 |
| Cold trace   |          3.10 |           8.00 |          6.30 |
| Warm mount   |         15.95 |          64.55 |         34.70 |
| Warm release |          0.80 |           6.15 |          3.95 |

The warm trace is 2.8× the control. Mount and release remain 2.2× and 4.9×; each form node still owns about ten signals.

`bun run bench:signals:compare` (`benchmarks/signals-compare.ts`) compares the graph with `@preact/signals-core` 1.15.0 and `alien-signals` 3.2.1, which are root devDependencies used only by that file:

| Workload                              | Before | After | Preact | Alien |
| ------------------------------------- | -----: | ----: | -----: | ----: |
| Create signal + computed (ns)         |    789 |   220 |     83 |    79 |
| Retained per pair (bytes)             |  2,666 | 1,290 |    634 |   650 |
| Chain 1,000 deep (ns per node)        |    939 |    40 |     31 |    19 |
| Fan-in 1,000 wide (ns per write)      | 25,301 | 3,983 |  9,405 | 7,115 |
| Fan-out 1,000 observers (ns/delivery) |     72 |    28 |     29 |    21 |

B-SIG write cycles fell from 2,352 to 839 ns at fan-out 1 and from 2.98 to 0.86 ms at fan-out 10,000.

Incremental gzip bytes after the pass: 5,127 for signals + DI + React (4,425 before), 7,122 for forms (6,925), 8,801 for the router with outlets (8,759).

Still open:

- The route trace is 1.7 ms warm and 7.95 ms cold against 0.4 and 1.5 ms for the control. It was the same before this pass (1.7 and 8.2 ms). The December 21 rerun and Chrome profile are in [ADR-23](ADR-23-aot-and-jit-modes.md#evidence): 1.70 ms warm against 0.60, about 0.3 ms of it router JavaScript with no single hotspot.
- Creation cost and retained memory per signal are about 2.8× and 2× the reference libraries. Each public signal still carries its own bound `peek`, `subscribe`, `set`, `update` and `asReadonly` functions.
- The archived `benchmarks/iteration-1.9` datasets are unchanged; they are checksummed records of earlier heads.

## Creation and form model pass, December 16, 2026

Head `a1870eb`, same machine and harnesses. Baseline is this branch before the pass (`d8b2b92` for the browser run).

Signals, measured through each library's own API with no adapter (`bun run bench:signals:compare`, best of ten rounds, ns / retained bytes):

|                           |    Before |    After |   Preact |    alien |
| ------------------------- | --------: | -------: | -------: | -------: |
| `signal()`                |  29 / 536 | 17 / 344 |   4 / 88 |  8 / 168 |
| `computed()`, unread      |  53 / 552 | 17 / 328 | 10 / 168 |  9 / 216 |
| `computed()` + first read | 127 / 648 | 28 / 376 | 18 / 248 | 21 / 296 |

What changed: writable sources and computed values are separate node classes; a dependency list is one array of node and version pairs, with no map on the first evaluation; state booleans are one integer; subscribing to a writable signal registers a listener without a tracker. `update` and `asReadonly` are shared functions and must be called as methods; the read call, `peek`, `subscribe` and `set` remain bound per signal, which is what keeps `signal()` above the reference libraries. Other workloads: chain 35 ns per node, fan-in 5.1 µs per write, fan-out 15 ns per delivery (faster than both references on the last two).

Forms, invoice with 1,000 quantity fields, median milliseconds over 30 paired rounds:

| Measure      | React control | Before | After | Ratio |
| ------------ | ------------: | -----: | ----: | ----: |
| Warm mount   |         15.10 |  34.70 | 22.65 |  1.5× |
| Warm trace   |          1.10 |   3.35 |  1.70 |  1.5× |
| Warm release |          0.70 |   3.95 |  2.40 |  3.4× |
| Cold trace   |          3.00 |   6.30 |  4.40 |  1.5× |

What changed: a control is one class instance with shared methods instead of an object of closures; five flag signals became two masks and the three inherited chains one computed; derived signals and their guards are built on first access; `useField` holds one subscription to one snapshot signal instead of six; an issue path is resolved by descending the tree instead of indexing every node; value snapshots, child lists and control maps are frozen only when `NODE_ENV` is not `production`. The last item alone took edit plus validation from 256 to 80 µs headless: freezing a 1,000-element array costs about 54 µs and a plain copy 3 µs.

Incremental gzip bytes: 4,913 for signals + DI + React (5,127 before), 7,554 for forms (7,122), 8,801 for the router with outlets (unchanged).

Against the targets set for this pass: `signal()` 17 ns for a target of 15; `computed()` + first read 28 ns for 25; mount 1.5× for 1.4×; trace 1.5× for 1.8× (met); release 3.4× for 2× (missed). The release path was not profiled in the browser; headless, unsubscribing 1,000 bindings takes 0.4 ms and disposing the form 0.1 ms.

## Shared signal methods, December 16, 2026

Head `2f1db79`. Every signal method is now one shared function; a signal is a callable with a link to its node. Creation through each library's own API, ns / retained bytes:

|                           |   Before |    After |   Preact |    alien |
| ------------------------- | -------: | -------: | -------: | -------: |
| `signal()`                | 17 / 344 | 10 / 200 |   4 / 88 |  8 / 168 |
| `computed()`, unread      | 17 / 328 | 14 / 264 | 10 / 168 | 10 / 216 |
| `computed()` + first read | 28 / 376 | 24 / 312 | 18 / 248 | 21 / 296 |

Shapes measured in this runtime before choosing (ns / bytes for one writable signal): plain object node, not callable, 3.7 / 56; callable with no methods, 7.4 / 136; callable with a node link and five shared methods, 10.5 / 200; four bound closures and two shared methods (the previous shape), 16.2 / 296; bound function inheriting a shared prototype, 25.8 / 184.

Limits: a signal read as `count()` is a function, which costs about 7 ns and 136 B before any method exists, so it cannot reach an object signal read as `count.value` (Preact). One bare object allocation is 3.7 ns. Removing the three evaluation-only fields from the computed node measured 0.2 ns and 16 B and was not done.

Cost of the change: methods must be called on the signal (`count.set(1)`); a detached `count.set` no longer works. TypeScript reports a detached method that is called directly, but not one passed as a callback. `useSignalValue` keeps one bound subscribe and peek pair per signal.

No regression elsewhere: chain 35.5 ns per node, fan-in 5.2 µs per write, fan-out 16.6 ns per delivery; invoice form at 1,000 fields 23.6 ms warm mount, 1.8 ms trace, 2.4 ms release against 16.55, 1.3 and 0.8 for the control. Signals + DI + React is 5,013 gzip bytes (4,913 before).

### Bound `set`

`set` was made a per-signal closure again so that `onChange={count.set}` works. `signal()` is 13 ns / 232 B with it, against 10 ns / 200 B with every method shared. `peek`, `subscribe`, `update` and `asReadonly` remain shared.

## Form profile in the browser, December 16, 2026

Head `6ca66ea`. The invoice form at 1,000 fields was CPU-profiled in Chrome 159 against the React control (unminified production bundle, 40 warm rounds, 50 µs sampling). Busy time per round was 26.6 ms for Joinbud and 18.4 ms for the control. The 8.2 ms difference had no dominant function: garbage collection 2.4 against 0.6 ms, React's `completeWork` 13.2 against 11.8 ms, signal edge attachment 1.0 ms, and about 2.4 ms spread over a dozen model functions of 0.1 to 0.4 ms each.

Changes made from that profile: a consumer validated since the last write attaches its edges without revalidating (1.0 to 0.3 ms); node construction reuses each child's baseline instead of copying the subtree at every ancestor; field nodes share one constant children signal and containers one constant scalar signal; `dirty`, `status` and the per-node subscription set are built on first use. Busy time fell to 23.5 ms. Headless, building the model went from 1.45 to 0.91 ms and retained memory from 7.0 to 4.6 MiB.

Paired run (`benchmarks/integration/run.ts`, 30 rounds, minified), median milliseconds:

| 1,000 fields | React control | Before | After | Ratio |
| ------------ | ------------: | -----: | ----: | ----: |
| Warm mount   |         16.45 |  23.60 | 22.70 |  1.4× |
| Warm trace   |          1.20 |   1.80 |  1.75 |  1.5× |
| Warm release |          0.80 |   2.40 |  2.20 |  2.8× |
| Cold mount   |         21.40 |  31.25 | 29.60 |  1.4× |

At 100 fields warm mount is 1.7 ms against 1.0 (2.3 before). Incremental gzip bytes: forms 7,634 (7,554 before), signals + DI + React 5,037 (5,013).

What remains is spread thin. The model allocates roughly 30 objects per node where the control allocates about three per input, which is where the collector time comes from; release walks about ten reverse edges per field on unsubscribe. Neither has a single cause left to remove. Narrowing further means fewer reactive cells per node, for example one state record per node instead of separate signals, which changes how finely a control's signals update.

## Fewer cells per form node, December 21, 2026

Head `e072221` (ADR-23, A4). A field's value is its scalar signal; the inherited mask is built on first use; issues and validation status share one signal. Headless, building the 1,000-row model went from 1.68 to 1.26 ms. Paired run (`benchmarks/integration/run.ts`, 30 rounds, Chrome 159), median milliseconds, before and after on the same machine:

| 1,000 fields | React control | Before | After | Ratio |
| ------------ | ------------: | -----: | ----: | ----: |
| Warm mount   |         22.55 |  29.95 | 30.55 |  1.4× |
| Warm trace   |          1.60 |   2.30 |  2.20 |  1.4× |
| Warm release |          1.00 |   2.55 |  2.40 |  2.4× |
| Cold mount   |         29.50 |  42.00 | 40.10 |  1.4× |

The model is no longer where the mount time goes: the remaining gap is React rendering 1,000 bound inputs through one subscription each.

## Proposed decision

Accept the 15 KiB and 20 KiB size budgets as confirmed. Keep the performance budget proposed until the forms gap is explained or fixed.

## Alternatives considered

Raising budgets to fit, or removing validation work to pass the trace: §19.5 forbids weakening correctness to meet a budget.

## Evidence

`bun run bench:sizes`, `bun run bench`. A forms profiling result does not exist yet.
