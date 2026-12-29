import {
  type ActiveRoute,
  type LocationAdapter,
  type Navigation,
  type NavigationResult,
  type NavigationSnapshot,
  parseRouteUrl,
  type RouteDefinition,
  serializeRouteUrl,
} from '@joinbud/router';
import {
  type AnchorHTMLAttributes,
  type ComponentType,
  createContext,
  createElement,
  isValidElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { InjectionProvider } from './index.js';

/** Props for a rendering root backed by one request or application navigation.
 * @typeParam Routes - Declarations recognized by this navigation owner. */
export interface RouterProviderProps<Routes extends readonly RouteDefinition[]> {
  /** Stable owner. Remount the provider when replacing the application root. */
  navigation: Navigation<Routes>;
  /** Root layout. Defaults to a primary outlet. */
  children?: ReactNode;
  /** Derive `document.title` from each committed snapshot, including the first. Return
   * undefined to leave the title unchanged. Pass a stable (module-level or memoized) function;
   * a new function each render reapplies the title. */
  title?: (snapshot: NavigationSnapshot<Routes>) => string | undefined;
  /** Select the element focused after a later navigation changes the path or query. The default
   * is the first `[data-route-focus]` element, else the first `h1`. A target without a
   * `tabindex` receives `tabindex="-1"`. Pass false to leave focus to the application. Pass a
   * stable function, as for `title`. */
  focus?: false | ((snapshot: NavigationSnapshot<Routes>) => Element | null | undefined);
  /** The browser history adapter given to the navigation. When supplied, the provider takes manual
   * scroll restoration: a new entry scrolls to its fragment target or the top, and a revisited
   * entry restores its saved position. */
  location?: LocationAdapter;
}

/** The local outlet name selects a child of the nearest rendered route. */
export interface RouterOutletProps {
  /** Omit to render the primary child. */
  name?: string;
  /** Rendered if no matching child is active in this outlet. */
  fallback?: ReactNode;
}

// Inspect committed placements only. A StrictMode cleanup or an abandoned
// render must never report an outlet missing from the subsequent commit.
function placements(frames: readonly ActiveRoute[]) {
  const required = new Set(
    frames.map(({ match: { trail } }) => JSON.stringify([trail.slice(0, -1), trail.at(-1)?.[0]])),
  );
  const counts = new Map<string, number>();
  let live = false,
    scheduled = false;
  let reported = new Set<string>();
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!live) return;
      const errors = new Set<string>();
      for (const key of required) if (!counts.has(key)) errors.add(`missing-router-outlet ${key}`);
      for (const [key, n] of counts) if (n > 1) errors.add(`duplicate-router-outlet ${key}`);
      for (const error of errors) if (!reported.has(error)) console.error(error);
      reported = errors;
    });
  }
  return {
    start() {
      live = true;
      schedule();
      return () => {
        live = false;
      };
    },
    register(key: string) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      schedule();
      return () => {
        const n = (counts.get(key) ?? 1) - 1;
        if (n) counts.set(key, n);
        else counts.delete(key);
        schedule();
      };
    },
  };
}

