/** Read JoinBud Delta signals and rows in Preact components with the same hooks as React. */
import assert from 'node:assert/strict';
import { collection } from '@joinbud/delta/collections';
import {
  useDeltaEffect,
  useDeltaRow,
  useDeltaScope,
  useDeltaSignal,
  useDeltaValue,
  useHostListener,
} from '@joinbud/delta-preact';
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { renderToString } from 'preact-render-to-string';

// #region preact
const lines = collection({
  key: (line: { id: string; quantity: number }) => line.id,
  initial: [{ id: 'A', quantity: 2 }],
});
const units = lines.sum((line) => line.quantity);

function Row({ id }: { id: string }) {
  return h('li', null, useDeltaRow(lines, id)?.quantity);
}

function Panel() {
  const clicks = useDeltaSignal(0);
  const scope = useDeltaScope();
  const [large] = useState(() => scope.run(() => lines.filter((line) => line.quantity > 1)));
  useHostListener('document', 'keydown', (event) => {
    if (event.key === 'Escape') clicks.set(0);
  });
  useDeltaEffect(() => console.log('clicks', clicks()));
  return h(
    'section',
    null,
    h('output', null, useDeltaValue(units)),
    h('ul', null, h(Row, { id: 'A' })),
    h('small', null, useDeltaValue(large.size)),
  );
}
// #endregion

assert.equal(
  renderToString(h(Panel, null)),
  '<section><output>2</output><ul><li>2</li></ul><small>1</small></section>',
);
