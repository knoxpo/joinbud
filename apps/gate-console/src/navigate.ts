import type { NavigateOptions, NavigationSnapshot, RouteDefinition } from '@joinbud/router';
import { useSyncExternalStore } from 'react';

interface AnyNavigation {
  current(): NavigationSnapshot<readonly RouteDefinition[]> | undefined;
  subscribe(listener: () => void): () => void;
  navigate(href: string, options?: NavigateOptions): Promise<unknown>;
}
let navigation: AnyNavigation | undefined;

/** Set once by the entry, so that pages do not import the routes that import them. */
export const provideNavigation = (next: AnyNavigation) => {
  navigation = next;
};
export const navigate = async (href: string, options?: NavigateOptions) =>
  navigation?.navigate(href, options);

/** The page that is shown, for what is around it. */
export function usePlace() {
  const snapshot = useSyncExternalStore(
    (listener) => navigation?.subscribe(listener) ?? (() => undefined),
    () => navigation?.current(),
  );
  const match = snapshot?.plan.matches.at(-1);
  const { project, environment, feature, segment, experiment, draft, tenant } = (match?.params ??
    {}) as Readonly<Record<string, string | undefined>>;
  return {
    page: String(match?.route.id ?? ''),
    ...{ project, environment, feature, segment, experiment, draft },
    tenant: tenant ?? match?.queryParamMap.get('tenant') ?? undefined,
  };
}
