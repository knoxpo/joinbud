import type { NavigationTarget } from './.joinbud/routes.ts';

const accept = (target: NavigationTarget) => target;
accept({ routeId: 'search', query: { term: 'invoice' } });
// @ts-expect-error The generated target requires the search codec's input.
accept({ routeId: 'search' });
// @ts-expect-error An empty input table still omits the required search key.
accept({ routeId: 'search', query: {} });
// @ts-expect-error A no-parameter target cannot take path parameters.
accept({ routeId: 'search', query: { term: 'invoice' }, params: { invoiceId: '1' } });
accept({ routeId: 'audit', params: { workspaceId: 'west' }, query: { page: 2 } });
// @ts-expect-error The dynamic owner parameter is required in its named outlet.
accept({ routeId: 'audit' });
// @ts-expect-error Typed query codec input is numeric.
accept({ routeId: 'audit', params: { workspaceId: 'west' }, query: { page: 'bad' } });
// @ts-expect-error The compiler must preserve the literal route union.
accept({ routeId: 'not-an-id' });

import type { CanActivateFn, CanDeactivateFn, ResolveFn, RouteId } from './.joinbud/routes.ts';

const chosen: RouteId = 'billing.invoice';
export const readInvoice: CanActivateFn<typeof chosen> = ({ route, abortSignal }) => {
  const id: string = route.params.invoiceId;
  // @ts-expect-error This route does not inherit the file-authored workspace parameter.
  void route.params.workspaceId;
  // @ts-expect-error Candidate route has no codec named page.
  void route.queryParams.page;
  return id.length > 0 && !abortSignal.aborted;
};
export const checkAudit: CanDeactivateFn<'audit'> = (ctx) => {
  const page: number = ctx.current.queryParams.page;
  const compact: boolean = ctx.current.queryParams.view.compact;
  // @ts-expect-error Parsed query output is an object, not the navigation input literal.
  const raw: 'compact' | 'expanded' = ctx.current.queryParams.view;
  void raw;
  const next: string | undefined = ctx.to.get('billing.invoice')?.params.invoiceId;
  // @ts-expect-error Leave callbacks read current, not an entry route.
  void ctx.route;
  // @ts-expect-error Candidate ID must exist.
  ctx.to.get('typo');
  return page > 0 || compact || !!next;
};
// @ts-expect-error Unrecognized route IDs cannot type an entry callback.
export type UnknownGuard = CanActivateFn<'does.not.exist'>;
// @ts-expect-error Application resolver promises a number, not text.
export const incorrect: ResolveFn<'audit', number> = (ctx) => ctx.route.params.workspaceId;

// @ts-expect-error Navigation accepts the codec input, not its parsed output object.
accept({ routeId: 'audit', params: { workspaceId: 'west' }, query: { view: { compact: true } } });
