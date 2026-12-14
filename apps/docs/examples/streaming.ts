/** Render a checkout page per request, stream it on Bun or Node, and hand its approved state to the browser. */
import assert from 'node:assert/strict';
import { PassThrough, type Writable } from 'node:stream';
import { token } from '@joinbud/di';
import { computed, linkedSignal, signal } from '@joinbud/signals';
import {
  bigintSlot,
  createHydrationRegistry,
  createTransferWriter,
  type TransferSchema,
  type TransferSlot,
} from '@joinbud/ssr';
import { pipeRequest } from '@joinbud/ssr/node';
import { bindRequestStream, createRequestScope, renderRequestStream } from '@joinbud/ssr/server';
import { createElement } from 'react';

// #region request-scope
// A request-specific value: who is signed in for this request only.
const CurrentUser = token<string>('CurrentUser');

function openRequest(signal: AbortSignal, user: string) {
  // Each request gets its own root injector. Nothing it creates is shared with
  // other requests, and its work stops when `signal` aborts.
  return createRequestScope(signal, [{ provide: CurrentUser, useValue: user }]);
}
// #endregion

// #region web-stream
function Checkout({ user }: { user: string }) {
  return createElement('h1', null, `Checkout for ${user}`);
}

// Bun.serve and other Web Streams hosts: answer with the HTML stream.
async function handleCheckout(request: Request) {
  const scope = openRequest(request.signal, 'Ada');

  // Server I/O runs through `load`, so it is cancelled if the client disconnects.
  const user = await scope.load(async (abort) => {
    abort.throwIfAborted();
    return scope.injector.get(CurrentUser); // e.g. read the session from a database
  });

  // The scope stays alive until the stream ends, fails or is cancelled.
  const html = await renderRequestStream(scope, createElement(Checkout, { user }));
  return new Response(html, { headers: { 'content-type': 'text/html' } });
}
// #endregion

// #region node-stream
// Node's http server: pipe into the response, which is a writable stream.
// Node has no Request.signal, so abort the scope yourself when the client leaves.
function handleCheckoutOnNode(response: Writable) {
  const disconnected = new AbortController();
  response.on('close', () => disconnected.abort());
  const scope = openRequest(disconnected.signal, 'Ada');
  const user = scope.injector.get(CurrentUser);
  return pipeRequest(scope, createElement(Checkout, { user }), response);
}
// #endregion

// #region bind-stream
// Any other stream, such as a Server Components Flight response, can share
// the request's lifetime: the scope closes when the stream is done.
function relayFlight(request: Request, flight: ReadableStream<Uint8Array>) {
  const scope = createRequestScope(request.signal);
  return new Response(bindRequestStream(scope, flight));
}
// #endregion

// #region transfer-schema
// Only these fields may cross from server to browser. Amounts are in cents.
const subtotal = bigintSlot('cart-subtotal');
const payableFor = bigintSlot('payable-for-subtotal');
const payable = bigintSlot('payable');

// A custom slot: decoders receive untrusted input, so validate it.
const giftNote: TransferSlot<string> = {
  id: 'gift-note',
  version: 1,
  encode: (value) => value,
  decode(input) {
    if (typeof input !== 'string') throw new Error('Expected a gift note');
    return input;
  },
};

const checkoutSchema: TransferSchema = {
  root: 'checkout',
  slots: [subtotal, payableFor, payable, giftNote],
};
// #endregion

// #region transfer-capture
// Server: capture approved values while rendering, then seal them for the page.
// The generation ('render-41') identifies this render; the browser must use the same one.
const writer = createTransferWriter(checkoutSchema, 'render-41');
writer.capture('cart', subtotal, 4999n);
writer.capture('cart', payableFor, 4999n); // the subtotal the user's credit was applied to
writer.capture('cart', payable, 4500n); // after store credit
writer.capture('cart', giftNote, 'Happy birthday!');

// Names the boundaries that read these values. Embed the text in an inert
// <script type="application/json"> element.
const payload = writer.seal(['order-total', 'gift-message']);
// #endregion

// #region hydrate
// Browser: validate the payload, then restore source values first.
const registry = createHydrationRegistry(checkoutSchema);
const snapshot = registry.open('render-41', payload);

const cartSubtotal = signal(snapshot.read('cart', subtotal));
const note = signal(snapshot.read('cart', giftNote));
// By default the payable amount follows the subtotal...
const amountDue = linkedSignal({ source: cartSubtotal, computation: (cents) => cents });
// ...but keep the server's override if it was made against this same subtotal.
if (snapshot.read('cart', payableFor) === cartSubtotal()) {
  amountDue.set(snapshot.read('cart', payable));
}

// Derived state is created after restoring, so it starts from the server's values.
const label = computed(() => `${amountDue()} cents: ${note()}`);
console.log(label()); // "4500 cents: Happy birthday!"
// #endregion

// #region boundaries
// Each boundary reports when React has hydrated it. Until then its reads come
// from the snapshot, even if live state has already moved on.
cartSubtotal.set(5999n); // the user added an item; amountDue resets to 5999n
snapshot.read('cart', payable); // still 4500n for the not-yet-hydrated boundary

snapshot.complete('order-total');
snapshot.complete('gift-message'); // the last boundary: the snapshot is released
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(amountDue(), 5999n);
assert.equal(snapshot.pending, 0);
registry.dispose();

const verifyRegistry = createHydrationRegistry(checkoutSchema);
const verifySnapshot = verifyRegistry.open('render-41', payload);
verifySnapshot.complete('order-total');
assert.equal(verifySnapshot.pending, 1);
assert.equal(verifySnapshot.read('cart', payable), 4500n);
verifyRegistry.dispose();
assert.equal(label(), '5999 cents: Happy birthday!');

const request = new Request('https://shop.example.test/checkout');
const response = await handleCheckout(request);
assert.match(await response.text(), /<h1>Checkout for Ada<\/h1>/);

const destination = new PassThrough();
let nodeHtml = '';
destination.on('data', (chunk) => {
  nodeHtml += chunk.toString();
});
await handleCheckoutOnNode(destination);
assert.match(nodeHtml, /<h1>Checkout for Ada<\/h1>/);

const flight = new Response('approved data').body;
assert(flight);
assert.equal(await relayFlight(request, flight).text(), 'approved data');

const owner = openRequest(new AbortController().signal, 'Grace');
assert.match(
  await new Response(
    await renderRequestStream(owner, createElement(Checkout, { user: 'Grace' })),
  ).text(),
  /Grace/,
);
assert(owner.signal.aborted);
await owner.close();
