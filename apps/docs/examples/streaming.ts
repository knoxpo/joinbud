/** Capture a scoped bigint, restore a linked override and keep an immutable snapshot through hydration. */
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { token } from '@joinbud/di';
import { computed, linkedSignal, signal } from '@joinbud/signals';
import {
  bigintSlot,
  createHydrationRegistry,
  createTransferWriter,
  type HydrationRegistry,
  type HydrationSnapshot,
  type TransferSchema,
  type TransferSlot,
  type TransferWriter,
} from '@joinbud/ssr';
import { pipeRequest } from '@joinbud/ssr/node';
import {
  bindRequestStream,
  createRequestScope,
  type RequestScope,
  renderRequestStream,
} from '@joinbud/ssr/server';
import { createElement } from 'react';

const version = bigintSlot('source-revision'),
  overrideRevision = bigintSlot('override-revision'),
  credit = bigintSlot('credit');
const note: TransferSlot<string> = {
  id: 'note',
  version: 1,
  encode: (value) => value,
  decode(input) {
    if (typeof input !== 'string') throw new Error('Expected a note');
    return input;
  },
};
const schema: TransferSchema = {
  root: 'checkout',
  slots: [version, overrideRevision, credit, note],
  maxBytes: 8192,
  maxDepth: 8,
};
const writer: TransferWriter = createTransferWriter(schema, 'request-1');
writer.capture('cart:9', version, 5n);
writer.capture('cart:9', overrideRevision, 5n);
writer.capture('cart:9', credit, 42n);
writer.capture('cart:9', note, 'June estimate');
const payload = writer.seal(['total', 'aside']);
const registry: HydrationRegistry = createHydrationRegistry(schema),
  snapshot: HydrationSnapshot = registry.open('request-1', payload);
const source = signal(snapshot.read('cart:9', version));
const linked = linkedSignal({ source, computation: (revision) => revision * 2n });
if (snapshot.read('cart:9', overrideRevision) === source())
  linked.set(snapshot.read('cart:9', credit));
const summary = computed(() => `${linked().toString()} ${snapshot.read('cart:9', note)}`);
assert.equal(summary(), '42 June estimate');
snapshot.complete('total');
assert.equal(snapshot.pending, 1);
source.set(6n);
assert.equal(linked(), 12n);
assert.equal(snapshot.read('cart:9', credit), 42n);
snapshot.complete('aside');
registry.dispose();

const label = token<string>('Document label'),
  request = new Request('https://example.test/checkout');
const owner: RequestScope = createRequestScope(request.signal, [
  { provide: label, useValue: 'Checkout' },
]);
const title = await owner.load(async (signal) => {
  signal.throwIfAborted();
  return owner.injector.get(label);
});
const element = createElement('h1', null, title);
assert.match(
  await new Response(await renderRequestStream(owner, element)).text(),
  /<h1>Checkout<\/h1>/,
);
assert(owner.signal.aborted);
await owner.close();
const dataOwner = createRequestScope(request.signal);
const sourceBody = new Response('approved data').body;
assert(sourceBody);
assert.equal(await new Response(bindRequestStream(dataOwner, sourceBody)).text(), 'approved data');
const nodeOwner = createRequestScope(request.signal),
  destination = new PassThrough();
let html = '';
destination.on('data', (chunk) => {
  html += chunk.toString();
});
await pipeRequest(nodeOwner, element, destination);
assert.match(html, /<h1>Checkout<\/h1>/);
assert(nodeOwner.signal.aborted);
