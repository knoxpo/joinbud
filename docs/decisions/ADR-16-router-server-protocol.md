# ADR-16: Router server data protocol, execution lanes and hydration

- Status: Accepted (client-only SSR fallback implements the configuration-error branch only)
- PRD: §23.2 item 16, D-26, §8A.13
- Detail: [server routing](../routing-server.md)

## Context

Server navigation must authorize independently of the client, refuse to splice data into a different branch, and hand SSR results to hydration without refetching.

## Decision

Implemented in `packages/router/src/server.ts` and `transfer.ts`, exported as `@joinbud/router/server` (absent from browser imports):

- `prepareRouteDocument(request, matcher, options)` creates a fresh injector and navigation per GET. Unaccepted documents return a Fetch `Response`: 403 denial, 404 unmatched or `RouteError('record-not-found')`, 307 approved root-relative redirect.
- `selectData(frame)` allowlists transfer fields; the default selects none. The transfer holds protocol version 1, generation, root ID, canonical href, ordered instance keys and validated plain records.
- `navigation.hydrate(transfer, generation, href)` repeats shared recognition and compares keys. A mismatch returns `route-match-conflict` and publishes nothing.
- `createRouteDataLoader(endpoint, generation)` posts protocol, generation, root, href without fragment and expected instance keys. `handleRouteData` recognizes and authorizes independently and returns 409 on disagreement. No automatic same-URL retry.
- A route marked `entryEnvironment: 'client'` produces a configuration error at initial SSR. A matching client fallback boundary is not implemented.
- RSC claims are limited to the separate `apps/rsc` fixture (ADR-01).

## Alternatives considered

- Trust the client's plan: authorization bypass.
- Re-run resolvers during hydration: duplicate requests and mismatches.
- Silent rematch on conflict: could publish a branch the user did not navigate to.

## Consequences

Applications must codec non-JSON values themselves and embed the transfer with correct escaping.

## Evidence

- `bun test packages/router` (`server.test.ts`): interleaved request roots, abort, plan/generation mismatch, redirects, malformed transfer.
- `bun run test:routing`: document denial, zero hydration fetches, one POST each for denial and conflict in Chrome.
