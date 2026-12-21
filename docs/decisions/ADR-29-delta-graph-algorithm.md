# ADR-29: Delta graph algorithm and its measured cost

- Status: Accepted. T-01 met on both engines: 0.85× alien on JavaScriptCore, 1.19–1.20× on V8 (two consecutive best-of-three runs; the target is 1.20×, so the V8 margin is thin)
- Scope: `packages/delta/src/graph.ts`
- Source: Delta PRD §4.2, §4.5, CORE-01–15, T-01, T-05, T-06
- Evidence: `benchmarks/delta/results/kernel.json`, `size.json`; `bun run bench:delta`

## Decision

Push a mark, pull a value.

- A source write bumps the source's version and a global version, then walks its subscribers marking each `NOTIFIED | OUTDATED`. Reactions are queued. No derive callback runs during a write.
- A read validates. A computed compares the version of each dependency with the version it last read, in read order, and recomputes only on a difference. An unchanged result keeps its version, so dependents do not recompute.
- Dependencies are a singly linked list rebuilt in place on each run: a read that matches the next existing link reuses it, anything left over is removed. A per-run stamp on the node makes a repeated read free.
- A computed subscribes to its inputs only while it has a subscriber itself. Unobserved, it validates by version and skips even that when the global version has not moved.
- Marking, validation, subscribing and unsubscribing are iterative. Validation walks back from a dependency through its only subscriber link when it has exactly one, so a linear chain uses no stack at all; a branch pushes onto one shared stack. A 10,000-deep chain updates and tears down without growing the native stack.
- One node class per kind (`Source`, `Computed`, `Reaction`); the kind is a flag bit. The change plane for collections is not on these nodes (CORE-14).

## Known limit

The first read of a chain that has never been evaluated runs each derive callback inside the previous one, so its depth is bounded by the native stack. This is inherent to lazy evaluation of callable signals. Later updates of the same chain are iterative.

## Rejected after measuring

- Signal methods on a shared prototype (`Object.setPrototypeOf(fn, proto)`): 184 B and 31 ns per signal on JavaScriptCore, 216 B and 89 ns on V8, against 216 B / 16 ns and 240 B / 15 ns for assigning the five shared functions. A bound function over a prototyped target was no better on V8 (64 ns). Assignment is used. Signal creation stays about twice alien's, which returns a bare bound function with no methods.
- Removing the thenable check, the per-run stamp, the `try`/`catch` around the derive call or the write guard: each within noise on a 50-deep chain (35.2–36.3 ns per node against 36.0).

## What moved the V8 result

The first V8 result was 1.57× alien. In order of effect:

1. **Hidden-class anchors.** V8 holds hidden classes weakly. `benchmarks/signals-compare.ts` forces a collection between rounds with no Delta object alive, so every class died, inline caches were cleared and the kernel was deoptimised on each round: a 50-deep chain cost 5,600 ns per write with the forced collection and 2,041 ns without, while alien moved from 1,645 to 1,412. The same happens to a server that builds one graph per request. `graph.ts` and `scope.ts` keep one never-written instance of each class for the life of the module.
2. **Counted queues.** Emptying the listener queue with `pending.length = 0` was 29% of a write to a single computed. V8 truncates on a slow path and reallocates on the next push. The queues in `graph.ts` and `scope.ts` keep their own count and clear slots as they deliver: 72 → 43 ns per write (alien: 51).
3. **Validation loop.** `refresh` rewritten as descend/scan/ascend with the stack pointer and global version in locals: a pure walk of an unchanged 50-deep chain went from 15.3 to 11.8 ns per node (alien: 9.4).
4. **Dirty mark.** Direct subscribers of a written source are flagged as certainly dirty, so a computed with 1,000 inputs no longer compares versions link by link to find the one that changed (15% of that workload).
5. **Effects.** An effect is one object: scope registration, scheduler job and reaction together. It was an entry, three closures, a `Set` slot and a job. A flush and an effect run allocate nothing.
6. **Stackless walk.** With every other cost stripped out, a 50-deep chain still cost 27.5 ns per node against alien's 21, so the gap was in the shape of the walk. Returning through `dep.subs` instead of popping a stack took an unchanged live chain from 15.8 to 12.4 ns per node (alien: 10.3). `recompute` also writes the node's flags twice instead of four times and calls `trim` only when a dependency was dropped.

