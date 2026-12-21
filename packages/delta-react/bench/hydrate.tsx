import { flushSync } from 'react-dom';
import { hydrateRoot } from 'react-dom/client';
import { app, type Kind } from './hydrate-app.tsx';

const container = document.getElementById('root') as HTMLElement;
const errors: string[] = [];

async function hydrate(
  kind: Kind,
  count: number,
  html: string,
): Promise<{ ms: number; reused: boolean; text: boolean }> {
  (globalThis as { gc?: () => void }).gc?.();
  container.innerHTML = html;
  const element = app(kind, count);
  const last = container.querySelector('li:last-child');
  // Hydrate synchronously: React otherwise hydrates in time slices and yields to the
  // browser between them, so wall-clock time would mostly be idle gaps, not work.
  const start = performance.now();
  const root = hydrateRoot(container, element, {
    onRecoverableError: (error) => void errors.push(String(error)),
  });
  flushSync(() => root.render(element));
  const end = performance.now();
  (globalThis as { lastRoot?: typeof root }).lastRoot = root;
  const reused = last !== null && last === container.querySelector('li:last-child');
  const text = container.querySelectorAll('li').length === count;
  (globalThis as { lastRoot?: { unmount(): void } }).lastRoot?.unmount();
  return { ms: end - start, reused, text };
}

const bench = { hydrate, errors: () => errors.splice(0) };
(globalThis as unknown as { deltaHydrate: typeof bench }).deltaHydrate = bench;
export type HydrateBench = typeof bench;
