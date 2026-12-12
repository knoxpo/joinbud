import type { NavigationTarget } from './.joinbud/routes.ts';

const accept = (target: NavigationTarget) => target;
accept({ routeId: 'audit', params: { workspaceId: 'west' }, query: { page: 2 } });
// @ts-expect-error The dynamic owner parameter is required in its named outlet.
accept({ routeId: 'audit' });
// @ts-expect-error Typed query codec input is numeric.
accept({ routeId: 'audit', params: { workspaceId: 'west' }, query: { page: 'bad' } });
// @ts-expect-error The compiler must preserve the literal route union.
accept({ routeId: 'not-an-id' });
