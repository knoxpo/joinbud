# Architecture

How Joinbud's pieces fit together, one diagram at a time. Each diagram comes with a short explanation and the points worth taking from it.

The diagrams run from the build pipeline through state, dependency injection, forms, server rendering, Rust compute, routing and the editor. Diagrams marked as Phase 2 or Phase 3 show planned work. Rust and Go application code that is not shipped yet is drawn as optional.

## Build-time and runtime separation

```mermaid
flowchart TD
  Source["Application TS and TSX"] --> Vite["Vite integration"]
  Vite --> Compiler["Rust compiler and CLI"]
  Compiler --> JS["Transformed ESM and source maps"]
  JS --> Bundle["Host bundler and TypeScript checks"]
  Bundle --> Browser["React and Joinbud TS runtime"]
  Bundle --> Server["React SSR and request-scoped TS runtime"]
  Rust["Optional Rust application code: Phase 2"] --> Compute["Compute export analysis and native build"]
  Go["Optional Go application code: Phase 3"] --> Compute
  Compute --> Assets["Typed bridges and selected compute artifacts"]
  Assets --> Browser
  Assets --> Server
```

Your TypeScript and TSX go through two stages: a build that runs once, and a runtime that runs in the browser or on the server. Rust and Go compute code joins the same pipeline and arrives at runtime as typed bridges.

- **Build time:** Vite hands your source to the Rust compiler. The compiler rewrites it into plain ESM with source maps, and your usual bundler and TypeScript checks take it from there.
- **Runtime:** the same bundle serves the browser and server rendering, where each request gets its own scoped runtime.
- **Compute branch:** optional Rust (Phase 2) and Go (Phase 3) code is analysed for exports and built natively. It reaches the app as typed bridges plus only the compute artifacts that are actually used.
- **Why it matters:** nothing from the compiler runs in your app at runtime. It only changes what your bundler receives.

## Deep consumer update without ancestor signal subscriptions

```mermaid
flowchart TD
  Parent["Parent: owns injector"] --> Writer["Child: invokes action"]
  Parent --> Mid["Intermediate component"]
  Mid --> Leaf["Deep leaf: reads count"]
  Mid --> Other["Sibling: reads label"]
  Parent -. "provides" .-> Service["Shared service instance"]
  Writer -. "increment" .-> Count["count signal"]
  Service --> Count
  Service --> Label["label signal"]
  Count -. "subscription" .-> Leaf
  Label -. "subscription" .-> Other
```

A deeply nested component updates on its own, without its parents re-rendering. The parent provides a service; components read the signals they need from it directly.

- **Ownership:** the parent owns the injector and provides one shared service instance. It never subscribes to the values inside it.
- **Writes:** a child calls an action that increments the `count` signal.
- **Reads:** only the leaf that reads `count` is subscribed to it, so only that leaf re-renders. Its sibling reads `label` and stays still.
- **Contrast:** with `useState` in the parent, every component between the parent and the leaf would re-render.

## Independent editor scopes

```mermaid
flowchart TD
  Root["Application injector: shared configuration"] --> A["Editor A injector"]
  Root --> B["Editor B injector"]
  A --> AS["Invoice service A"]
  B --> BS["Invoice service B"]
  AS --> AF["Form values and metadata A"]
  BS --> BF["Form values and metadata B"]
```

Two editors on screen at once, each with its own injector, so their state never mixes.

- **Shared parent:** the application injector holds configuration both editors need.
- **Separate children:** each editor injector creates its own invoice service, with its own form values and metadata.
- **No bleed:** typing in editor A cannot change editor B, because the two never share a service instance.
- **Cleanup:** closing an editor disposes its injector and everything it created.

## Dynamic observation

```mermaid
flowchart TD
  Mode["showRevenue"] --> Derived["visible amount computed"]
  Revenue["revenue"] -. "tracked while true" .-> Derived
  Expense["expenses"] -. "tracked while false" .-> Derived
  Derived --> UI["Subscribed UI"]
  Derived --> Effect["Owned audit effect"]
  User["username"] -. "untracked read" .-> Effect
```

A computed value tracks only the signals it actually read last time it ran, so its dependencies change with its branches.

- **Branching:** while `showRevenue` is true, the computed reads `revenue`. While it is false, it reads `expenses`. Only the signal from the active branch can trigger a recompute.
- **Consumers:** both the UI and an owned audit effect subscribe to the derived value.
- **Untracked reads:** the effect reads `username` without tracking it, so a username change never re-runs the audit.

## Recursive form tree

