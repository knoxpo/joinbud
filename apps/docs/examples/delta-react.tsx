/** Read JoinBud Delta signals and collection rows in React components, rendered here on the server. */
import assert from 'node:assert/strict';
import { computed } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import {
  useDeltaEffect,
  useDeltaRow,
  useDeltaScope,
  useDeltaSignal,
  useDeltaValue,
  useHostListener,
} from '@joinbud/delta-react';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';

// #region list
interface Line {
  id: string;
  quantity: number;
}
const lines = collection({
  key: (line: Line) => line.id,
  initial: [
    { id: 'A', quantity: 2 },
    { id: 'B', quantity: 5 },
  ],
});
const units = lines.sum((line) => line.quantity);
const ids = computed(() => lines.snapshot().map((line) => line.id));

// Each row re-renders only when its own line changes.
function Row({ id }: { id: string }) {
  const line = useDeltaRow(lines, id);
  return <li>{line?.quantity}</li>;
}

function Invoice() {
  return (
    <section>
      <output>{useDeltaValue(units)}</output>
      <ul>
        {useDeltaValue(ids).map((id) => (
          <Row key={id} id={id} />
        ))}
      </ul>
    </section>
  );
}
// #endregion

// #region local
function Counter() {
  // A signal, a scope and an effect owned by this component.
  const clicks = useDeltaSignal(0);
  const scope = useDeltaScope();
  const [large] = useState(() => scope.run(() => lines.filter((line) => line.quantity > 3)));
  useHostListener('document', 'keydown', (event) => {
    if (event.key === 'Escape') clicks.set(0);
  });
  useDeltaEffect(() => {
    document.title = `${clicks()} clicks`;
  });
  return (
    <button type="button" onClick={() => clicks.update((n) => n + 1)}>
      {useDeltaValue(clicks)} clicks, {useDeltaValue(large.size)} large lines
    </button>
  );
}
// #endregion

// On the server the hooks read and subscribe to nothing.
assert.equal(
  renderToString(<Invoice />),
  '<section><output>7</output><ul><li>2</li><li>5</li></ul></section>',
);
assert.equal(
  renderToString(<Counter />),
  '<button type="button">0<!-- --> clicks, <!-- -->1<!-- --> large lines</button>',
);
