/** Stage a service during an editor render and authorize its first read only after commit. */
import assert from 'node:assert/strict';
import { createInjector, onActivate, onDispose, service } from '@joinbud/di';
import { createHttpClient } from '@joinbud/http';
import { action, createResourceCache, resource } from '@joinbud/resource';
import { signal } from '@joinbud/signals';
import { reactiveMap, reactiveSet, store } from '@joinbud/store';

let reads = 0;
const http = createHttpClient({
  baseUrl: 'https://catalog.example/',
  fetch: async (request) => {
    reads++;
    assert.equal(new URL(request.url).pathname, '/items/7');
    return Response.json({ id: 7, name: 'Desk' });
  },
});
const item = service(
  () => {
    const selected = signal(7);
    const cache = createResourceCache<{ id: number; name: string }>(32);
    onDispose(() => cache.clear());
    const details = resource({
      policy: { cache: { scope: cache, key: (id) => `catalog/${id}`, maxAgeMs: 1000 } },
      params: selected,
      loader: ({ params, abortSignal }) =>
        http.request(`items/${params}`, {
          signal: abortSignal,
          decode: async (response) => {
            const data: unknown = await response.json();
            if (
              !data ||
              typeof data !== 'object' ||
              !('id' in data) ||
              typeof data.id !== 'number' ||
              !('name' in data) ||
              typeof data.name !== 'string'
            )
              throw Error('Invalid item');
            return { id: data.id, name: data.name };
          },
        }),
    });
    onActivate(() => {
      details.activate();
      return details.deactivate;
    });
    onDispose(details.dispose);
    return details;
  },
  { name: 'catalog-item', providedIn: 'root' },
);
const root = createInjector();
root.activate();
try {
  const abandoned = root.createChild().beginResolution();
  abandoned.get(item);
  abandoned.discard();
  await Promise.resolve();
  assert.equal(reads, 0);
  const committed = root.beginResolution(),
    details = committed.get(item);
  const ready = new Promise<void>((resolve, reject) => {
    const stop = details.status.subscribe((status) => {
      if (status === 'success') {
        stop();
        resolve();
      }
      if (status === 'error') {
        stop();
        reject(details.error());
      }
    });
  });
  committed.commit();
  await ready;
  const product = details.value();
  assert.ok(product);
  const favorites = reactiveSet<number>();
  favorites.add(product.id);
  assert(favorites.has(product.id));
  const entities = reactiveMap<number, string>();
  entities.set(product.id, product.name);
  const basket = store({ items: 0 });
  const save = action((count: number) => basket.patch({ items: count }));
  await save(1, { idempotencyKey: 'save-basket-01' });
  assert.equal(entities.get(7), 'Desk');
  assert.equal(basket.state().items, 1);
  assert.equal(reads, 1);
} finally {
  root.dispose();
}
