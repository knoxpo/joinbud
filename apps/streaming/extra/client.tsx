import { hydrateRoot } from 'react-dom/client';
import { deep } from '../../ownership/deep-bench';
import { hydrationModel, Surface } from './hydration';

const host = document.getElementById('host');
if (!host) throw new Error('Missing host');
function now() {
  return performance.now();
}
declare global {
  interface Window {
    runDeep: (variant: 'B0' | 'B1' | 'J1-E' | 'J1-C') => ReturnType<typeof deep>;
    runHydration: () => Promise<{
      earlyMs: number;
      editMs: number;
      lateMs: number;
      output: string;
    }>;
  }
}
const container = host;
window.runDeep = (variant) => deep(container, variant);
window.runHydration = async () => {
  const url = new URL(location.href),
    variant = url.searchParams.get('variant') ?? 'react',
    generation = url.searchParams.get('g') ?? 'test';
  const data = document.getElementById('payload')?.textContent;
  if (!data) throw new Error('Missing payload');
  const late = container.querySelector('[data-boundary=late]'),
    early = container.querySelector('[data-boundary=first]');
  if (!late || !early || late.textContent !== '7' || early.textContent !== '7')
    throw new Error('Missing server output');
  const begin = now(),
    model = hydrationModel(variant, generation, data),
    errors: unknown[] = [];
  const firstCommit = Promise.withResolvers<void>(),
    lastCommit = Promise.withResolvers<void>(),
    gate = Promise.withResolvers<void>();
  let open = false;
  const state = {
    model,
    hold: () => (open ? undefined : gate.promise),
    release() {
      open = true;
      gate.resolve();
    },
    complete(name: 'first' | 'late') {
      (name === 'first' ? firstCommit : lastCommit).resolve();
    },
  };
  const root = hydrateRoot(container, <Surface state={state} />, {
    onRecoverableError: (e) => errors.push(e),
  });
  function observe(el: Element, value: string) {
    if (el.textContent === value) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (el.textContent === value) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(el, { characterData: true, subtree: true, childList: true });
    });
  }
  try {
    await firstCommit.promise;
    const earlyMs = now() - begin,
      startEdit = now();
    container.querySelector<HTMLButtonElement>('#edit')?.click();
    await observe(early, '8');
    const editMs = now() - startEdit;
    if (late.textContent !== '7' || model.pending.size !== 1)
      throw new Error('Lost delayed snapshot');
    const startLate = now();
    container.querySelector<HTMLButtonElement>('#release')?.click();
    await lastCommit.promise;
    await observe(late, '8');
    const lateMs = now() - startLate;
    if (
      errors.length ||
      Number(model.pending.size) !== 0 ||
      late !== container.querySelector('[data-boundary=late]') ||
      !model.reads.some((r) => r.name === 'late') ||
      model.reads.some((r) => r.value !== 7)
    )
      throw new Error('Hydration identity or initial snapshot failed');
    return {
      earlyMs,
      editMs,
      lateMs,
      output: [
        early.textContent,
        late.textContent,
        model.pending.size,
        errors.length,
        model.reads.every((r) => r.value === 7),
      ].join('|'),
    };
  } finally {
    root.unmount();
    model.dispose();
  }
};
