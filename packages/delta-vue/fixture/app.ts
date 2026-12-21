// The fixture's components, shared by the server render (run.ts) and the browser (main.ts).
import { signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { defineComponent, h, onErrorCaptured, onScopeDispose, ref } from 'vue';
import { toVueRef, toVueRow } from '../src/index.ts';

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
export const calls = { predicate: 0 };
const rendered = (name: string) => renders.set(name, (renders.get(name) ?? 0) + 1);

const Row = defineComponent({
  props: { id: { type: Number, required: true } },
  setup(props) {
    const row = toVueRow(items, props.id);
    return () => {
      rendered(`row ${props.id}`);
      return h('li', { 'data-row': props.id }, row.value?.quantity);
    };
  },
});
const Total = defineComponent(() => {
  const value = toVueRef(total);
  return () => {
    rendered('total');
    return h('output', { id: 'total' }, value.value);
  };
});
const Big = defineComponent(() => {
  const view = items.filter((row) => {
    calls.predicate++;
    return row.quantity >= 25;
  });
  onScopeDispose(() => view.dispose());
  const size = toVueRef(view.size);
  return () => {
    rendered('big');
    return h('output', { id: 'big' }, size.value);
  };
});
const Risky = defineComponent(() => {
  const failing = toVueRef(fail);
  return () => {
    if (failing.value) throw new Error('derived failure');
    return h('span', { id: 'risky' }, 'fine');
  };
});
const Boundary = defineComponent((_, { slots }) => {
  const message = ref<string>();
  onErrorCaptured((error) => {
    message.value = (error as Error).message;
    return false;
  });
  return () =>
    message.value ? h('span', { id: 'risky' }, `failed: ${message.value}`) : slots.default?.();
});
export const App = defineComponent(
  () => () =>
    h('main', null, [
      h(Total),
      h(Big),
      h(Boundary, null, { default: () => h(Risky) }),
      h(
        'ul',
        null,
        Array.from({ length: ROWS }, (_, id) => h(Row, { key: id, id })),
      ),
    ]),
);
