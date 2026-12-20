import { InjectionProvider, useInject, useSignal, useSignalValue } from '@joinbud/react';
import { StrictMode, Suspense, startTransition, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Automatic } from './automatic';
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
const registrations = [{ provide: titleKey, useValue: 'Owner' }];
function Shell() {
  const [label, setLabel] = useState('First'),
    [second, setSecond] = useState(false),
    [suspend, setSuspend] = useState(false);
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
      <output id="shared">{shared}</output>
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
