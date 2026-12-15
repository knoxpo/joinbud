/** Read a shop URL's parts, write its canonical form and declare a strict, typed search query. */
import assert from 'node:assert/strict';
import {
  createRouteMatcher,
  defineQuery,
  defineRoutes,
  parseRouteUrl,
  type QueryCodec,
  query,
  RouteError,
  serializeRouteUrl,
} from '@joinbud/router';

// #region parse
// parseRouteUrl splits a root-relative URL into decoded parts. It never matches routes.
const url = parseRouteUrl('/products/desk%2Flamp/?sort=price&q=oak+desk#specs');
url.primary; // ['products', 'desk/lamp']: an encoded slash stays inside one segment
url.queryPairs; // [['q', 'oak desk'], ['sort', 'price']]
url.outlets; // []: named outlet branches, if any
url.fragment; // 'specs'

// serializeRouteUrl writes the one canonical spelling of the same URL.
serializeRouteUrl(url); // '/products/desk%2Flamp?q=oak%20desk&sort=price#specs'
// #endregion

// #region strict
// A search term that every link must carry, and a page number with a default.
const searchTerm: QueryCodec<string, string> = {
  required: true,
  parse: (values) => values[0] ?? '',
  serialize: (term) => [term],
};
const searchQuery = defineQuery({ q: searchTerm, page: query.integer({ min: 1, default: 1 }) });

const search = createRouteMatcher(
  // strictQuery rejects keys that no active route declares, such as tracking parameters.
  defineRoutes([{ id: 'search', path: 'search', query: searchQuery, strictQuery: true }]),
  { rootId: 'search' },
);
const results = await search.recognize('/search?q=lamp&page=2');
results.get('search')?.queryParams; // { q: 'lamp', page: 2 }
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(url.primary, ['products', 'desk/lamp']);
assert.deepEqual(url.queryPairs, [
  ['q', 'oak desk'],
  ['sort', 'price'],
]);
assert.deepEqual(url.outlets, []);
assert.equal(url.fragment, 'specs');
assert.equal(serializeRouteUrl(url), '/products/desk%2Flamp?q=oak%20desk&sort=price#specs');

assert.deepEqual({ ...results.get('search')?.queryParams }, { q: 'lamp', page: 2 });
// The typed href requires `q`, and leaves the default page out.
assert.equal(await search.href({ routeId: 'search', query: { q: 'desk' } }), '/search?q=desk');

const code = async (href: string) => {
  try {
    await search.recognize(href);
    return 'ok';
  } catch (error) {
    return error instanceof RouteError ? error.code : 'other';
  }
};
assert.equal(await code('/search?page=2'), 'invalid-query');
assert.equal(await code('/search?q=lamp&utm_source=mail'), 'unknown-query-key');
assert.equal(await code('/search?q=lamp&page=0'), 'invalid-query');
assert.equal(await code('/search/'), 'invalid-query');
