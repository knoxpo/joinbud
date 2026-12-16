# React browser baseline

Run `bun run test:browser` and `bun run bench` from the workspace root after the locked install. Both commands build fresh production client and server entries, serve them on an ephemeral loopback port, and launch an isolated profile in an installed Chrome or Chromium. Set `CHROME_PATH` to select a different installed executable. The fixture removes its temporary build and closes the browser when finished.

The browser test exercises the client-rendered page and two server-rendered starting counts. It holds the entry script until it has captured the original server buttons, then verifies that hydration preserves them and that a click increments each counter. The test checks requests, browser errors, workers and emitted client assets.

## Measured workload

| Variant    | React state ownership                                                           |
| ---------- | ------------------------------------------------------------------------------- |
| B0 · Local | One component owns a number with `useState`.                                    |
| B1 · Store | One component subscribes to its own external store with `useSyncExternalStore`. |

A pair runs both variants in the same hydrated page with a fresh browser context. Pairs alternate which variant runs first. Each variant receives two warm-up clicks and eight measured clicks. A browser-side listener timestamps the trusted click in the capture phase. A mutation observer stops the timer when it sees the expected counter text. Each pair must reach the two expected counts before its timings contribute to the report.

`bun run bench` writes `test-results/react-baseline.json`. It includes all 480 timing observations, the per-variant median and interquartile range across 30 pair medians, production asset sizes and hashes, the Git head and any changed input paths, input file hashes, environment and output checksum. The command checks that measured input files stayed stable through the run and preserves archived results on repeated runs.

## Iteration 1.0 result

The December 12, 2026 run used code revision `0db785ed4f83bd476a25ff1e958e8757c73ac5ef` with clean benchmark inputs. On the M1 Max with 32 GiB RAM and AC power, Chrome 159.0.8154.59 ran the React 19.3.1 production build. All 30 pairs reached the expected output. Median click-to-DOM time across pair medians was 0.20 ms for both B0 and B1. The interquartile ranges rounded to 0.15–0.20 ms and 0.20–0.20 ms respectively. The emitted client JS was 220,368 uncompressed bytes, including React. [Raw samples and artifact hashes](iteration-1.0/react-baseline.json)

This iteration measures one button update on this machine. Browser timer resolution limits small differences. Input-to-paint, deep component trees, Joinbud runtime/compiler variants, router, SSR throughput, editor latency and compute workloads have separate gates in the [roadmap](../ROADMAP.md).

## B-COMPUTE (iteration 2.7)

`bun benchmarks/compute.ts`, after `bun test tests/compute-process.test.ts` has built the fixtures, compares the same functions in TypeScript, WebAssembly on the calling thread, WebAssembly in the worker and a native process. The scenario is `b-compute/2`. Workloads: a tiny call, a list of 1,000, 100,000 and 1,000,000 numbers, the largest again as a typed array, `buffer-1000000` (1,000,000 `f64` in and out as a `Float64Array` through `Buffer<f64>`), and CPU-bound 64-bit mixing. Each of 30 rounds measures every workload on every backend once, in rotated order, so each round is a paired observation; every result is checked against the TypeScript value. Cold costs (compile, instantiate, first call, spawn) are sampled 30 times on fresh modules and processes. The worker's queue and disposal are sampled 30 times on the warm worker: 64 background calls submitted at once (mean time per call and the time of the last), stopping a running call, and the first call on the worker that replaces it. It writes `test-results/compute.json` with every observation, input hashes, the module hash and the environment.

The December 16, 2026 run at `eb25696` on the M5 Max under Bun 1.4.5 is [archived](iteration-2.7/compute.json). Medians per call, with the paired ratio to TypeScript: tiny call 0.05 µs against 0.51 µs on the calling thread (10 times), 12 µs in the worker and 12 µs in a native process; one million numbers 540 µs against 2,380 µs (4.4 times), or 927 µs as a `Float64Array` (1.6 times); one million in and out as a `Buffer<f64>` 4,350 µs against 1,980 µs (0.45, about twice as fast); two million rounds of 64-bit mixing 86.6 ms against 2.41 ms (0.028, about 36 times faster). Cold: compile 199 µs, instantiate 86 µs, first call through the runtime 929 µs, process spawn and first call 1.8 ms. Worker: 64 calls at once 1,367 µs each on average and 2,082 µs for the last, stopping a running call 43 µs, first call on the replacement 1,919 µs. The run at `bb9de61`, before number lists were copied whole, had 3,850 µs, 1,940 µs and 7,990 µs for the three million-number rows.

Browser timings: `bun run test:compute:browser --bench` times calls in each engine named in `COMPUTE_BROWSERS` (`chromium`, `firefox`, `webkit`; Chromium by default), for the Vite and the Bun build, and writes `test-results/compute-browser.json` (scenario `b-compute-browser/1`). It records the first call in milliseconds on a fresh page, and microseconds per call averaged over a loop for a tiny call, an average of 100,000 numbers and 2,000,000 rounds of mixing, each on the thread and in the worker. Browser clocks are too coarse to time one call. It has no raw observations or input hashes. The December 16, 2026 run (Chrome 159, Firefox 162, WebKit 27.2) is [archived](iteration-2.7/compute-browser.json) with a checksum: a tiny call takes 1 to 4 µs on the thread and 17 to 40 µs in the worker; the first call 2 to 6 ms.

Limits: one machine. The paired rounds are Bun only; the browser figures are loop averages.
