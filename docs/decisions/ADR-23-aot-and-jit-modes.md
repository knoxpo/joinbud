# ADR-23: AOT and JIT modes for the framework

- Status: Proposed (A0 to A4 implemented; awaiting acceptance)
- Scope: the `@joinbud/*` framework packages and `joinbud-compiler`. JoinBud Native follows in a later record (see [Native direction](#native-direction)).
- Related: [ADR-02](ADR-02-reactive-scheduler.md), [ADR-06](ADR-06-native-compiler-protocol.md), [ADR-07](ADR-07-liveness-and-pruning.md), [ADR-08](ADR-08-compute-abi.md), [ADR-10](ADR-10-hmr-generations.md), [ADR-15](ADR-15-route-discovery-and-typegen.md), [ADR-17](ADR-17-router-benchmarks-and-budget.md), [ADR-22](ADR-22-runtime-size-and-performance-budgets.md), [ADR-25](ADR-25-function-decorators.md)

## Context

The packages do their work at run time, and they work without any build step beyond TypeScript:

- The router validates and compiles every route definition when a router is created (`compile()` in `packages/router/src/matcher.ts`).
- Each injector groups its providers into maps and checks single/multi conflicts when it is created (`createInjector`, `packages/di/src/index.ts`).
- Form shapes are assembled from `field`, `group`, `record` and the other builders when the form is created (`packages/forms/src/shapes.ts`, `tree.ts`).

The Rust compiler already moves some of this work to build time, as separate features with no shared model:

- the saved route contract, `.joinbud/routes.ts` (`crates/joinbud-analysis/src/routes.rs`, `route_project.rs`, `crates/joinbud-compiler/src/generate.rs`; ADR-15);
- the `'use joinbud'` component lowering, with `JB-REACT-001` for code outside the subset (`crates/joinbud-analysis/src/transform.rs`);
- pure-descriptor marking for service pruning, recorded as a decision with a reason (`transform.rs`; ADR-07);
- Rust compute bindings (`crates/joinbud-analysis/src/compute.rs`; ADR-08).

Two measured gaps point at run-time work a compiler could remove: ADR-22 records the forms trace at 1.5× the React control and an open route-trace gap, and ADR-17 has not yet picked a router budget.

## Decision

### Two modes, one semantics

- **JIT mode** is the run-time path that exists today. It needs no compiler and is the reference implementation. It must keep working for libraries, tests, plain `tsc` users and any code the compiler cannot prove. The one exception is a module that uses `@decorator` functions, which is not valid TypeScript and needs a compiler ([ADR-25](ADR-25-function-decorators.md#jit-parity)).
- **AOT mode** is an optimization. The compiler emits **precompiled definitions**: plain data or plain JavaScript that a package consumes through a versioned interface instead of building the same structure at run time.
- **Fallback is per unit.** A route tree, provider array, component or form shape that the compiler cannot prove stays on the JIT path. The rest of the application is unaffected. The fallback is recorded with its reason, in the same style as ADR-07's `pure-descriptor` and `retain` decisions.
- **Parity rule.** AOT never changes behavior. Every AOT unit ships with a parity suite that runs the same fixtures in JIT and AOT mode and compares outputs, errors and cleanup order. A mismatch is a bug in the AOT path.

### Defaults and controls

| Command                   | Mode                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `joinbud dev`             | JIT, so an edit never waits on a full AOT pass. Live route edits and hot service replacement (ADR-10) remain the development loop. |
| `joinbud build`           | AOT for every enabled area, JIT fallback per unit                                                                                  |
| No plugin, or plain `tsc` | JIT                                                                                                                                |

- The Vite and Bun plugins take `aot: true | false | { router?, di?, components?, forms? }`. `true` is the build default.
- `joinbud analyze` and `--json` list each unit with `mode: "aot" | "jit"`, the area, the source location and, for JIT, the reason.
- A precompiled definition carries a format version. A runtime that does not recognize the version uses the JIT path and reports it in development, so a mismatched compiler and runtime still produce a working build.

### What gets AOT, in order

| Order | Area       | AOT output                                                                                                                                                                              | JIT path it replaces                        | Builds on                        |
| ----- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------- |
| 1     | Router     | A validated route table and segment matcher with decoded query codecs, generated with the route contract. Invalid declarations become build errors instead of `RouteError`s at startup. | `compile()` and recognition in `matcher.ts` | ADR-15 contract, `generate.rs`   |
| 2     | DI         | For provider arrays declared as module constants: the pre-grouped provider table, build-time missing-provider, single/multi and cycle diagnostics, and wider pruning.                   | Grouping and checks in `createInjector`     | ADR-07 decisions, `transform.rs` |
| 3     | Components | A wider `'use joinbud'` subset: lists, more conditional shapes and more local bindings, still with `JB-REACT-001` for the rest.                                                         | Explicit hooks written by hand              | `transform.rs`                   |
| 4     | Forms      | Precompiled shape trees and validator tables for shapes built from constants.                                                                                                           | Shape assembly in `shapes.ts` and `tree.ts` | ADR-04 form model                |
| —     | Signals    | None. Dependency tracking is dynamic by design (ADR-02), and the graph depends on which branches run. Signals stay JIT.                                                                 | —                                           | —                                |

The order follows evidence: the router has the open budget and trace items, DI moves errors from run time to build time, the component transform already exists, and forms have the largest measured gap but the hardest proof.

### Receipt fields

Each AOT unit adds one entry to the build receipt read by `joinbud analyze`:

```json
{
  "area": "router",
  "unit": "src/routes.ts#appRoutes",
  "mode": "aot",
  "format": 1,
  "reason": null
}
```

A JIT fallback has `"mode": "jit"` and a `reason` such as `"computed route path"` or `"provider array built at run time"`.

## Native direction

Decided in [ADR-24](ADR-24-native-rust-emitter.md): no Rust emission for these units, on measured costs. The direction as first sketched:

- Precompiled definitions are data or JavaScript, so the JoinBud Native worker receives the AOT benefits with no extra work.
- A later record can add a **Rust emitter** for proven pure units, such as the route matcher, form validators and pure `computed` functions, linked through the compute ABI (ADR-08) into `compute-server` or the host. The worker's JavaScript stays the JIT fallback, and the parity rule applies across languages.
- Whether React component code itself can move to Rust is out of scope; it is not proposed.

## Rollout

Each step is a separate change with its own evidence; see the [roadmap](../../ROADMAP.md#aot-and-jit-modes).

1. **A0** — the `aot` option, the receipt fields, version handling and an empty parity harness.
2. **A1** — router AOT, measured against the ADR-17 and ADR-22 router items.
3. **A2** — DI AOT diagnostics and pruning.
4. **A3** — the wider component subset.
5. **A4** — forms AOT, measured against the ADR-22 forms trace.
6. **B** — the native Rust emitter, under its own ADR.

## Alternatives considered

- **AOT only, like Angular's removal of its JIT compiler.** Rejected: the packages are documented to work without a build step, and libraries, tests and SSR hosts rely on that.
- **AOT in development too.** Deferred: it would slow every save. Revisit once A1 measures the cost of an incremental AOT pass.
- **A runtime JIT that generates code on first use (`new Function`).** Rejected: it breaks content-security policies, makes behavior depend on warm-up and adds little over the engine's own JIT.

## Consequences

- Two paths must stay equal; the parity suites are the cost of that.
- Build errors replace some run-time errors only in AOT builds, so the same mistake is reported earlier in `build` than in `dev`. `joinbud check` runs the AOT diagnostics to close that gap.
- Receipts grow by one entry per unit.

## Open questions

- Should `joinbud check` fail on JIT fallbacks in areas the project marks as required?
- How far should the component subset grow before it conflicts with React Compiler (see `docs/compiler.md`)?
- Format versioning: one version for all areas, or one per area?

## Evidence

A0 (the shared settings, report entry and parity harness) is implemented; no area emits units yet, so the record stays Proposed.

- `packages/compiler/src/aot.ts`: `aotAreas`, `aotReport`, `aotFormat` and the `AotOption`, `AotUnit` and `AotReport` types. `@joinbud/vite` and `@joinbud/bun` take `aot`, reject an unknown area when the plugin is created, and write `aot` into `joinbud/compiler-report.json`.
- `joinbud analyze` prints an **Ahead-of-time compilation** section (`aot_text` in `crates/joinbud-cli/src/app.rs`); `--json` carries it under `buildReport.aot`.
- `tests/aot-parity.ts` is the parity harness. `bun test tests/aot.test.ts` covers option resolution, report sorting and filtering, and mismatch detection including errors. `tests/compiler-bun.test.ts` checks the report entry of a real Bun build. `cargo test -p joinbud-cli analyze_lists_aot_areas` checks the text output.

A1 (router) is done:

- `.joinbud/routes.ts` exports `routeTable` (`{ format: 1, patterns }`, local path segments by route ID). Generation checks each path with the router's segment rules and fails with `JB-ROUTE-003` (`pattern` in `crates/joinbud-compiler/src/generate.rs`). The route generation reply lists the IDs, and both plugins report one `router` unit per ID.
- `createRouteMatcher(routes, { routeTable })` reuses a checked pattern only when it still equals the route's `path`. An unknown `format` warns once and the router validates at run time. Parameter, wildcard, outlet and query checks always run at run time.
- `@joinbud/vite` drops the table in development and when `aot.router` is off; `@joinbud/bun` drops it when `aot.router` is off.
- `bun test tests/aot-router.test.ts` runs recognition and link fixtures (params, query, outlets, lazy children, wildcard, errors) in both modes, plus stale-entry, unknown-format and generation checks. `tests/compiler-routes.test.ts` checks the report units and that a production bundle keeps the table.
- Measured on 300 routes: creating the router takes about 0.08 ms. The table moves errors to build time but saves almost no run time.
- Recognition now uses a sibling index (`candidates` in `packages/router/src/matcher.ts`): siblings grouped by first literal segment, with parameter, wildcard and empty paths in every group, in declaration order, so first match, guards and backtracking see the same sequence as a full scan. Literals are checked before params are allocated. Recognition on 300 routes went from about 11 µs to 5–7 µs (`benchmarks/aot-share.ts`, under load from other builds). The index is built from patterns in both modes on first use; shipping it in `routeTable` would only add bytes, so the table format is unchanged. `tests/aot-router.test.ts` checks that the index offers the same candidates in order as a scan, and guard fall-through on a wide sibling list.
- Paired route trace (`benchmarks/integration/run.ts`, 30 rounds, Chrome, M5 Max, December 21, 2026): 1.70 ms warm and 11.2 ms cold against 0.60 and 2.20 ms for the React control. The warm trace is unchanged by the index. A Chrome CPU profile of the warm trace attributes about 0.3 ms to router JavaScript, spread over navigation staging (`navigate`, `prepare`), URL validation (`ordered`, `serializeRouteUrl`) and match snapshots, with no single item above 0.08 ms; the rest is DOM and React work and collector time (0.09 ms against 0.01). Narrowing it is a navigation change, not an AOT one.

A2 (DI) is done:

- The shared DI rules (`DiCalls::conflicts` in `crates/joinbud-analysis/src/transform.rs`) read inline `createInjector({ providers: [...] })` lists and report what `createInjector` would throw: `JB-DI-003` for a second single provider of a key without `override`, `JB-DI-004` for a single/multi mix or an override of a multi contribution. Multi is known for tokens and services declared in the same module. Spreads, computed entries and non-literal `multi` are skipped, so a check can miss a conflict but never invents one. The rules fail the build, `joinbud check` and the editor alike, whatever `aot.di` says.
- `bun test tests/aot-di.test.ts` runs each fixture through the compiler and through `createInjector` and requires that the build rejects exactly the lists the run time rejects; a second test pins the skipped cases.
- Measured (`NODE_ENV=production bun benchmarks/aot-share.ts`): `createInjector` with 60 providers takes about 2 µs, so pre-grouped provider tables are not worth a format. No DI unit enters the report until something ships precompiled.
- Missing providers: `JB-DI-005` (`never_provided` in `crates/joinbud-analysis/src/di_project.rs`, from the decorators work) reports an explicit service or token that the project injects and never provides, over the whole project graph that `joinbud check` and the editor load.
- Cycles: `JB-DI-006` (`cycles` in the same file) follows the `inject(K)` calls each `service()` factory and `@injectable` function makes on every call (not inside nested functions, branches, loops, `try`, optional chains or after an early exit, and only bare calls without options) across modules. It reports a cycle unless some module registers a member with `provide:`, which could replace its factory, and reports nothing if any provider list cannot be read. `joinbud check`, `joinbud build` (which runs the check first), `joinbud analyze` and the editor share it. A plain `vite build` without the CLI does not run whole-project checks.
- `cargo test -p joinbud-analysis di_project` covers a two-module cycle and the cases that must stay silent: a lazy inject inside a function, a branch, an early return, an inject with options, and a test module that replaces one member.

A3 (components) is done:

- `Transform::component` in `crates/joinbud-analysis/src/transform.rs` treats the leading `const` declarations made only of `signal`, `inject` and `computed` as hooks, and everything after them as the render. The render may now hold other local bindings, early returns, `if`/`switch` and loops; the compiler wraps those statements in one `useRenderValue(() => { ... })`, so signal reads anywhere in them are tracked. A body that is just `return expr` keeps the old `useRenderValue(() => (expr))` form.
- Still `JB-REACT-001`: hooks after the render starts (including inside branches and loops), and top-level `function`, `class` or `var` in the render, which would stop being visible to the hook arguments once moved into the arrow.
- `bun test tests/aot-components.test.ts` renders six components (locals, lists via `map` and loops, early return, `switch`, destructured props) with React's server renderer, compiled and as the same code without the directive, under two prop sets, and requires equal HTML. A second test pins the rejected cases.
- Chrome, with and without React Compiler: `bun run test:compiler-browser` (`apps/compiled-routes/verify-browser.mts`) builds the fixture both ways and drives a compiled `Board` (`automatic.tsx`: a local derived from a signal, an early return on a prop, a loop-built list, a `switch`) beside the same body written with `useRenderValue` by hand (`client.tsx`). After each click (adding items, changing the filter prop, cycling the mode) both must show the same markup. Passed in Chrome 159 in both builds.
- That run found a real bug: React Compiler also compiled `useRenderValue` itself and cached its capture on the identity of `read`. A hand-written component whose `read` closure the compiler had memoized never re-ran after a signal changed. `useRenderValue` now carries `'use no memo'` (`packages/react/src/index.tsx`). Compiled components were not affected, because they pass a new closure each render.

A4 (forms) is done:

- Build-time shape plans: the compiler wraps every `group()` and `variant()` call whose members are written out in `formPlan(shape, 1, [keys])` (`FormPlans` in `crates/joinbud-analysis/src/transform.rs`). The plan edits come back apart from the other edits (`formPlans`), so `@joinbud/vite` applies them only in builds with `aot.forms` on and `@joinbud/bun` only with `aot.forms` on. Each call is one `forms` report unit, `aot`, or `jit` with its reason (a spread or computed key). `formPlan` keeps the keys only when the format is known and they still match the shape; otherwise `memberKeys` reads them at run time, once per shape, as JIT does.
- Run-time rework, both modes (`packages/forms/src/tree.ts`): a field's value is its scalar signal, not a computed over it; the inherited disabled/readonly/hidden mask is built on first use, and the root's is its own `mode` signal; a node's issues and validation status share one `check` signal. Building a 1,000-row invoice form headless went from 1.68 to 1.26 ms (paired A/B, 100 rounds); reading every status and disposing did not change.
- `bun test tests/aot-forms.test.ts` checks the compiler output and the `jit` reason, runs the same forms with and without plans (edits, array inserts, touch, patch, validation, snapshots, invalid inputs) and compares every outcome, ignores stale and unknown-format plans, and builds with Bun with the area on and off. The forms browser suites pass.
- Paired invoice run (`benchmarks/integration/run.ts`, 30 rounds, Chrome 159, M5 Max, December 21, 2026, before and after on the same machine), median ms at 1,000 fields: warm mount 29.95 to 30.55 against a control of 22.85 and 22.55, warm trace 2.30 to 2.20, warm release 2.55 to 2.40, cold mount 42.0 to 40.1, cold release 4.80 to 4.10. At 100 fields warm mount went from 3.00 to 2.25. The model-build saving is about 0.4 ms of a 30 ms mount that React's own work dominates, so the 1,000-field mount ratio stays about 1.35×. The shape plan itself is not measurable, as predicted; it is there so the forms area reports what it proved, like the other areas.

This record becomes Accepted per area when that area's parity suite and benchmark pass.
