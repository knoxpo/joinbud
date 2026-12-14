# Architecture diagrams

The first fourteen figures reproduce the readable v1.1 engineering specification. The optional compute figures describe the planned Rust and Go phases.

The v1.3 announcement confirms three routing illustrations. Their original Library diagrams were unavailable. The three routing figures below were drawn for this gallery from the announced routing contract and the implemented router. The final figure reproduces the Mermaid source in the v1.4 editor announcement. [React dependency injection design conversation](https://chatgpt.com/c/6b1ce6fe-9444-83ee-8231-3f13b7d62c2c)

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

## Identity survives removal and movement

```mermaid
flowchart TD
  Old["Before: A at 0, B at 1, C at 2"] --> Remove["Remove A"]
  Remove --> New["After: B at 0, C at 1"]
  Remove --> Dispose["Dispose A subtree and jobs"]
  New --> B["B keeps its node ID and touched state"]
  New --> C["C keeps its node ID and validation state"]
```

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
