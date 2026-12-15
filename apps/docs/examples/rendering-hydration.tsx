/** Send a product's price and stock from the server to the browser, and hydrate the page from the same values. */
import assert from 'node:assert/strict';
import { useSignalValue } from '@joinbud/react';
import { signal, type WritableSignal } from '@joinbud/signals';
import {
  bigintSlot,
  createHydrationRegistry,
  createTransferWriter,
  type HydrationSnapshot,
  type TransferSchema,
  type TransferSlot,
} from '@joinbud/ssr';
import { useEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

// #region schema
// Shared by the server and browser bundles: the only fields that may cross.
const price = bigintSlot('price'); // cents
const stock: TransferSlot<number> = {
  id: 'stock',
  version: 1,
  encode: (value) => value,
  decode(input) {
    if (typeof input !== 'number' || !Number.isSafeInteger(input)) throw new Error('Bad stock');
    return input;
  },
};
const productSchema: TransferSchema = { root: 'shop', slots: [price, stock] };
const lamp = 'product:desk-lamp'; // the instance the values belong to
// #endregion

// #region component
// The same component renders on the server and hydrates in the browser.
function StockLabel(props: { stock: WritableSignal<number>; snapshot: HydrationSnapshot }) {
  // While hydrating, React reads the transferred value; afterwards, the live signal.
  const count = useSignalValue(props.stock, () => props.snapshot.read(lamp, stock));
  // Tell the snapshot this boundary is hydrated. Effects never run on the server.
  useEffect(() => props.snapshot.complete('stock-label'), [props.snapshot]);
  return <p>{count > 0 ? `${count} in stock` : 'Sold out'}</p>;
}
// #endregion

// #region server
// Capture approved values, then seal them with the boundaries that read them.
function renderProduct(cents: bigint, inStock: number, generation: string) {
  const writer = createTransferWriter(productSchema, generation);
  writer.capture(lamp, price, cents);
  writer.capture(lamp, stock, inStock);
  const payload = writer.seal(['stock-label']);

  // Render from the sealed payload too, so server and browser read identical values.
  const registry = createHydrationRegistry(productSchema);
  const snapshot = registry.open(generation, payload);
  const live = signal(snapshot.read(lamp, stock));
  const html = renderToString(<StockLabel stock={live} snapshot={snapshot} />);
  registry.dispose();
  return { html, payload }; // put payload in <script type="application/json" id="state">
}
// #endregion

// #region client
// The browser entry: open the same generation, restore sources, then hydrate.
if (typeof document !== 'undefined') {
  const payload = document.getElementById('state')?.textContent ?? '';
  const registry = createHydrationRegistry(productSchema);
  const snapshot = registry.open('render-7', payload);
  const live = signal(snapshot.read(lamp, stock)); // before any computed or effect
  const root = document.getElementById('root');
  if (root) hydrateRoot(root, <StockLabel stock={live} snapshot={snapshot} />);
  window.addEventListener('pagehide', () => registry.dispose(), { once: true });
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const server = renderProduct(4999n, 3, 'render-7');
assert.equal(server.html, '<p>3 in stock</p>');
assert.doesNotMatch(server.payload, /[<>&]/, 'the payload is safe inside a script element');

// What the browser would do, rendered to a string for comparison.
const registry = createHydrationRegistry(productSchema);
const snapshot = registry.open('render-7', server.payload);
assert.equal(snapshot.read(lamp, price), 4999n);
const live = signal(snapshot.read(lamp, stock));
live.set(0); // the last lamp sold while the page was loading
// The hydrating render still matches the server's HTML...
assert.equal(renderToString(<StockLabel stock={live} snapshot={snapshot} />), server.html);
assert.equal(snapshot.pending, 1);
// ...and once the boundary completes, the snapshot is released.
snapshot.complete('stock-label');
assert.equal(snapshot.pending, 0);

// A payload from another render is refused.
assert.throws(() => createHydrationRegistry(productSchema).open('render-8', server.payload));
registry.dispose();
