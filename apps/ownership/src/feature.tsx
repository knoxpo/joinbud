import { onActivate, onDispose, service, token } from '@joinbud/di';
import {
  InjectionProvider,
  useInject,
  useSignal,
  useSignalEffect,
  useSignalValue,
} from '@joinbud/react';
import { signal } from '@joinbud/signals';
import { Suspense, useState } from 'react';

export interface Probe {
  activated: number;
  stopped: number;
  disposed: number;
  lazyActivated: number;
  intermediateCalls: number;
}
export const probe = (): Probe => ({
  activated: 0,
  stopped: 0,
  disposed: 0,
  lazyActivated: 0,
  intermediateCalls: 0,
});
const ownerLog = token<Probe>('Ownership fixture');

import { inject } from '@joinbud/di';

const counter = service(
  () => {
    const log = inject(ownerLog);
    const count = signal(1);
    onActivate(() => {
      log.activated++;
      return () => {
        log.stopped++;
      };
    });
    onDispose(() => {
      log.disposed++;
    });
    return count;
  },
  { name: 'Counter', providedIn: null },
);
const deferred = service(
  () => {
    const log = inject(ownerLog);
    onActivate(() => {
      log.lazyActivated++;
    });
    return { ready: true };
  },
  { name: 'Deferred', providedIn: null },
);
export const registrations = (log: Probe) => [
  { provide: ownerLog, useValue: log },
  counter,
  deferred,
];
const neverResolves = new Promise<void>(() => {});
function DeferredFeature(): never {
  useInject(deferred);
  throw neverResolves;
}
function CounterDisplay({ label }: { label: string }) {
  const value = useSignalValue(useInject(counter));
  const local = useSignal(0);
  const clicks = useSignalValue(local);
  useSignalEffect(() => {
    local.peek();
  });
  return (
    <>
      <output aria-label="Count">
        {label} {value}
      </output>
      <button type="button" onClick={() => local.update((n) => n + 1)}>
        Private {clicks}
      </button>
    </>
  );
}
function Intermediate({ label }: { label: string }) {
  // Count every attempted component call in this fixture, including Strict Mode replay.
  useInject(ownerLog).intermediateCalls++;
  return <CounterDisplay label={label} />;
}
function Panel() {
  const count = useInject(counter);
  const [label, setLabel] = useState('Count');
  const [show, setShow] = useState(false);
  return (
    <>
      <button type="button" onClick={() => count.update((n) => n + 1)}>
        Increment
      </button>
      <button type="button" onClick={() => setLabel('Updated')}>
        Change label
      </button>
      <button type="button" onClick={() => setShow(!show)}>
        {show ? 'Leave draft' : 'Open draft'}
      </button>
      <Intermediate label={label} />
      {show && (
        <Suspense fallback={<p>Waiting for draft</p>}>
          <DeferredFeature />
        </Suspense>
      )}
    </>
  );
}

export function Feature({ log }: { log: Probe }) {
  const [key, change] = useState(0);
  const [providers] = useState(() => registrations(log));
  return (
    <>
      <button type="button" onClick={() => change((k) => k + 1)}>
        Replace owner
      </button>
      <InjectionProvider key={key} providers={providers}>
        <Panel />
      </InjectionProvider>
    </>
  );
}
