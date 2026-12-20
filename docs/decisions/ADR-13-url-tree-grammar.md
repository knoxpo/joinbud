# ADR-13: Routing URL-tree grammar and canonical encoding

- Status: Accepted for Phase 1 (implemented and tested). The public wire format is not frozen until the independent review in [the v1.4 review](../reviews/phase-1-v1.4-review.md) (O1) closes.
- PRD: §23.2 item 13, ROUTE-14, D-25, R-19
- Detail: [URL grammar](../routing-url.md), [headless routing](../routing-headless.md)

## Context

Named outlets must be shareable through the URL and reconstruct on direct load, refresh, SSR and history traversal. The PRD's parenthesized example is explicitly not a parser specification.

## Decision

Implemented in `packages/router/src/url.ts` and `matcher.ts`:

- The primary path keeps its ordinary slash form. Each named branch is a repeated query field `__jb_outlet` whose value is a compact JSON tuple `[ownerTrail, localName, relativeSegments]`, percent-encoded once.
- The owner trail is an ordered list of `[edge, routeId]` pairs from the router root, including pathless routes. `edge` is `null` for primary steps.
- Canonical encoding leaves only `A–Z a–z 0–9 - . _ ~` unescaped with uppercase hex. Ordinary query keys sort by UTF-8 bytes; named tuples sort by owner-trail length, owner bytes, then name. The fragment is last and never affects recognition.
- Rejected input: raw spaces or backslashes, bad percent triplets, ill-formed UTF-8, lone surrogates, control characters, interior empty segments, dot segments, duplicate owner/name assignments, orphan tuples.
- Matching selects the first complete match in declaration order; terminal `**` wildcards are scoped to their branch.

## Alternatives considered

- Angular-style auxiliary path suffix `(a//b:c)`: needs its own escaping grammar and cannot address pathless owners cleanly.
- Hash-based outlet state: not sent to the server, so SSR could not reconstruct it.
- Opaque state IDs: not shareable or reconstructable.

## Consequences

URLs with named outlets are longer and less readable. `__jb_outlet` is reserved and unavailable to application query codecs.

## Evidence

- `tests/fixtures/router/url-cases.json` (35 cases) consumed by `bun test packages/router` (`router.test.ts`).
- `bun run test:routing`: encoded slash in the address bar, history traversal and reload in Chrome.
