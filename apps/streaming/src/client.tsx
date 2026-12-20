import { createHydrationRegistry } from '@joinbud/ssr';
import { hydrateRoot } from 'react-dom/client';
import { Content, openLive, schema } from './shared';

const container = document.getElementById('root'),
  data = document.getElementById('snapshot');
if (!container || !data?.textContent) throw new Error('Missing SSR fixture payload');
const registry = createHydrationRegistry(schema);
const snapshot = registry.open('request-1', data.textContent),
  live = openLive(snapshot);
const gate = Promise.withResolvers<void>();
let open = false;
const observed: Record<string, number[]> = { early: [], late: [] };
const state = {
  live,
  snapshot,
  hold: () => (open ? undefined : gate.promise),
  release() {
    open = true;
    gate.resolve();
  },
  observe(name: string, value: number) {
    observed[name].push(value);
    document.documentElement.dataset.reads = JSON.stringify(observed);
  },
  completed(name: string, pending: number) {
    document.documentElement.dataset[name] = 'hydrated';
    document.documentElement.dataset.pending = String(pending);
  },
};
hydrateRoot(container, <Content state={state} />, {
  onRecoverableError(error) {
    queueMicrotask(() => {
      throw error;
    });
  },
});
window.addEventListener('pagehide', () => registry.dispose(), { once: true });
