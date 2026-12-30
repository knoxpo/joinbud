// The fixture's components, shared by the server render (run.ts) and the browser (main.ts).
import { signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { Component, type ComponentChildren, h } from 'preact';
import { useState } from 'preact/hooks';
import {
  useDeltaEffect,
  useDeltaRow,
  useDeltaScope,
  useDeltaSignal,
  useDeltaValue,
  useHostListener,
} from '../src/index.ts';

export interface Line {
  id: number;
  quantity: number;
}
export const ROWS = 50;
export const items = collection({
  key: (row: Line) => row.id,
  initial: Array.from({ length: ROWS }, (_, id) => ({ id, quantity: id })),
});
export const total = items.sum((row) => row.quantity);
export const fail = signal(false);
export const renders = new Map<string, number>();
export const calls = { predicate: 0, effect: [] as number[], keys: [] as string[] };
const rendered = (name: string) => renders.set(name, (renders.get(name) ?? 0) + 1);

function Row({ id }: { id: number }) {
  rendered(`row ${id}`);
  return h('li', { 'data-row': id }, useDeltaRow(items, id)?.quantity);
}
function Total() {
  rendered('total');
  return h('output', { id: 'total' }, useDeltaValue(total));
}
function Big() {
  const scope = useDeltaScope();
  const [view] = useState(() =>
    scope.run(() =>
      items.filter((row) => {
        calls.predicate++;
        return row.quantity >= 25;
      }),
    ),
  );
  rendered('big');
  return h('output', { id: 'big' }, useDeltaValue(view.size));
}
function Local() {
  const clicks = useDeltaSignal(0);
  useDeltaEffect(() => void calls.effect.push(clicks()));
  const value = useDeltaValue(clicks);
  useHostListener('document', 'keydown', (event) => void calls.keys.push(`${event.key}${value}`));
  return h(
    'button',
    { id: 'local', type: 'button', onClick: () => clicks.update((n) => n + 1) },
    value,
  );
}
function Risky() {
  return h(
    'span',
    { id: 'risky' },
    useDeltaValue(fail)
      ? (() => {
          throw new Error('derived failure');
        })()
      : 'fine',
  );
}
class Boundary extends Component<{ children: ComponentChildren }, { message?: string }> {
  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }
  render() {
    return this.state.message
      ? h('span', { id: 'risky' }, `failed: ${this.state.message}`)
      : this.props.children;
  }
}
export function App() {
  return h(
    'main',
    null,
    h(Total, null),
    h(Big, null),
    h(Local, null),
    h(Boundary, null, h(Risky, null)),
    h(
      'ul',
      null,
      Array.from({ length: ROWS }, (_, id) => h(Row, { key: id, id })),
    ),
  );
}
