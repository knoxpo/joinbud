import type { Token } from '@joinbud/di';
import type { RequestScope } from './server.js';

/** Resolve a server-only service from the explicitly owned RSC request before selecting client props.
 * @typeParam T - Value associated with the service or token.
 * @param scope - Active request supplied by the host to the Server Component.
 * @param key - Application registration to resolve.
 * @returns The request-local server value. The host chooses which data to pass to Client Components.
 */
export function resolveRequestService<T>(scope: RequestScope, key: Token<T>): T {
  scope.signal.throwIfAborted();
  return scope.injector.get(key);
}
