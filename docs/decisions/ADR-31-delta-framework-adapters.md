# ADR-31: Delta framework adapters and devtools

- Status: Accepted for React, Angular, Preact and Vue (built, tested in Chrome, server rendering and hydration included). Devtools: inspection, graph walk and `whyUpdated`.
- Scope: `packages/delta-react`, `packages/delta-angular`, `packages/delta-preact`, `packages/delta-vue`, `apps/delta-*-invoice`, `packages/delta/src/devtools.ts`, `observe` in `packages/delta/src/derive.ts`
- Source: Delta PRD §8, §9, §12, D-08, D-09, D-15, A-43–A-50
- Ledger: [delta-ledger](../specification/delta-ledger.md)

## The adapter contract: `observe`

`observe(source, notify)` is exported from `@joinbud/delta`. It calls `notify` whenever a signal's state changes: a new value, a failure, or a recovery. It delivers nothing; the adapter reads the signal again with `peek()`.

Why not `subscribe`: `subscribe` delivers values. When a subscribed computed starts to throw there is no value, the listener is not called, and the error surfaces from the write instead. A framework would never re-render into its error boundary. Found by the React fixture.

How: a kernel listener that is told on any version change of its one dependency and is given nothing. A failure is a version change, so it is reported like a value. It costs the same as `subscribe`; the first version wrapped the source in an extra computed and cost five times as much (1.15 ms against 0.23 ms for 10,000 subscriptions on V8).

## React

- `useDeltaValue(signal)` is `useSyncExternalStore(observe, peek, serverSnapshot)`. `peek()` is a stable snapshot: every Delta signal keeps its value's identity while unchanged. The subscription is made by React after commit, so a render React abandons subscribes to nothing.
- `useDeltaRow(collection, key)` is `useSyncExternalStore(subscribeRow, get)`. `subscribeRow` is a map entry per key on the collection, not a signal per row.
- `useDeltaSignal(initial)` is a signal held in component state.
- `useDeltaScope()` is a scope created inactive during render, activated on commit and deactivated on unmount. Deactivating instead of disposing is what makes Strict Mode's extra mount, and a hidden subtree shown again, work.
- The scope is disposed when React's state for the component is garbage collected, through a `FinalizationRegistry`. This is the only signal an abandoned render gives. Until then a view that was read during that render stays maintained; subscribed views are released sooner by the release rule (ADR-28).
- `useDeltaEffect(callback)` registers a Delta effect on commit. Registering during render was wrong: Strict Mode runs render-time initialisers twice and the effect ran twice per change.
- React owns rendering, batching and commit. Nothing writes to the DOM.

## Angular

- `toAngularSignal(source, { injector? })` returns a native read-only Angular signal built from public APIs only: an Angular `signal` holding the last state, written from `observe`, read through an Angular `computed` that rethrows a Delta failure.
- One-way: Delta owns the value. There is no Angular-to-Delta bridge and no two-way mode; neither was asked for.
- The subscription ends with `DestroyRef` of the injection context or of the injector passed in.
- No RxJS in the adapter. Works with zoneless and zone-based change detection; a write made outside Angular's zone still reaches the template, because an Angular signal write schedules change detection itself.

## Angular, continued

- `fromAngularSignal(source, { injector? })`: a read-only Delta signal fed by an Angular `effect`. Asynchronous by necessity: Angular's only public way to observe a signal is an effect, which runs during change detection or a microtask later. Echo loops cannot form: each direction is a separate one-way bridge and nothing writes back.
- Server rendering through `renderApplication` from `@angular/platform-server` works with `toAngularSignal`; the application is destroyed after the render, which ends every subscription (checked with `inspect(...).observed`). Hydration with `provideClientHydration()` reuses the server DOM (the fixture checks node identity) with no hydration error.

## Preact

`useDeltaValue`, `useDeltaRow`, `useDeltaSignal`, `useDeltaScope`, `useDeltaEffect`, matching the React adapter. Preact 10 and 11 have no `useSyncExternalStore` outside `preact/compat`, so the hooks subscribe in `useEffect` and re-render once more if the value moved between render and subscription. No dependency on Preact Signals: a Preact signal and a Delta signal do not see each other, and no implicit bridge is offered.

## Vue

`toVueRef(signal)` and `toVueRow(collection, key)`: a `customRef` whose getter tracks for Vue and reads `peek()`, and whose trigger comes from `observe` or `subscribeRow`. A failing Delta computed rethrows on read, so `onErrorCaptured` sees it. The subscription ends with the current Vue scope, and one is required. On the server no subscription is made: Vue does not dispose component scopes during server rendering, so one would outlive the request. One-way only.

## Devtools

`@joinbud/delta/devtools`:

- `inspect(signal)` and `trace(signal, label, { limit, values })` as before.
- `graph(roots, limit?)`: every node connected to the given signals, upstream and downstream, with its kind, change count and edges, as plain data. Reads edges only; evaluates and subscribes to nothing.
- `label(signal, name)`: a name for `graph` and `whyUpdated`; otherwise a computed is named after its function.
- `whyUpdated(signal, report)`: after each change of a signal, the upstream signals and computeds that changed since the previous one, sources first.

Rejected: a registry of every node created. It would add work to every `signal()` and `computed()` call, the path T-01 measures with no margin left on V8. A graph found from its roots needs nothing from the kernel but read access to edges that exist anyway.

## Server render and hydration cost (measured, then reduced)

The hooks are picked once per environment: on the server (`typeof window === 'undefined'`) `useDeltaValue` and `useDeltaRow` read and return, because nothing is subscribed or re-rendered there. Every render of a component in one environment calls the same hooks, so the rules of hooks hold. With `subscribeRow` and cold `sum` builds also made cheaper, a 10,000-row list server-renders in 1.34 ms with a row hook per row (was 2.2 ms; memoised React 1.16 ms) and hydrates in 7.1 ms (memoised React 4.3 ms, React's own floor for a subscription per row 6.5 ms). Rendering from `snapshot` is within 0.3 ms of memoised React. Full table in the ledger.

## Evidence

- `bun test packages/delta-react packages/delta-angular packages/delta`
- `bun run --cwd packages/delta-react test:browser`, `bun run --cwd packages/delta-angular test:browser` (Chrome, development React with Strict Mode; Angular JIT, zoneless and zone)
- `bun run --cwd packages/delta-react bench` → `benchmarks/delta/results/ui.json`