```mermaid
flowchart TD
  Form["Invoice root"] --> Customer["Customer group"]
  Form --> Items["Items array"]
  Form --> Tags["Tags atomic array field"]
  Customer --> Address["Billing address group"]
  Address --> City["City field"]
  Items --> Item["Stable item group"]
  Item --> Quantity["Quantity field"]
  Item --> Discount["Discount subgroup"]
  Item --> Taxes["Taxes array"]
  Taxes --> Tax["Tax group"]
  Tax --> Rate["Rate field"]
```

A form is a tree of nodes, and any node can contain more nodes. Each node keeps its own value, validation and state.

- **Groups** hold named children, such as the customer and the billing address inside it.
- **Arrays** hold repeated groups, such as invoice items, and those groups can contain arrays of their own, such as taxes.
- **Atomic array fields:** tags are one field whose value is a whole array, not a list of child nodes.
- **Depth:** validation, dirty state and errors work the same at every level, however deep.

## Identity survives removal and movement

```mermaid
flowchart TD
  Old["Before: A at 0, B at 1, C at 2"] --> Remove["Remove A"]
  Remove --> New["After: B at 0, C at 1"]
  Remove --> Dispose["Dispose A subtree and jobs"]
  New --> B["B keeps its node ID and touched state"]
  New --> C["C keeps its node ID and validation state"]
```

Array rows keep a stable identity, so removing or reordering rows doesn't move state onto the wrong row.

- **Before:** rows A, B and C sit at indexes 0, 1 and 2.
- **Remove A:** A's subtree and any pending jobs, such as validation, are disposed.
- **After:** B and C shift to indexes 0 and 1 but keep their node IDs. B's touched state and C's validation state stay with them.
- **Why it matters:** an error never jumps to the row that slid into its old index.

## Async validation after array changes

```mermaid
sequenceDiagram
  participant UI as Editor
  participant Form as Form engine
  participant V as Validator
  UI->>Form: Validate row B at index 1
  Form->>V: Snapshot and revision 7
  UI->>Form: Remove row A and move B
  Form->>Form: Advance structure revision
  V-->>Form: Issue for old index 1
  Form->>Form: Resolve captured identity and reject stale revision
  Form-->>UI: Keep current errors and schedule applicable validation
```

This sequence shows how a slow validator's result is handled after the rows it checked have changed.

- **Snapshot:** validation of row B starts with a snapshot and structure revision 7.
- **Edit mid-flight:** the user removes row A and B moves, so the form advances its structure revision.
- **Late result:** the validator reports an issue for "index 1". The form looks up the identity it captured and sees the result belongs to an older revision.
- **Outcome:** the stale issue is dropped, current errors stay, and only validation that still applies is scheduled again.

## SSR and hydration lifetimes

```mermaid
sequenceDiagram
  participant Request as Request owner
  participant SSR as React server renderer
  participant Data as Loaders and snapshot store
  participant Browser as Browser runtime
  Request->>Data: Create isolated scope and preload
  Data-->>Request: Initial values and approved snapshot
  Request->>SSR: Render with request injector
  SSR-->>Browser: Stream HTML and matching state payloads
  Browser->>Browser: Recreate services and initial snapshots
  Browser->>Browser: hydrateRoot and attach subscriptions
  Request->>Data: Dispose after finish, failure or abort
```

This sequence follows one server-rendered request from creation to disposal, and how the browser picks up where the server left off.

- **Isolation:** every request gets its own scope, so no state leaks between users.
- **Preload:** loaders fill in initial values and an approved snapshot of the state that may be sent to the browser.
- **Stream:** React renders with the request's injector and streams HTML along with the matching state payloads.
- **Hydrate:** the browser recreates services from those snapshots, then calls `hydrateRoot` and attaches subscriptions.
- **Dispose:** the server scope is disposed whether the request finished, failed or was aborted.

## Dead TypeScript callers do not keep native exports alive

```mermaid
flowchart TD
  Entry["Application entry"] --> Live["Reachable invoice action"]
  Live --> Total["calculateTotal binding"]
  Total --> Native["Selected native export root"]
  Dead["Uncalled report function"] -. "dead reference" .-> Average["calculateAverage binding"]
  Average -. "not an export root" .-> Removed["Excluded from generated entry"]
  Native --> Linked["Native dependencies and runtime support"]
  Linked --> Artifact["One consolidated Rust WASM"]
```

Only native functions that reachable TypeScript code actually calls end up in the build.

- **Live path:** the entry reaches an invoice action, which calls the `calculateTotal` binding. That makes it a native export root.
- **Dead path:** a report function nobody calls references `calculateAverage`. Because the caller is dead code, that binding is not a root and is left out of the generated entry.
- **Output:** the native roots that remain, plus whatever they depend on, are linked into one consolidated Rust WebAssembly file.

