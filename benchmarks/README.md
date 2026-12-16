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

## Compute comparison (iteration 2.7)

`bun benchmarks/compute.ts`, after `bun test tests/compute-process.test.ts` has built the fixtures, compares the same three functions in TypeScript, WebAssembly on the calling thread, WebAssembly in the worker and a native process. It prints medians and writes nothing, so it is a smoke measurement: no archived samples, checksums or paired observations (PRD 19). The figures are in the [status record](../docs/status.md).
