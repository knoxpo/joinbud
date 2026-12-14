// Explicit application code executes when no Joinbud build integration is installed.
import { createInjector, token } from '@joinbud/di';
import { createRouteMatcher, defineRoutes } from '@joinbud/router';
import { signal } from '@joinbud/signals';

const key = token('price');
const value = signal(10);
const owner = createInjector({ providers: [{ provide: key, useValue: value }] });
try {
  owner.get(key).update((n) => n + 5);
  const router = createRouteMatcher(defineRoutes([{ id: 'invoice', path: 'invoices/:id' }]), {
    rootId: 'demo',
  });
  if (
    owner.get(key)() !== 15 ||
    (await router.href({ routeId: 'invoice', params: { id: '1' } })) !== '/invoices/1'
  )
    throw new Error('Unexpected explicit runtime result');
} finally {
  owner.dispose();
}
