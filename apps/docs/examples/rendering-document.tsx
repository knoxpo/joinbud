/** Stream a product page's full HTML document: the shell first, then slower reviews when their data arrives. */
import assert from 'node:assert/strict';
import { createRequestScope, renderRequestStream } from '@joinbud/ssr/server';
import { type ReactNode, Suspense, use } from 'react';

// #region document
// The whole HTML document is a React tree. The browser entry is a module script.
function Document({ title, children }: { title: string; children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <title>{title}</title>
      </head>
      <body>
        <div id="root">{children}</div>
        <script type="module" src="/assets/client.js" />
      </body>
    </html>
  );
}
// #endregion

// #region suspense
// Your reviews API. Pass the signal so a cancelled request stops the fetch.
const reviewsApi = {
  async list(productId: string, signal: AbortSignal): Promise<string[]> {
    const response = await fetch(`https://reviews.example.test/${productId}`, { signal });
    return response.json();
  },
};

// Reviews are slow. Suspense lets the shell go out first, with a fallback.
function Reviews({ reviews }: { reviews: Promise<string[]> }) {
  return (
    <ul>
      {use(reviews).map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  );
}

function ProductPage({ reviews }: { reviews: Promise<string[]> }) {
  return (
    <main>
      <h1>Desk lamp</h1>
      <Suspense fallback={<p>Loading reviews</p>}>
        <Reviews reviews={reviews} />
      </Suspense>
    </main>
  );
}
// #endregion

// #region handler
async function handleProduct(request: Request) {
  const scope = createRequestScope(request.signal);
  // Start the slow query without awaiting it. The scope cancels it if the client leaves.
  const reviews = scope.load((signal) => reviewsApi.list('desk-lamp', signal));

  const page = (
    <Document title="Desk lamp">
      <ProductPage reviews={reviews} />
    </Document>
  );
  // Report errors React recovers from, such as a failed boundary rendered in the browser.
  const body = await renderRequestStream(scope, page, (error) => console.error(error));
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
// #endregion

// The reviews API answers only when the verification below says so.
const gate = Promise.withResolvers<void>();
globalThis.fetch = (async () => {
  await gate.promise;
  return Response.json(['Bright and warm', 'Sturdy base']);
}) as unknown as typeof fetch;

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const response = await handleProduct(new Request('https://shop.example.test/products/desk-lamp'));
assert(response.body);
const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();

// The first chunk is the shell: the heading and the fallback, without reviews.
const first = await reader.read();
assert(!first.done);
assert.match(first.value, /^<!DOCTYPE html><html lang="en">/);
assert.match(first.value, /<h1>Desk lamp<\/h1>/);
assert.match(first.value, /Loading reviews/);
assert.doesNotMatch(first.value, /Bright and warm/);
assert.match(first.value, /<script type="module" src="\/assets\/client.js"><\/script>/);

// Then the reviews arrive and React streams them into place.
gate.resolve();
let rest = '';
for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += chunk.value;
assert.match(rest, /<li>Bright and warm<\/li><li>Sturdy base<\/li>/);
