'use client';

import { inject as resolveService } from '@joinbud/di';
import { computed, signal as state } from '@joinbud/signals';
import { alternate, type CounterProps, primary, titleKey } from './shared';
// A non-ASCII prefix verifies that native byte offsets reach the right TypeScript positions. 🍎
export function Automatic({ label, second, suspend }: CounterProps) {
  'use joinbud';
  const local = state(0);
  const shown = computed(() => local() + 0);
  const service = resolveService(titleKey);
  return (
    <button type="button" onClick={() => local.update((n) => n + 1)}>
      {suspend ? wait() : label} {service} {second ? alternate() : primary()} {shown()}
    </button>
  );
}
const pending = new Promise<never>(() => {});
function wait(): never {
  throw pending;
}

// A3: statements after the hooks (a local derived from a signal, an early return, a loop that
// builds a list, a switch) compile into one render observer. `BoardExplicit` in client.tsx is
// the same body written with `useRenderValue` by hand.
export function Board({ filter }: { filter: string }) {
  'use joinbud';
  const items = state<readonly string[]>(['apple']);
  const mode = state(0);
  const total = items().length;
  if (filter === 'none') return <p>Hidden {total}</p>;
  const rows = [];
  for (const item of items())
    if (!filter || item.includes(filter)) rows.push(<li key={item}>{item}</li>);
  const add = () => items.update((list) => [...list, `item${list.length}`]);
  const next = () => mode.update((n) => n + 1);
  switch (mode() % 3) {
    case 0:
      return (
        <div>
          <button type="button" onClick={add}>
            Add {total}
          </button>
          <button type="button" onClick={next}>
            Mode list
          </button>
          <ul>{rows}</ul>
        </div>
      );
    case 1:
      return (
        <div>
          <button type="button" onClick={add}>
            Add {total}
          </button>
          <button type="button" onClick={next}>
            Mode count
          </button>
          <b>{rows.length}</b>
        </div>
      );
    default:
      return (
        <div>
          <button type="button" onClick={next}>
            Mode last
          </button>
          <i>{items().at(-1)}</i>
        </div>
      );
  }
}