interface RenderContext {
  outlets: ReturnType<typeof placements>;
  frames: readonly ActiveRoute[];
  /** Committed path and query without a fragment, for current-page links. */
  page?: string;
  retain(key: string): (() => void) | undefined;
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
/** Expose the active frame to a renderer or layout.
 * @returns Match, committed data and scoped injector for the nearest route. */
export function useRoute(): ActiveRoute {
  const frame = useContext(Frame);
  if (!frame) throw new Error('useRoute requires a mounted route');
  return frame;
}

// Instance keys are deterministic, so a revisit reuses one. Suspense can keep the departed view
// hidden under that key; keying by owner too remounts it instead of reusing its stale state.
const owners = new WeakMap<object, number>();
let ownerCount = 0;
function viewKey(frame: ActiveRoute) {
  let id = owners.get(frame.injector);
  if (id === undefined) {
    id = ++ownerCount;
    owners.set(frame.injector, id);
  }
  return `${frame.match.instanceKey}#${id}`;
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
  const component = frame.component;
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
  const name = props.name ?? null;
  const key = JSON.stringify([ancestors, name]);
  useEffect(() => rendering.outlets.register(key), [rendering, key]);
  if (props.name !== undefined && (typeof name !== 'string' || !name.trim()))
    throw new Error('invalid-outlet-name');
  const frame = rendering.frames.find(
    ({ match }) =>
      match.trail.length === ancestors.length + 1 &&
      match.trail[ancestors.length][0] === name &&
      ancestors.every(([edge, id], i) => match.trail[i][0] === edge && match.trail[i][1] === id),
  );
  return frame ? (
    <RouteView key={viewKey(frame)} frame={frame} rendering={rendering} />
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
  const frames = useMemo(() => (snapshot ? Array.from(snapshot.routes.values()) : []), [snapshot]);
  const rendering = useMemo<RenderContext>(
    () => ({
      frames,
      outlets: placements(frames),
      page: snapshot && serializeRouteUrl({ ...snapshot.plan.url, fragment: null }),
      retain: (key) => {
        try {
          return navigation.retain(key, snapshot);
        } catch (error) {
          // Effects run after the commit. A navigation in between retires the owner, and React is
          // about to remove the view, so there is nothing to hold.
          const left = navigation.current() !== snapshot;
          if (left && (error as { code?: string }).code === 'inactive-route-owner')
            return undefined;
          throw error;
        }
      },
      navigate: (href) => navigation.navigate(href),
    }),
    [snapshot, navigation, frames],
  );
  useEffect(() => rendering.outlets.start(), [rendering]);
  const { location } = props;
  const policy = useRef({
    previous: snapshot,
    entry: null as string | null,
    positions: new Map<string, number>(),
  });
  useEffect(() => {
    if (!location) return;
    const state = policy.current;
    const restoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    state.entry = location.current().key;
    // Publication precedes React's render, so this records the departing entry's position.
    const stop = navigation.subscribe(() => {
      if (state.entry) state.positions.set(state.entry, window.scrollY);
    });
    return () => {
      stop();
      history.scrollRestoration = restoration;
    };
  }, [navigation, location]);
  const { title, focus } = props;
  useEffect(() => {
    if (!snapshot) return;
    const name = title?.(snapshot);
    if (name !== undefined) document.title = name;
    const state = policy.current;
    const previous = state.previous;
    state.previous = snapshot;
    // The first snapshot keeps the browser's own initial focus and scroll.
    if (!previous || previous === snapshot) return;
    if (location) {
      const key = location.current().key;
      const saved = key === null ? undefined : state.positions.get(key);
      const fragment = snapshot.plan.url.fragment;
      if (key !== state.entry && saved !== undefined) window.scrollTo(0, saved);
      else if (fragment) document.getElementById(fragment)?.scrollIntoView();
      else if (key !== state.entry) window.scrollTo(0, 0);
      state.entry = key;
    }
    const page = (s: NavigationSnapshot<Routes>) =>
      serializeRouteUrl({ ...s.plan.url, fragment: null });
    if (focus === false || page(previous) === page(snapshot)) return;
    const target = focus
      ? focus(snapshot)
      : (document.querySelector('[data-route-focus]') ?? document.querySelector('h1'));
    if (target instanceof HTMLElement || target instanceof SVGElement) {
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
  }, [snapshot, title, focus, location]);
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
 * Modified clicks, non-self targets and downloads keep the browser's behavior. A link whose path
 * and query equal the committed page receives `aria-current="page"` unless one is supplied.
 * Navigation errors are rethrown to the nearest error boundary; their messages carry route codes
 * and keys, never query or form values.
 * @param props - A root-relative href and ordinary anchor properties.
 * @returns A real anchor supporting opening in another tab and keyboard activation. */
export function RouterLink(props: RouterLinkProps): ReactNode {
  const { href, onResult, onClick, ...anchor } = props;
  const target = serializeRouteUrl({ ...parseRouteUrl(href), fragment: null });
  const rendering = useRouterContext();
  const [error, reportError] = useState<Error>();
  if (error) throw error;
  return (
    <a
      aria-current={rendering.page === target ? 'page' : undefined}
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