## Production bundling across the language boundary

```mermaid
flowchart TD
  TS["TS and TSX application entries"] --> Shake["JS optimization with semantic compute bindings"]
  Shake --> Roots["Retained binding manifest"]
  Rust["Rust files and eligible contracts"] --> Entry["Generated Rust application entry"]
  Roots --> Entry
  Entry --> Link["Cargo, linker and WASM processing"]
  Link --> Wasm["Consolidated Rust WASM asset"]
  Roots --> Bridge["Generated TypeScript declarations and JS bridge"]
  Wasm --> Final["Final bundle verification"]
  Bridge --> Final
  Shake --> Final
```

How a production build tree-shakes TypeScript and Rust together.

- **JavaScript first:** your TS and TSX entries are optimised, and the optimiser understands compute bindings.
- **Manifest:** the bindings that survive form a manifest, which decides what the generated Rust entry exports.
- **Native build:** Cargo, the linker and WebAssembly post-processing produce one Rust WebAssembly asset.
- **Bridge:** TypeScript declarations and a JavaScript bridge are generated from the same manifest.
- **Verify:** a final check confirms the JavaScript, the bridge and the WebAssembly asset agree before the bundle ships.

## Atomic native replacement

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Building: Native source changed
  Building --> Active: Build failed, retain good generation
  Building --> Staging: Complete artifact and ABI ready
  Staging --> Active: Compatibility failed, report error
  Staging --> Swapping: Initialize candidate and validate
  Swapping --> Active: Publish new generation atomically
```

This state machine shows how compute code is hot-replaced during development without ever leaving the app half-updated.

- **Build:** a source change starts a build. If the build fails, the last good generation stays active.
- **Stage:** a complete artifact with a matching ABI is staged. If it is incompatible, an error is reported and the old generation keeps running.
- **Swap:** the candidate is initialised and validated, then published in a single step.
- **Guarantee:** the app only ever sees the old generation or the new one, never a mix of the two.

## Shared asset with bounded execution instances

```mermaid
flowchart TD
  Asset["One Rust WASM asset"] --> Module["Cached compiled module"]
  Module --> WorkerA["Worker A: instance and memory"]
  Module --> WorkerB["Worker B: instance and memory"]
  Queue["Bounded task queue"] --> WorkerA
  Queue --> WorkerB
  ServiceA["Editor A: isolated TS state"] --> Queue
  ServiceB["Editor B: isolated TS state"] --> Queue
```

One compiled WebAssembly module is shared by a fixed number of workers, so heavy compute neither blocks the UI nor grows without limit.

- **Compile once:** the Rust WebAssembly asset is compiled into a cached module.
- **Instances:** each worker instantiates that module with its own memory.
- **Queue:** a bounded task queue spreads work across the workers.
- **Isolation:** each editor keeps its TypeScript state to itself and only sends tasks to the queue, so the editors share compute capacity but never state.

## Cost breakdown for a compute result

```mermaid
flowchart TD
  Request["Input available"] --> Cold{"Module initialized?"}
  Cold -->|No| Init["Fetch, compile and initialize"]
  Cold -->|Yes| Transfer["Encode or transfer input"]
  Init --> Transfer
  Transfer --> Queue["Queue and compute"]
  Queue --> Result["Decode result and publish signal"]
  Result --> Render["React commit and visible result"]
```

Where the time goes between an input changing and its result showing on screen.

- **Cold start:** the first call fetches, compiles and initialises the module. Later calls skip this step.
- **Transfer:** the input is encoded, or transferred without a copy.
- **Compute:** the task waits in the queue, then runs.
- **Publish:** the result is decoded and written to a signal, and React commits only the components that read it.
- **Takeaway:** for tiny inputs, the transfer can cost more than the work itself, so small calls are best kept in TypeScript.

## Phased lineage and immutable measurements

```mermaid
flowchart TD
  Base["Baseline commit and benchmark tag"] --> P1["Phase 1 integration"]
  P1 --> G1["Accepted Phase 1 tag"]
  G1 --> P2["Phase 2 integration"]
  P2 --> G2["Accepted Phase 2 tag"]
  G2 --> P3["Phase 3 integration"]
  P3 --> G3["Accepted Phase 3 tag"]
  Base -. "frozen scenarios" .-> Compare["Paired benchmark reports"]
  G1 -. "reproduce" .-> Compare
  G2 -. "compare" .-> Compare
  G3 -. "compare" .-> Compare
