import type { EntryGuard } from '@joinbud/router';
import { FEATURES } from './di.js';

/** When a feature admits a route, and what happens otherwise. */
export interface FeatureGuardOptions {
  /** Value the feature must have, compared with `===`. Default true. Set it for a variant. */
  readonly equals?: string | number | boolean;
  /**
   * Root-relative URL to redirect to. `navigate` follows it only with `maxRedirects`. Without it,
   * the router tries the next route.
   */
  readonly redirectTo?: string;
}

/**
 * Admit a route only while a feature is available and has the wanted value. Use it in `canMatch`,
 * where it runs before the children and the component of the route are loaded.
 *
 * The router does not prefetch a route that has a `canMatch` guard, even when the feature is on.
 * A feature that changes later does not leave the current route. Navigate again for that.
 * @param key - Feature key. Navigation rejects when the feature is not defined.
 * @param options - Wanted value and redirect.
 * @returns A guard that reads `FEATURES` from the injector of the route.
 */
export function featureGuard(key: string, options: FeatureGuardOptions = {}): EntryGuard {
  const { equals = true, redirectTo } = options;
  return ({ injector }) => {
    const { available, value } = injector.get(FEATURES).evaluate(key);
    if (available && value === equals) return true;
    return redirectTo === undefined ? false : { redirectTo };
  };
}
