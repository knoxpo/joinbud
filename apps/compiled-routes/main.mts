import { createRouteMatcher, defineRoutes } from '@joinbud/router';
import { lazyAncestors, type NavigationTarget, routes } from './.joinbud/routes.ts';
import { route as workspace } from './app/workspaces/[workspaceId]/route.ts';

const manual = defineRoutes([
  {
    id: 'workspace',
    path: 'workspaces/:workspaceId',
    query: workspace.query,
    children: [
      { id: 'workspace.index', path: '' },
      { id: 'audit', path: 'history', outlet: 'inspector' },
    ],
  },
]);
const m = createRouteMatcher(routes, { rootId: 'demo', lazyAncestors });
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