```

How performance claims stay honest from one phase to the next.

- **Baseline:** a tagged baseline commit freezes the benchmark scenarios.
- **Gates:** each phase integrates, then gets an accepted tag before the next phase builds on it.
- **Paired reports:** every accepted tag is benchmarked against the same frozen scenarios. Phase 1 reproduces the baseline, and later phases are compared with it.
- **Immutable results:** recorded measurements are never edited. A new run produces a new report.

## One route model and owner-scoped outlets

```mermaid
flowchart TD
  Explicit["Explicit route declarations"] --> Model["One route model with stable IDs"]
  Files["File-authored routes"] --> Model
  Model --> Children["loadChildren expands child declarations"]
  Children --> Match["Match with inherited parameters and decoded query"]
  Model --> Match
  Match --> Owner["Router root and matched route instance"]
  Owner --> Primary["Primary outlet"]
  Owner --> Named["Named outlet identified by its local name"]
  Match --> View["loadComponent supplies a view on demand"]
```

Routes declared in code and routes defined by files become one model, and every outlet belongs to the route that rendered it.

- **One model:** explicit declarations and file-based routes merge into a single model with stable IDs.
- **Lazy children:** `loadChildren` expands child routes on demand.
- **Matching:** a match inherits parameters from its parents and arrives with the query already decoded.
- **Outlets:** the router root and each matched route own their primary outlet and any named outlets, so names only need to be unique locally.
- **Lazy views:** `loadComponent` loads a route's view only when it is needed.

## Guarded navigation and cancelled drafts

```mermaid
flowchart TD
  Intent["Navigation request"] --> Plan["Recognize candidate with an abortSignal"]
  Plan --> Leave["Leave guard reads current owner and proposed destination"]
  Leave --> Entry["Entry guard reads candidate owner"]
  Entry --> Resolve["Resolve required candidate data"]
  Resolve --> Commit["Publish accepted snapshot and render outlets"]
  Leave -- "Denied" --> Keep["Release candidate work and retain committed route and dirty draft"]
  Entry -- "Denied" --> Keep
  Resolve -- "Aborted or superseded" --> Keep
```

A navigation is a candidate until every guard and resolver accepts it, so a denied or cancelled navigation leaves the current page untouched.

- **Plan:** the destination is recognised with an `abortSignal`, so the work can be cancelled.
- **Leave guard:** the current route decides whether to let go, for example when there are unsaved changes.
- **Entry guard and resolve:** the destination checks access, then loads the data it needs.
- **Commit:** only an accepted navigation publishes the new snapshot and renders outlets.
- **Denied or superseded:** the candidate's work is released, and the committed route and the dirty draft stay exactly as they were.

## Guarded server data and matching hydration

```mermaid
flowchart TD
  Document["Initial document request"] --> Guard["Recognize and authorize in a fresh request scope"]
  Data["Later data request with expected generation and route identities"] --> Guard
  Guard -- "Denied" --> Denied["Return denial"]
  Guard -- "Expected plan differs" --> Conflict["Return conflict before critical resolution"]
  Guard -- "Accepted" --> Approved["Resolve and select transferable data"]
  Approved -- "Document" --> HTML["Render HTML with its initial snapshot"]
  HTML --> Hydrate["Match root, generation and route identities before hydration"]
  Approved -- "Data response" --> Publish["Publish only to the current matching navigation"]
```

The server checks access and route identity before resolving any data, whether it is rendering a whole document or answering a later data request.

- **Fresh scope:** every request is recognised and authorised in a new request scope.
- **Denied:** an unauthorised request gets a denial, and no data is resolved.
- **Conflict:** if the client expected a different route plan, the server returns a conflict before resolving anything critical.
- **Document:** HTML is rendered with its snapshot, and the browser checks root, generation and route identities before hydrating.
- **Data response:** a data response is applied only if it matches the navigation that is still current.

## Shared native analysis for the editor and compiler

```mermaid
flowchart TD
  Editor["Zed or VS Code"] --> Adapter["Joinbud editor adapter"]
  Editor --> TS["Existing TypeScript service"]
  Adapter --> LSP["Native Rust language server"]
  LSP --> Analysis["Shared Joinbud analysis"]
  Compiler["Joinbud compiler and CLI"] --> Analysis
  Analysis --> Contracts["Generated application contracts"]
  Contracts --> TS
```

Your editor and the compiler run the same Rust analysis, so diagnostics in the editor always match what the build does.

- **Editor side:** Zed or VS Code talks to the Joinbud adapter, which runs the native Rust language server, alongside the usual TypeScript service.
- **Build side:** the compiler and CLI call the same analysis.
- **Contracts:** that analysis generates application contracts, such as routes and services, which the TypeScript service reads to type-check your code.
