import { service } from '@joinbud/di';
import type { EntryGuard, RoutePolicies } from '@joinbud/router';
import type { CanActivateFn, CanDeactivateFn, ResolveFn } from './.joinbud/routes.ts';

export const draft = service(() => ({ dirty: false }), { name: 'Audit draft' });
export const mayRead: EntryGuard = (({ route, abortSignal }) => {
  const workspace: string = route.params.workspaceId;
  const page: number = route.queryParams.page;
  return !abortSignal.aborted && workspace.length > 0 && page > 0;
}) satisfies CanActivateFn<'audit'>;
export const mayReadInvoice: EntryGuard = (({ route, abortSignal }) =>
  !abortSignal.aborted &&
  route.params.invoiceId !== 'locked') satisfies CanActivateFn<'billing.invoice'>;
const loadTitle: ResolveFn<'audit', string> = ({ route }) =>
  `${route.params.workspaceId} audit ${route.queryParams.page}${route.queryParams.view.compact ? ' compact' : ' expanded'}`;
export const observed: { current?: string; destination?: string; reviewPage?: number } = {};
const mayLeave: CanDeactivateFn<'audit'> = ({ current, to, injector, abortSignal }) => {
  observed.current = current.params.workspaceId;
  observed.reviewPage = current.queryParams.page;
  observed.destination = to.get('billing.invoice')?.params.invoiceId;
  return !abortSignal.aborted && !injector.get(draft).dirty;
};
// This annotation keeps application policy inference independent of the shape it consumes.
export const auditPolicies: RoutePolicies = {
  providers: [draft],
  resolve: { title: loadTitle },
  canDeactivate: [mayLeave],
};
