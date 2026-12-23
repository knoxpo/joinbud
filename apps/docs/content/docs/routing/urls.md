# URLs and query parameters

The router reads and writes one canonical form of every URL, and decodes query fields into typed values through codecs you declare per route.

You rarely handle raw URLs yourself: the matcher builds them from route IDs and parses them into plans. Reach for this page when you need typed query fields such as filters and page numbers, when you want to read a URL's parts without matching routes, or when you need to know why a URL was rejected.

## Reading a URL

`parseRouteUrl(href)` splits a root-relative URL into decoded parts, and `serializeRouteUrl(url)` writes them back in canonical form. Neither one matches routes:

::example routing-urls#parse

The canonical form is what the router writes into history and compares when it decides whether two URLs are the same:

- Each path segment is decoded once. An encoded slash, `%2F`, stays inside its segment as data.
- A single trailing slash is removed, except for `/` itself.
- Query keys are sorted, and repeated values of one key keep their order. `+` in a query reads as a space, and spaces are written as `%20`.
- Only ASCII letters, digits and `-._~` stay unescaped. Escapes use uppercase hex.
- The fragment is kept for the browser, but never takes part in matching, guards or server requests.

::demo routing-url Edit a URL and see its canonical form, its decoded parameter and its typed query fields, or the code it is rejected with. The route is products/:category with the fields page, sort and tag.

## Typed query fields

Declare a route's query fields with `defineQuery` and the built-in codecs. Matched values arrive decoded in `queryParams`, and a value equal to its default is left out of built URLs:

::example routing#query

| Codec                                  | Value                                                             |
| -------------------------------------- | ----------------------------------------------------------------- |
| `query.integer({ default, min, max })` | A safe decimal integer within the inclusive bounds                |
| `query.enum(choices, { default })`     | One of a fixed set of strings                                     |
| `query.repeated()`                     | Every value of a repeated key, in URL order, including empty ones |

Query fields are inherited: a child route can read and set its ancestors' fields. `matcher.queryHref(plan, id, changes, removals)` changes some fields of an active route and keeps everything else, including keys no route declares, the fragment and open outlets. Navigating to an absolute target replaces the whole query.

The raw values are always available too. `match.queryParamMap.get(key)` returns the first value and `getAll(key)` all of them, for declared and undeclared keys alike.

### Writing your own codec

When the built-in codecs do not fit, write a `QueryCodec` with `parse` and `serialize`. `parse` receives every raw value of the key, in URL order, and an empty list when the key is absent. Return an empty list from `serialize` to leave a value out of the URL:

::example routing#codec

### Required and strict fields

Mark a codec `required: true` when a route cannot work without the field, such as a search term. Typed links must then supply it, and an incoming URL without it fails with `invalid-query`. Add `strictQuery: true` to a route to reject keys that no active route declares, instead of keeping them:

::example routing-urls#strict

## Named outlets in the URL

Named outlet branches are written into the query under the reserved key `__jb_outlet`. Each value is a compact JSON tuple of the owner's route trail, the outlet name and the child's path segments, so a pasted link restores every open outlet. `parseRouteUrl` returns them as `url.outlets`. Build these values with `matcher.outletHref` rather than by hand; see [Outlets](outlets.md).

## Rejected URLs

A malformed URL fails with a `RouteError` whose `code` says why. The router never guesses a fix:

| Code                                 | Cause                                                             |
| ------------------------------------ | ----------------------------------------------------------------- |
| `invalid-escape`, `invalid-utf8`     | A bad percent escape, or bytes that are not UTF-8                 |
| `invalid-character`                  | Raw spaces, backslashes or control characters                     |
| `empty-path-segment`, `dot-segment`  | `//` inside a path, or a `.` or `..` segment                      |
| `url-too-long`, `outlet-too-deep`    | Longer than 8,192 characters, or outlets nested deeper than 32    |
| `invalid-query`, `unknown-query-key` | A value a codec refuses, a missing required field, a strict query |
| `unmatched-primary`                  | No route matches the path                                         |

On the server these input errors become `400` responses, and an unmatched URL becomes `404`.

## Pitfalls

- Use the same codec object when two active routes declare the same key. Different codecs for one key fail with `query-codec-conflict`.
- Keep codecs pure. They run during matching, for every URL, including ones that are never committed.
- Never put secrets or personal data in query fields. URLs end up in history, logs and shared links.
- Do not rely on the fragment for anything a server or guard must see: it never reaches the server.

## API reference

- [`parseRouteUrl`](/docs/api/router/parseRouteUrl), [`serializeRouteUrl`](/docs/api/router/serializeRouteUrl), [`RouteError`](/docs/api/router/RouteError)
- [`defineQuery`](/docs/api/router/defineQuery), [`query`](/docs/api/router/query), [`QueryCodec`](/docs/api/router/QueryCodec), [`QueryParamMap`](/docs/api/router/QueryParamMap)
- [`OutletBranch`](/docs/api/router/OutletBranch), [`OwnerTrail`](/docs/api/router/OwnerTrail), [`RouteMatcher`](/docs/api/router/RouteMatcher)
