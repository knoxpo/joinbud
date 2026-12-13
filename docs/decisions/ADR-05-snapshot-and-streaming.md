# ADR-05: Snapshot codec, streaming boundaries, request context and redaction

- Status: Accepted
- PRD: §23.2 item 5, D-11
- Detail: [streaming guide](../streaming.md)

## Context

SSR must isolate requests, transfer only approved data, and hydrate delayed boundaries from the same values the server rendered.

## Decision

Implemented in `packages/ssr/src` with subpaths `@joinbud/ssr/server`, `@joinbud/ssr/node` and `@joinbud/ssr/rsc` (the last only under the `react-server` condition):

- `createRequestScope(request.signal, providers)` gives each request its own inactive injector, service cache, loader set and abort signal. `scope.load` ties server I/O to the request.
- `renderRequestStream` (Bun Web Streams) and `pipeRequest` (Node) keep the scope alive until EOF, error, cancellation or abort.
- The snapshot has a stable root, a per-request generation, deterministic instance IDs and a versioned codec allowlist. Values are plain finite JSON; bigint uses a tagged decimal string. Defaults: 256 KiB and nesting depth 32, both configurable. The sealed snapshot is escaped for an inert JSON script.
- The browser validates root, generation, field version and codec before installing values, then builds derived state and activates effects.
- Each dependent boundary registers before render and reads the immutable snapshot until React commits it. A newer validated generation supersedes and releases the old one.
- Redaction: only values a writer captures through an approved codec are sent. Sensitive form fields block snapshotting (ADR-04). Router transfer is separate (ADR-16).

## Alternatives considered

- Serialize the whole service graph: leaks data and couples client and server internals.
- Global per-process caches: request leakage.
- Streaming later mutations per boundary: needs more protocol work; not supported in this release.

## Consequences

Only preloaded, sealed logical versions are supported. RSC support is limited to the host in ADR-01.

## Evidence

- `bun test packages/ssr` (`snapshot.test.ts`, `stream-ownership.test.ts`).
- `bun run test:streaming`: concurrent users, slow loader, aborts before and after the shell, Bun and Node hosts, selective hydration in Chrome.
- `bun run test:rsc`: Flight content type, authorization and dirty-state refresh.
