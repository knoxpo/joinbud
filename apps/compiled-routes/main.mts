import { createRouteMatcher, defineRoutes } from '@joinbud/router';
import { lazyAncestors, type NavigationTarget, routes, routeTable } from './.joinbud/routes.ts';
import { route as workspace } from './app/workspaces/[workspaceId]/route.ts';
import { routes as explicit } from './explicit.mts';
import { auditPolicies, mayRead } from './policies.mts';

const manual = defineRoutes([
  ...explicit,
  {
    id: 'workspace',
    path: 'workspaces/:workspaceId',
    query: workspace.query,
    children: [
      { id: 'workspace.index', path: '' },
      {
        id: 'audit',
        path: 'history',
        outlet: 'inspector',
        ...auditPolicies,
        canActivate: [mayRead],
      },
    ],
  },
]);
const m = createRouteMatcher(routes, { rootId: 'demo', lazyAncestors, routeTable });
if (
  (await m.href({ routeId: 'search', query: { term: 'due today' } })) !== '/search?term=due%20today'
)
  throw Error('Required search query did not round-trip');
const target: NavigationTarget = {
  routeId: 'audit',
  params: { workspaceId: 'west' },
  query: { page: 2 },
};
const href = await m.href(target);
const expected = await createRouteMatcher(manual, { rootId: 'demo' }).href(target);
if (href !== expected) throw new Error('File and explicit routes produced different URLs');
const plan = await m.recognize(href);
if (plan.get('audit')?.queryParams.page !== 2) throw new Error('Missing inherited query');
const lazy = await m.href({ routeId: 'billing.invoice', params: { invoiceId: '12' } });
if (lazy !== '/billing/invoices/12') throw new Error('Cold lazy hint failed');
export const result = { href, lazy };

// The file-authored named route receives the same typed callback contracts as an explicit route.
import { createInjector } from '@joinbud/di';
import { createNavigation } from '@joinbud/router';
import { draft, observed } from './policies.mts';

for (const matcher of [m, createRouteMatcher(manual, { rootId: 'demo', lazyAncestors })]) {
  const root = createInjector(),
    navigation = createNavigation(matcher, { injector: root });
  try {
    const initial = await navigation.navigate(target);
    if (initial.status !== 'committed') throw new Error('Could not enter guarded audit route');
    const match = initial.snapshot.plan.get('audit');
    const frame = match && initial.snapshot.routes.get(match.instanceKey);
    if (frame?.data.title !== 'west audit 2 expanded')
      throw new Error('Typed resolver failed to read the inherited query output');
    const editor = frame.injector.get(draft);
    editor.dirty = true;
    const next: NavigationTarget = { routeId: 'billing.invoice', params: { invoiceId: '12' } };
    if (
      (await navigation.navigate(next)).status !== 'denied' ||
      navigation.current() !== initial.snapshot ||
      frame.injector.get(draft) !== editor ||
      !editor.dirty
    )
      throw new Error('Leave denial lost committed draft state');
    if (observed.current !== 'west' || observed.reviewPage !== 2 || observed.destination !== '12')
      throw new Error('Current and candidate types or identities diverged');
    editor.dirty = false;
    if ((await navigation.navigate(next)).status !== 'committed')
      throw new Error('Pristine owner did not exit');
    if (
      (await navigation.navigate({ routeId: 'billing.invoice', params: { invoiceId: 'locked' } }))
        .status !== 'denied'
    )
      throw new Error('Lazy explicit route ignored its typed entry guard');
  } finally {
    navigation.dispose();
    root.dispose();
  }
}
