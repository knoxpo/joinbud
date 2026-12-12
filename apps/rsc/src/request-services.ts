import 'server-only';
import { token } from '@joinbud/di';
import { resolveRequestService } from '@joinbud/ssr/rsc';
import type { RequestScope } from '@joinbud/ssr/server';
export const viewer = token<string>('rsc viewer');
const ownerCredential = 'rsc-only-private-provider';
export function readDocument(scope: RequestScope, revision: string) {
  if (resolveRequestService(scope, viewer) !== 'sam') throw new Error('Forbidden');
  return { seed: `sam ${revision}`, ownerCredential };
}
