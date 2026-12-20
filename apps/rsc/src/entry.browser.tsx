import { createFromReadableStream } from '@vitejs/plugin-rsc/browser';
import { type ReactNode, startTransition } from 'react';
import { hydrateRoot } from 'react-dom/client';

let revision = 1;
async function load() {
  const response = await fetch(`/document.rsc?revision=${revision}`);
  if (!response.ok || !response.body) throw new Error('Flight request failed');
  return createFromReadableStream<ReactNode>(response.body);
}
async function main() {
  const container = document.getElementById('root');
  if (!container) throw new Error('Missing RSC host');
  const root = hydrateRoot(container, await load(), {
    onRecoverableError(error) {
      queueMicrotask(() => {
        throw error;
      });
    },
  });
  window.addEventListener('refresh-rsc', async () => {
    revision++;
    const tree = await load();
    startTransition(() => root.render(tree));
  });
  document.documentElement.dataset.flight = 'ready';
}
void main();
