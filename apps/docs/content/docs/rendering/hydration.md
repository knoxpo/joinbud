# Transferring state and hydration

A transfer schema lists the values that may travel from server to browser, so the browser can hydrate the server's HTML from exactly the values it was rendered with.

Hydration attaches React to HTML that is already on the page instead of rendering it again. It only works if the browser's first render produces the same HTML as the server's. If a value differs, such as a stock count that changed in between, React throws the server's HTML away and renders from scratch. So any state that the server rendered with, and the browser cannot compute on its own, must travel with the page.

Route data has its own transfer; see [Routes and data on the server](routes.md). Use the schema on this page for state that lives in services and signals.

## Define what may be transferred

A `TransferSchema` has a stable `root` and a list of versioned slots. Each `TransferSlot` has an `id`, a `version` and `encode` and `decode` functions. `bigintSlot(id)` is a built-in slot for `bigint` values. Keep the schema in a module both bundles import:

::example rendering-hydration#schema

Nothing outside the schema can be written. Decoders receive untrusted input from the page, so validate it. Payloads are limited to 256 KiB and a nesting depth of 32 by default; set `maxBytes` and `maxDepth` on the schema to change that.

## Render from the snapshot on both sides

A component reads a value through `useSignalValue` with a second argument. While React hydrates, it reads the transferred value from the snapshot; after that, the live signal. When its boundary has hydrated, it tells the snapshot with `complete`:

::example rendering-hydration#component

On the server, capture the values with a `TransferWriter`, seal them, and render from the sealed payload. Reading the same payload on both sides is what keeps the HTML identical:

::example rendering-hydration#server

`seal(boundaries)` takes the names of every boundary that reads the values and returns JSON with `<`, `>` and `&` escaped, so it is safe inside a `script type="application/json"` element. Render it as the element's text: React writes script text as it is.

## Hydrate in the browser

The browser entry reads that script element, opens the same generation and restores source signals before creating any computed values or effects. Then it hydrates:

::example rendering-hydration#client

`open` validates the root, the generation, each slot's version and each decoder before anything is installed. A payload from a different render is refused.

## What happens, step by step

```mermaid
sequenceDiagram
  participant Server
  participant Page as HTML page
  participant Browser
  Server->>Server: capture approved values
  Server->>Server: seal with boundary names
  Server->>Server: render from the sealed payload
  Server-->>Page: stream HTML and JSON script
  Browser->>Page: read JSON script
  Browser->>Browser: open generation, validate
  Browser->>Browser: restore source signals
  Browser->>Browser: hydrateRoot
  Note over Browser: boundaries read the snapshot
  Browser->>Browser: each boundary calls complete
  Note over Browser: last complete releases the snapshot
```

While a boundary is still waiting to hydrate, for example a slow Suspense boundary, its reads come from the snapshot even if the live signal has already changed. That is why the snapshot is immutable and released only after the last boundary completes.

## Linked and computed state

Restore sources first, then build derived state on top of them, so computed values start from the server's values. A `linkedSignal` override, such as a price after store credit, should only be restored if it was made against the same source value. The checkout example transfers both and checks:

::example streaming#hydrate

Each boundary completes once React has hydrated it. Until the last one does, the snapshot keeps answering with the server's values:

::example streaming#boundaries

## Pitfalls

- **Values only the browser knows.** `Date.now()`, `Math.random()`, `localStorage` and the window size differ between server and browser. Transfer them, or render them after hydration in an effect.
- **Forgetting a boundary name.** `seal` must list every boundary that calls `complete`. A boundary that never completes keeps the snapshot alive until `registry.dispose()`.
- **Private fields.** Everything captured ends up in the page source. Capture only what the user may see.
- **Different generations.** The server and browser must pass the same generation string to `createTransferWriter` and `open`.
- **Streaming later updates.** A snapshot is one sealed version, captured before rendering. Values that change while the page streams are not sent as separate updates.

## API reference

- [`TransferSchema`](/docs/api/ssr/TransferSchema), [`TransferSlot`](/docs/api/ssr/TransferSlot), [`bigintSlot`](/docs/api/ssr/bigintSlot)
- [`createTransferWriter`](/docs/api/ssr/createTransferWriter), [`TransferWriter`](/docs/api/ssr/TransferWriter)
- [`createHydrationRegistry`](/docs/api/ssr/createHydrationRegistry), [`HydrationRegistry`](/docs/api/ssr/HydrationRegistry), [`HydrationSnapshot`](/docs/api/ssr/HydrationSnapshot)
- [`useSignalValue`](/docs/api/react/useSignalValue)
