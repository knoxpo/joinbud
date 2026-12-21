import {
  InjectionProvider,
  useInject,
  useRenderValue,
  useSignal,
  useSignalValue,
} from '@joinbud/react';
import { StrictMode, Suspense, startTransition, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Automatic, Board } from './automatic';
import {
  alternate,
  type CounterProps,
  committedLabel,
  primary,
  sharedLabel,
  titleKey,
} from './shared';

const suspended = new Promise<never>(() => {});
function Explicit({ label, second, suspend }: CounterProps) {
  const local = useSignal(0);
  const service = useInject(titleKey);
  const count = useSignalValue(local),
    value = useSignalValue(second ? alternate : primary);
  if (suspend) throw suspended;
  return (
    <button type="button" onClick={() => local.update((n) => n + 1)}>
      {label} {service} {value} {count}
    </button>
  );
}
function BoardExplicit({ filter }: { filter: string }) {
  const items = useSignal<readonly string[]>(['apple']);
  const mode = useSignal(0);
  return useRenderValue(() => {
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
  });
}
const filters = ['', 'item', 'none'];
const registrations = [{ provide: titleKey, useValue: 'Owner' }];
function Shell() {
  const [label, setLabel] = useState('First'),
    [second, setSecond] = useState(false),
    [suspend, setSuspend] = useState(false),
    [filter, setFilter] = useState(0);
  const shared = useSignalValue(sharedLabel);
  useEffect(() => committedLabel.set(label), [label]);
  const transition = (next: string, pending: boolean) =>
    startTransition(() => {
      setLabel(next);
      setSuspend(pending);
    });
  return (
    <InjectionProvider providers={registrations}>
      <button type="button" onClick={() => setLabel('Changed')}>
        Props
      </button>
      <button type="button" onClick={() => setSecond((s) => !s)}>
        Branch
      </button>
      <button type="button" onClick={() => alternate.update((n) => n + 1)}>
        Alternate source
      </button>
      <button type="button" onClick={() => primary.update((n) => n + 1)}>
        Primary source
      </button>
      <button type="button" onClick={() => setSuspend((s) => !s)}>
        Suspend
      </button>
      <button type="button" onClick={() => transition('Abandoned', true)}>
        Abandon
      </button>
      <button type="button" onClick={() => transition('Settled', false)}>
        Settle
      </button>
      <button type="button" onClick={() => setFilter((f) => (f + 1) % filters.length)}>
        Filter
      </button>
      <output id="shared">{shared}</output>
      <section id="board-automatic">
        <Board filter={filters[filter]} />
      </section>
      <section id="board-explicit">
        <BoardExplicit filter={filters[filter]} />
      </section>
      <section id="automatic">
        <Suspense fallback="Waiting">
          <Automatic {...{ label, second, suspend }} />
        </Suspense>
      </section>
      <section id="explicit">
        <Suspense fallback="Waiting">
          <Explicit {...{ label, second, suspend }} />
        </Suspense>
      </section>
    </InjectionProvider>
  );
}
const mount = document.querySelector('#root');
if (!mount) throw new Error('Missing client mount');
createRoot(mount).render(
  <StrictMode>
    <Shell />
  </StrictMode>,
);
