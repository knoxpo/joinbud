import 'server-only';
import { service, token } from '@joinbud/di';
import { signal } from '@joinbud/signals';
import { resolveRequestService } from '@joinbud/ssr/rsc';
import type { RequestScope } from '@joinbud/ssr/server';
export const viewer = token<string>('rsc viewer');
const ownerCredential = 'rsc-only-private-provider';
export function readDocument(scope: RequestScope, revision: string) {
  if (resolveRequestService(scope, viewer) !== 'sam') throw new Error('Forbidden');
  return { seed: `sam ${revision}`, ownerCredential };
}
// Live values that must never cross the Flight boundary as Client Component props.
const ledger = service(() => ({ credential: 'rsc-only-request-service', read: () => 1 }), {
  name: 'rsc request ledger',
  providedIn: 'root',
});
export function liveValues(scope: RequestScope) {
  return {
    signal: signal('rsc-only-live-signal'),
    service: scope.injector.get(ledger),
  } as const;
}
