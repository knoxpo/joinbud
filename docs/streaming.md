# Streaming, hydration and React Server Components

## Request lifetime

Create a request with `createRequestScope(request.signal, providers)`. Its injector begins inactive. Each root has its own service cache, loader set and abort signal. Capture the request explicitly in components and loaders. Call `scope.load` for server I/O and observe the signal in the loader. Its returned promise must include its asynchronous cleanup. A request waiting on an application loader that ignores cancellation remains alive until the loader settles.

On Bun, `renderRequestStream` uses React's Web Streams renderer. The wrapper keeps the scope alive through EOF, read failure, cancellation or an aborted request. For Node, `pipeRequest` uses React's pipeable renderer and waits for the supplied writable's finish, error or premature close. The HTTP host connects client disconnects to an AbortController. React may recover from a late boundary exception by emitting a client-render instruction. The host receives that diagnostic and keeps the scope through delivery. Client activation belongs to the browser. [React Web Streams](https://react.dev/reference/react-dom/server/renderToReadableStream) and [React pipeable streams](https://react.dev/reference/react-dom/server/renderToPipeableStream)

## Scoped initial state

Define a stable root, a per-request or navigation generation, deterministic service/form instance IDs and a versioned codec allowlist. A writer captures one value per instance and field. Its codec encodes plain finite JSON. The encoder copies those values and checks limits. The receiver validates the root, generation, field version and application codec before installing any entries. One built-in codec represents a bigint as a tagged canonical decimal string. The sealed snapshot is escaped for an inert JSON script and also works over a separate same-origin response. The default bound is 256 KiB with a maximum field nesting depth of 32. Both are configurable.

Read the sealed version during server rendering. In the browser, restore approved source values before constructing linked values and computed state. Restore a linked override only if its transferred source revision matches. Construct derived observers and activate client effects after restoration. The checked example restores a revision and a manually overridden credit, then checks the next source update resets it. [Runnable example](../apps/docs/examples/streaming.ts)

Register every dependent boundary before rendering. A boundary's hydration getter reads the immutable snapshot while normal subscriptions read live state. Complete the boundary after React commits it, or when the host abandons it. The last completion releases the retained values. Opening a new, validated generation supersedes the previous generation and releases its remaining boundaries. A failed replacement leaves the previous data available. Dispose the registry when the host root unmounts. The current release supports preloaded, sealed logical versions. Streaming arbitrary later mutations with independent boundary payloads requires additional ownership and protocol work.

## Pinned RSC host

The private Vite fixture has separate RSC, SSR and client builds. The React Server Component reads its explicit request principal through `@joinbud/ssr/rsc`, which the package exports under the `react-server` condition. The regular browser condition rejects this import. Admission runs on both the document request and each Flight GET. The fixture's synthetic cookie identifies its test principal. Production authorization belongs to the host.

The RSC entry passes only the selected seed to a Client Component. The SSR entry decodes React's Flight result and renders initial HTML. The client decodes Flight through the same host, hydrates the document and refreshes it. A refreshed seed replaces a pristine input. A dirty input retains the edit until its user explicitly accepts the latest revision. Both host and browser run React in production mode for this test. [Vite RSC plugin 0.5.41](https://registry.npmjs.org/@vitejs/plugin-rsc/0.5.41), [React Flight 19.3.1](https://registry.npmjs.org/react-server-dom-webpack/19.3.1) and [React Server Components](https://react.dev/reference/rsc/server-components)

## Reproduce

Run from the repository root after a frozen workspace install.

```sh
bun run build:packages
bun test packages/ssr/src/snapshot.test.ts
bun apps/streaming/test-host.mjs
node apps/streaming/test-host.mjs
bun run --cwd apps/streaming test:browser
bun run --cwd apps/rsc test:browser
bun apps/docs/examples/streaming.ts
bun apps/docs/examples/rsc.ts
```

The HTTP fixtures create concurrent users, hold a slow loader, abort connections before and after the shell, and reject a Suspense loader after the shell. The selective hydration fixture delays one boundary in installed Chrome and edits the live revision while that boundary still shows server HTML. It checks frozen initial reads, original DOM identity, eventual live state, boundary release and recoverable errors. The RSC fixture independently checks the actual Flight content type, request authorization, production browser chunks and dirty-state refresh. The registry stress test supersedes 1,000 unfinished generations and checks every retired handle. These fixtures cover the specified hosts and preloaded snapshot path.
