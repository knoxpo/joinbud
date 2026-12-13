# Routing generation and navigation stages

Thirty paired rounds ran on the development M1 Max at `a3df99b0b18db2b0b6e71eb81b6081a6a3c609aa`. Each round alternated execution order. The runner checked the bytes of 48 source/toolchain inputs and 17 built artifacts before and after measuring. The R6 design identifies router size, navigation, guard/data/loading stages, retained memory, server work and type generation. This workload adds stage timings and generated-contract comparisons to the existing Chrome interaction and production bundle measurements. [Raw timings and hashes](macos-arm64.json) · [Design conversation](https://chatgpt.com/c/6b1ce6fe-9444-83ee-8231-3f13b7d62c2c) · [Integrated browser workload](../iteration-1.9/README.md) · [Bundle measurements](../iteration-1.9/size.json)

## Saved-source route generation

Each observation starts a fresh native CLI process against a new directory containing 64 routes, with a distinct loadable component per route. `joinbud routes generate` reads an explicit declaration or an equivalent file-convention tree. Both variants then regenerate without changes, run a freshness check, and make the same public route-ID change. A check on the stale input must fail and preserve the previous bytes. A successful regeneration must change the route SHA.

| Median CLI wall time, ms             | Explicit | Files |
| ------------------------------------ | -------: | ----: |
| First generation                     |    22.03 | 21.24 |
| Repeat generation, unchanged sources |    13.80 | 12.07 |
| Check published contract             |    13.22 | 11.54 |
| Regenerate after one ID edit         |    18.53 | 17.33 |

Every round independently executes both generated modules and checks all 64 route IDs, matched parameters, generated links and loaded component results before and after the edit. The two styles produced identical semantic checksums at each revision. TypeScript accepted the existing ID and rejected an unknown ID for each authoring style and revision in the first round. Timings include native process startup, source reads, analysis and output checks or publication. OS caches persist across samples. The compiler used the workspace development profile. [Fixture construction and assertions](typegen.mjs)

## Production headless navigation

Each round starts a fresh Bun process for each strategy. The eager variant imports the child definitions and the view at setup. The deferred variant imports the same modules during recognition and first view selection. Both run the same matcher, route tree, scopes, entry and leave guards, resolver, URL commitments and selected renderer function. The 32 static siblings precede a parameterized order route under a parameterized account. The first visit is followed by 20 distinct record changes. A final denied departure must preserve the committed snapshot, history entry and dirty draft. The guard and resolver callbacks include a microtask yield.

| Median wall time, ms                               | Eager | Deferred |
| -------------------------------------------------- | ----: | -------: |
| Initial setup                                      | 0.722 |    0.213 |
| First navigation through commit                    | 2.519 |    2.943 |
| Setup through first selected view                  | 3.310 |    3.379 |
| Warm navigation through commit                     | 0.111 |    0.112 |
| Denied departure                                   | 0.093 |    0.094 |
| First child declaration import and construction    | 0.272 |    0.306 |
| First view module import                           | 0.086 |    0.128 |
| Authorized document preparation and release        | 0.462 |    0.463 |
| Authorized JSON data POST through body consumption | 0.593 |    0.583 |

Warm navigation uses the median of each process's 20 replacements before comparing the 30 processes. The eager/deferred warm entry guard medians were 1.36/1.37 µs, the leave guard medians were 1.77/1.77 µs and the resolver medians were 6.85/6.82 µs. These short intervals describe time inside the callbacks. The total commit interval also includes matching, DI preparation, awaiting policy decisions, owner release and publication. The report retains raw intervals, quartiles and descriptive p95 values. [Navigation worker](navigation.mjs)

Both strategies returned identical document and data transfers under fresh request ownership. These Web Request measurements include guarded routing and serialization. HTML rendering, streaming, socket transport, browser hydration and paint have separate workloads. Each process observed 23 created route services and 23 disposals. After releasing the navigation and three event-loop/GC turns, all 21 weakly observed client drafts were unreachable in each of the 60 processes. The reported JavaScriptCore heap size describes the entire worker after collection. [Server and browser fixture](../../docs/routing-server.md) · [Streaming evidence](../iteration-1.9/integrated-final.json)

## Reproduce

Run `bun benchmarks/routing/run.mjs` from a checkout with the pinned workspace toolchain and dependencies. It builds the native CLI and the TypeScript packages, checks clean measured inputs, constructs temporary applications under the compiled-routes workspace and writes `test-results/routing.json`. Add `--smoke` for one pair. Each navigation process also records B-OUTLET: ten open/close pairs of a root named outlet while the committed order owner, its draft and the primary URL stay intact (entry guards and resolvers of retained routes currently rerun on each outlet navigation and are counted). A router-disabled control process ([control.mjs](control.mjs)) performs the same scope, guard, resolver and view work by direct calls, without matching, planning, history or publication. Each process then streams ten routed documents (B-ROUTE-SSR). `--allow-dirty` records uncommitted measured inputs by path in `dirtyInputs`; their bytes remain in `sourceSha256`. The two archives above predate these workloads; the outlet, control and streamed-document results follow below. Runtime timings use production mode. Comparison with a selective React application remains in the separate browser benchmark. [Runner](run.mjs)

## Saved policy contracts

The same 30 paired rounds ran at `48caa0f9a0937b37e622efa87e037e787c65ecdd` after the generator added route-specific guard, resolver and leave types. Across the 64 routes, median initial generation was 22.58 ms for explicit declarations and 19.93 ms for file routes. Regenerating after an edit measured 19.42 ms and 17.40 ms respectively. Warm navigation medians were 0.115 ms for eager and 0.112 ms for lazy routing. Both authoring modes produced matching semantic checksums. The runner checked denied departures and guarded requests. All 1,380 owner disposals fired across 60 processes. After three garbage-collection turns, 1,259 of 1,260 client drafts were unreachable. One draft in eager round 2 remained reachable at that observation. [Final paired observations and input hashes](../iteration-1.9/routing-final.json)

## Outlets, disabled control and streamed documents

Thirty paired rounds ran on an Apple M5 Max at `0e14c4150299e04c87c4afdd1abf0c2b06203edd`. Only the two runner files listed in `dirtyInputs` (this workload) differed from that commit; their hashes are recorded. Each B-ROUTE-SSR request calls `prepareRouteDocument`, then streams a shell chunk, the selected view and the escaped route transfer through a Web `Response`, and releases the request owners when the stream closes. The timer stops when the reader holds the full document. Every round produced byte-identical documents in both loading strategies. Each process created and disposed 33 route services.

| Median wall time, ms            | Eager | Deferred | Router disabled |
| ------------------------------- | ----: | -------: | --------------: |
| First navigation through commit | 2.011 |    2.410 |           0.365 |
| Warm navigation through commit  | 0.086 |    0.087 |           0.009 |
| B-OUTLET open                   | 0.074 |    0.073 |                 |
| B-OUTLET close                  | 0.049 |    0.049 |                 |
| B-ROUTE-SSR first document      | 0.134 |    0.137 |                 |
| B-ROUTE-SSR warm first byte     | 0.049 |    0.049 |                 |
| B-ROUTE-SSR warm full document  | 0.051 |    0.050 |                 |

The disabled control runs the same scope, guard, resolver and view work by direct calls, so the difference from the router columns is the cost of matching, planning, history and publication. The streamed document excludes sockets, React rendering, hydration and paint. [Raw timings and hashes](macos-arm64-ssr.json)