The cycle path is built as the error unwinds, so no array of running nodes is pushed and popped on every recompute.

## Measurements

Apple M5 Max, one process per library. Each library is run three times, interleaved, and the lowest per-case median kept, because the machine carried other work (load average 3–4). Median over 15 workloads as a multiple of alien-signals 3.2.1; lower is better. Full table in `kernel.json`.

| Engine                     | Delta `subscribe` | Delta `effect` | `@joinbud/signals` | Preact Signals 1.15.0 |
| -------------------------- | ----------------: | -------------: | -----------------: | --------------------: |
| Bun 1.4.5 (JavaScriptCore) |              0.85 |           0.90 |               1.31 |                  1.25 |
| Node 24.17.0 (V8)          |              1.19 |           1.25 |               1.50 |                  1.58 |

V8 history for `subscribe`, each a best-of-three run: 1.24, 1.24, 1.24 before the stackless walk; 1.20 and 1.19 after it.

V8 rows for `subscribe`, worst first: creation 1.50, fan-in 1.39, avoidable propagation 1.30, 50-deep chain 1.29, render churn 1.28, mux 1.26, 1,000-deep chain 1.22, triangle and cellx 1.19, diamond 1.13, broad 1.08, batch 1.02, dynamic dependencies 0.91, repeated reads 0.88, fan-out 0.52.

Scoped `effect` on V8 across the `scope.ts` changes: median 1.53 → 1.25, fan-out to 1,000 effects 2.52 → 1.25, creation 4.07 → 2.36.

Bundle (minified, gzip): scalar fixture 2,490 bytes against the 5,120-byte T-06 budget; whole root entry 4,126 bytes against a 5,120-byte guard in `benchmarks/delta/size.ts`.

## Tried and rejected in the redesign

- **Bound-function signals** (`read.bind(node)` instead of a closure): 30.4–31.1 ns per node on a 50-deep chain against 29.3–30.7, and 16.9 ns to create with three properties against 11.5.
- **Testing the in-order link before the read stamp**: repeated reads went from 0.94× to 1.12× alien, dynamic dependencies from 0.87× to 1.12×, and the 1,000-input computed it was meant to help did not move. Reverted.
- **A local stack per walk, no stack clearing, no global stack-pointer sync, no dirty mark**: each within noise on its own.

## Open

Nothing blocks M1. Standing limits, all measured:

- **The V8 margin is thin.** 1.19–1.20× against 1.20×. A regression of a few percent in the kernel puts it back over; `bun run bench:delta` is the check.
- **Creation is 1.5× alien on V8** and is the API, not the algorithm: a closure with three own properties costs 11.5 ns and with six 15.9 ns, against 8.6 ns for the bare bound function alien returns.
- **Scoped `effect` on V8 is 1.25×**, creation 2.4×: an effect belongs to a scope that can deactivate and restart it.
- An unobserved chain still uses the stack (its links are not subscribed, so there is no way back through `dep.subs`).
- The render-churn row for `subscribe` builds a computed per mount because Delta has no render-capture API until its React adapter. The `effect` row uses the same shape as alien's adapter.
- `benchmarks/signals-compare.ts` run without `--only` shares one process between six libraries; on V8 every library after the first looks slower than it is. Use it for checksums, `bun run bench:delta` for ratios. `--case <text>` runs a subset.

## Noise floor on V8 (measured during M3)

An A/A/B run, 8 process samples per arm, read 1.18 and 1.19 for two identical builds and 1.17 for a build with two extra unused exports. Differences under about 0.03 between `bench:delta` runs are noise. T-01 on V8 should be read as "at the line".
