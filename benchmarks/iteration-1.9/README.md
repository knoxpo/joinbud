# Foundation performance evidence

The 30 paired rounds below used committed inputs at `cf09d9b47b8c04ba18393517e64f225ce2a3b273`. Both the input and built-artifact hashes matched at completion. The test ran on a 32 GiB Apple M1 Max on AC power using Bun 1.4.5, Chrome 159.0.8154.59 and production React 19.3.1. It verified 480 browser traces, 360 HTTP batches (13,320 personalized pages) and 60 separate post-shell disconnects. [Raw observations and checksums](integrated.json) and [workload definitions](../integration/README.md)

Median wall time in milliseconds across 30 measurements per column follows. Browser rows time the checked interaction trace. SSR rows time the whole concurrent batch. Browser cold/warm is a first mount and repeat after disposal in the same page. SSR cold/warm is the first and second batch against a fresh listener.

| Workload                                               | React cold | Joinbud cold | React warm | Joinbud warm |
| ------------------------------------------------------ | ---------: | -----------: | ---------: | -----------: |
| Route navigation, six accepted changes and six denials |       2.10 |         4.20 |       0.65 |         1.40 |
| Invoice, 10 quantity fields                            |       9.35 |        11.10 |       1.00 |         1.30 |
| Invoice, 100 quantity fields                           |      12.50 |        15.05 |       3.40 |         4.60 |
| Invoice, 1,000 quantity fields                         |       4.60 |        24.90 |       1.70 |        18.45 |
| SSR, 1 request                                         |       4.12 |         4.49 |       2.47 |         2.58 |
| SSR, 10 concurrent requests                            |       4.47 |         4.59 |       3.03 |         3.12 |
| SSR, 100 concurrent requests                           |      13.07 |        13.67 |       8.92 |         9.28 |

Median post-shell disconnect-to-cleanup time was 0.128 ms in the React control and 0.135 ms with Joinbud. The largest difference in these tested traces was the 1,000-field validation/edit workload. Both runs evaluated the same validator twice, first rejecting zero and then accepting the corrected sum. The report contains per-run mount, trace and release measurements, quartiles, descriptive p95 values and separate per-request header/finish samples. These samples cover a synthetic local workload under an active desktop session. The CPU, OS caches and surrounding hardware were not reset between pairs.

## Follow-up on the instrumented runtime

The same integrated workload passed at `33f7cedac85d88d9122568fa09018854dfb31133` after the opt-in inspector and stream-reader cleanup landed. The production run completed all 480 browser traces, 360 HTTP batches and 60 abort probes with matching output checksums. Warm median times for the 1,000-field edit/validation trace were 1.70 ms in the React control and 18.55 ms with Joinbud. The 100-request SSR batch measured 8.86 and 9.25 ms respectively. The original run remains available for comparison. [Final integrated data](integrated-final.json)

The additional 30-round suite at that same revision produced 480 checked selective-rendering, hydration and array samples. With 1,000 mounted branch components, 16 leaf clicks took median warm times of 0.90 ms for React local state, 1.10 ms for the external-store control, 1.20 ms for Joinbud explicit signals and 1.10 ms for compiler-lowered signals. All four variants preserved 990 intermediate renders across the entire scenario. Both delayed hydration paths retained the original server DOM through the intervening edit and recorded zero recoverable errors. The Joinbud 1,000-row structural trace took 37.89 ms compared with 0.08 ms for the fixed keyed reference model. The reference implements only the operations and metadata observed by this trace. These measurements expose a forms cost on this fixture. [Additional raw samples](runtime.json) and [workload contracts](../runtime/README.md)

## React Refresh and Joinbud development edits

On commit `fd6be0a3d6809098644402807219d2302b54b2a5`, 30 paired development sessions applied 240 hot edits. The Vite/React control and Joinbud each retained the original document and counter after every TSX and CSS save. The native Joinbud compiler launched in Joinbud development sessions. The PATH instrumentation observed zero application Cargo, rustc or Go invocations. Median first-save TSX times were 76.55 ms for Vite and 76.50 ms for Joinbud. Repeat-save TSX medians were 115.14 and 116.03 ms. First-save CSS medians were 83.25 and 81.88 ms, with repeats at 83.86 and 83.47 ms. The timings end at browser observation on an animation frame. [Raw HMR samples](hmr.json) and [measurement procedure](../hmr/README.md)

## Owner replacement and retained memory

The production ownership fixture ran through 2,000 keyed replacements in one Chrome 159 page with a second React root alive. All 2,001 service activations had matching stops and disposals after the first root unmounted. The second root kept its original service. Each post-GC sample showed 45 DOM nodes and 311 event listeners. JS heap grew from 2.67 MB after 100 replacements to 3.15 MB after 2,000. Over the last 500 replacements the change was 5,436 bytes. Between the first and last heap snapshots, 438,132 bytes of growth were in V8's code category. This observation covers the tested page, build and duration. Run `bun benchmarks/size/memory.ts --extended` against the production ownership fixture to repeat it. [Extended heap and DOM samples](owner-memory-extended.json) · [Initial 275-replacement run](owner-memory.json)

The defined consumer bundles added 4,409 gzip bytes for signals, DI and explicit React ownership, 6,763 bytes for recursive forms, and 6,785 bytes for the invoice router with React outlets. Each case compares paired production builds with the same external React dependencies. [Bundle sources, versions and results](size.json)
