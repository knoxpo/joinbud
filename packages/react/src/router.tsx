import { InjectionProvider } from './index.js';
import {
  type AnchorHTMLAttributes,
  type ComponentType,
  createContext,
  createElement,
  isValidElement,
  lazy,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  type ActiveRoute,
  type Navigation,
  type NavigationResult,
  parseRouteUrl,
  type RouteDefinition,
} from '@joinbud/router';

/** Props for a rendering root backed by one request or application navigation.
 * @typeParam Routes - Declarations recognized by this navigation owner. */
export interface RouterProviderProps<Routes extends readonly RouteDefinition[]> {
  /** Stable owner. Remount the provider when replacing the application root. */
  navigation: Navigation<Routes>;
  /** Root layout. Defaults to a primary outlet. */
  children?: ReactNode;
}

/** The local outlet name selects a child of the nearest rendered route. */
export interface RouterOutletProps {
  /** Omit to render the primary child. */
  name?: string;
  /** Rendered if no matching child is active in this outlet. */
  fallback?: ReactNode;
}

interface RenderContext {
  frames: readonly ActiveRoute[];
  retain(key: string): () => void;
  navigate(
    href: string,
  ): Promise<{ readonly status: NavigationResult<readonly RouteDefinition[]>['status'] }>;
}
const Router = createContext<RenderContext | null>(null);
const Frame = createContext<ActiveRoute | null>(null);
function useRouterContext() {
  const value = useContext(Router);
  if (!value) throw new Error('RouterOutlet and RouterLink require RouterProvider');
  return value;
}
const renderers = new WeakMap<RouteDefinition, ComponentType>();
function renderer(route: RouteDefinition) {
  if (!route.loadComponent) return route.component;
  let result = renderers.get(route);
  if (!result) {
    const load = route.loadComponent;
    result = lazy(async () => {
      const module = await load();
      const view =
        module && typeof module === 'object' && 'default' in module ? module.default : module;
      if (!view) throw new Error(`Route ${route.id} has no component`);
      return { default: view as ComponentType };
    });
    renderers.set(route, result);
  }
  return result;
}

/** Expose the active frame to a renderer or layout.
 * @returns Match, committed data and scoped injector for the nearest route. */
export function useRoute(): ActiveRoute {
  const frame = useContext(Frame);
  if (!frame) throw new Error('useRoute requires a mounted route');
  return frame;
}

function RouteView({ frame, rendering }: { frame: ActiveRoute; rendering: RenderContext }) {
  // The key identifies one continuously mounted business entity. A later query or
  // sibling update can change its snapshot without restarting its service lifetime.
  const [mount] = useState(() => ({
    retain: rendering.retain,
    key: frame.match.instanceKey,
    injector: frame.injector,
  }));
  if (mount.injector !== frame.injector) throw new Error('Route owner replaced without remount');
  useEffect(() => mount.retain(mount.key), [mount]);
  const component = renderer(frame.match.route);
  const view = isValidElement(component) ? (
    component
  ) : component ? (
    createElement(component as ComponentType)
  ) : (
    <RouterOutlet />
  );
  return (
    <Frame.Provider value={frame}>
      <InjectionProvider injector={frame.injector}>{view}</InjectionProvider>
    </Frame.Provider>
  );
}

/** Render this route's primary or named child under the child's injector.
 * @param props - Outlet name and optional empty view.
 * @returns The matching child under a keyed scope, or the supplied fallback. */
export function RouterOutlet(props: RouterOutletProps): ReactNode {
  const rendering = useRouterContext(),
    owner = useContext(Frame);
  const ancestors = owner?.match.trail ?? [];
  const frame = rendering.frames.find(
    ({ match }) =>
      match.trail.length === ancestors.length + 1 &&
      match.trail[ancestors.length][0] === (props.name ?? null) &&
      ancestors.every(([edge, id], i) => match.trail[i][0] === edge && match.trail[i][1] === id),
  );
  return frame ? (
    <RouteView key={frame.match.instanceKey} frame={frame} rendering={rendering} />
  ) : (
    (props.fallback ?? null)
  );
}

/** Subscribe React to published navigations and supply a route-owned outlet tree.
 * @typeParam Routes - The navigation's static route declarations.
 * @param props - Owner and optional root layout.
 * @returns The application's rendering context. */
export function RouterProvider<Routes extends readonly RouteDefinition[]>(
  props: RouterProviderProps<Routes>,
): ReactNode {
  const { navigation } = props;
  const [owner] = useState(() => navigation);
  if (owner !== navigation) throw new Error('Remount RouterProvider for a new navigation');
  const snapshot = useSyncExternalStore(
    navigation.subscribe,
    navigation.current,
    navigation.current,
  );
  const rendering = useMemo<RenderContext>(
    () => ({
      frames: snapshot ? Array.from(snapshot.routes.values()) : [],
      retain: (key) => navigation.retain(key, snapshot),
      navigate: (href) => navigation.navigate(href),
    }),
    [snapshot, navigation],
  );
  return (
    <Router.Provider value={rendering}>
      <Frame.Provider value={null}>{props.children ?? <RouterOutlet />}</Frame.Provider>
    </Router.Provider>
  );
}

/** A same-origin application link with a real browser href, available during SSR. */
export interface RouterLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /** Canonical root-relative URL, normally prepared via the matcher's typed href or outletHref. */
  href: string;
  /** Observe an explicit denial, redirect, cancellation or commit.
   * @param result - Outcome of navigation through this link. */
  onResult?: (result: { readonly status: string; readonly href?: string }) => void;
}

/** Navigate on an ordinary primary click while preserving native link semantics.
 * @param props - A root-relative href and ordinary anchor properties.
 * @returns A real anchor supporting opening in another tab and keyboard activation. */
export function RouterLink(props: RouterLinkProps): ReactNode {
  const { href, onResult, onClick, ...anchor } = props;
  parseRouteUrl(href);
  const rendering = useRouterContext();
  const [error, reportError] = useState<Error>();
  if (error) throw error;
  return (
    <a
      {...anchor}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          (anchor.target && anchor.target !== '_self') ||
          event.currentTarget.hasAttribute('download')
        )
          return;
        event.preventDefault();
        rendering
          .navigate(href)
          .then((result) => onResult?.(result))
          .catch((error) => reportError(error instanceof Error ? error : new Error(String(error))));
      }}
    />
  );
}
