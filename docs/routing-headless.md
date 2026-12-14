# 1.R1 · Headless routing

`@joinbud/router` matches first-party application URLs in Bun, a browser or a server host. Its only runtime dependency is `@joinbud/di`. Import outlets and links separately from `@joinbud/react/router`. The [invoice example](../apps/docs/examples/routing.ts) uses a lazy feature under a workspace path, inherits both parameter values and opens an invoice's named inspector alongside the items page.

## Declare and recognize routes

`defineRoutes` preserves literal route IDs, paths, children and codec types. The same route model accepts a static component, a separate `loadComponent` callback, an inline child list or a `loadChildren` callback. A group may omit its component. Paths support literals, whole-segment `:name` parameters, empty paths and terminal `**` wildcards scoped to their branch. A route's ID is globally unique within the router. Ancestry follows the declared tree.

`createRouteMatcher(routes, {rootId})` builds the index of eagerly declared routes. Recognition evaluates declarations in order and selects the first complete match. It loads the child definitions needed along candidate paths. Recognizing or formatting a URL leaves lazy component loaders untouched. Concurrent calls through the same matcher share one in-flight child import. The matcher publishes a loaded group only after validating its declarations. A failed import rejects with `lazy-load-failed` and releases its pending entry, allowing a later explicit request to try again.

A successful `recognize(href)` returns a candidate plan. `plan.get(id)` infers the inherited parameter and decoded query fields for the selected ID. `plan.url.queryPairs` retains repeated raw query fields, including fields outside an individual route's codec contract. The plan's `instanceKey` reflects the root ID, placement trail and consumed concrete segments. Retained ancestors keep their keys when a child outlet opens. Changing a business parameter produces a new key. Assign distinct root IDs to independent applications, and reuse the matching ID across one server/client pair.

Use `defineQuery` to preserve the input type of each codec. A field with `required: true` needs a value on absolute navigation and in the URL, including when inherited by a child. An absent optional field passes an empty list to the parser. Share the same codec object when overlapping active routes use the same query key. Codec callbacks should be pure and return immutable application values.

`query.integer` validates decimal safe integers against inclusive bounds. `query.enum` accepts declared choices. Both reject repeated scalar fields and omit the default on serialization. `query.repeated()` preserves string order, duplicates and empty values. For an active route, `matcher.queryHref(plan, 'invoice-list', { page: 2 }, ['tag'])` updates the page, removes the optional tag and preserves unrelated raw keys, the fragment and outlet assignments. The [checked example](../apps/docs/examples/routing.ts) exercises this merge and removal. Absolute navigation replaces the query.

## Build links

`matcher.href(target)` infers placement from the declaration, accepts the target ID's inherited parameters, invokes its query serializers and verifies that the constructed URL actually recognizes the requested ID. A shadowed declaration or invalid query produces a diagnostic. A wildcard serves incoming URLs and cannot serve as a typed link target.

A cold link to an ID inside an unloaded feature needs an index indicating where that ID is declared. `RouterOptions.lazyAncestors` supplies the ordered lazy owner IDs. An initial URL match can instead discover its branch directly. This iteration accepts the index explicitly for a cold typed link. The 1.R5 generator supplies it from source declarations. The runtime never searches unrelated lazy modules for a guessed target. Invalid or absent metadata produces `invalid-lazy-hint` or `unknown-route-id`.

`outletHref(plan, owner, name, segments)` edits one outlet in a recognized plan. A null owner selects this router's root. A null path closes the addressed outlet and descendants. Omitted sibling assignments survive. A handle from another plan is rejected. Empty and nested pathless owners are addressed through the [wire grammar](routing-url.md). The method validates the new complete plan before returning the shareable URL.

## Coordinate history

The memory and browser location adapters expose `current`, `push`, `replace`, `go` and `onPop`. Each managed entry has a lineage, index and unique key. A replacement preserves its key. Browser traversals are asynchronous. Subscribe to `onPop` to observe the resulting entry. Foreign browser entries have null coordinates and retain their existing history state on replacement. This supplies coordinates for later cancellation/recovery work. Navigation commit, guards, resolver execution, DI scopes and dirty-draft confirmation belong to 1.R2.

## Verification

From the workspace root, run `bun test packages/router`, `bun run typecheck` and `bun run examples:check`. Build the router with `bun run --cwd packages/router build`, then run `bun run --cwd packages/router test:browser` with an installed Chrome or `CHROME_PATH`. The browser fixture exercises an encoded slash through the address bar, managed and foreign history entries, replacement, backward/forward traversal and a direct reload.

The executable tests use the [35-case URL corpus](../tests/fixtures/router/url-cases.json), lazy import failure/retry, shadowed targets, independent concurrent parameter views, nested named branches, preserved siblings and negative TypeScript targets. React rendering, SSR data authorization, hydration matching, generated file routes, VS Code/Zed IntelliSense and routing benchmarks have their own Phase 1 gates.

## Committing a navigation

The browser navigation owner resolves selected component loaders before changing history. A throwing loader or cancelled navigation leaves the prior route and its injector in place. Recognition alone still leaves component imports untouched. Guard and resolver callbacks may call `inject()` synchronously. Capture values before the first await. Candidate callbacks use their provisional resolution, ancestor guards use that ancestor’s scope and leave guards see the current committed owner.

A navigation preserving every matched instance and parsed query value reuses its data. Fragments and undeclared query keys alone do not cause a refetch. When session permissions change, pass `{ revalidate: true }` to repeat entry and resolution. HTTP data requests authorize independently and reject cross-origin browser requests.
