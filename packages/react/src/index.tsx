import { createInjector, type Injector, type Provider, type Token } from '@joinbud/di';
import {
  captureSignalReads,
  createReactiveScope,
  effect,
  type ReadonlySignal,
  signal,
  type WritableSignal,
} from '@joinbud/signals';
import {
  type ComponentType,
  captureOwnerStack,
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

const Context = createContext<Injector | null>(null);

/** Defines a stable injector boundary for the mounted React subtree. */
export interface InjectionProviderProps {
  /** Registrations fixed for this mount. Remount with a new key to replace the configuration. */
  providers?: readonly Provider[];
  /** Externally managed injector. Its creator controls activation and final disposal. */
  injector?: Injector;
  /** Receives failures from effects owned by services created at this boundary. */
  onError?: (error: unknown) => void;
  /** Descendants that can resolve values at this boundary. */
  children?: ReactNode;
}

/**
 * Creates a scoped injector or exposes an explicitly owned application or request injector.
 * @param props - Stable registrations or an external injector, and its descendants.
 * @returns A React context boundary with a stable injector identity.
 */
export function InjectionProvider(props: InjectionProviderProps): ReactNode {
  const parent = useContext(Context);
  const [lease] = useState(() => {
    if (props.injector && props.providers)
      throw new Error('Supply an injector or providers, not both');
    const options = { providers: props.providers, onError: props.onError };
    const injector = props.injector ?? parent?.createChild(options) ?? createInjector(options);
    return {
      injector,
      parent,
      provided: props.injector,
      providers: props.providers,
      generation: 0,
    };
  });
  if (
    lease.parent !== parent ||
    lease.provided !== props.injector ||
    lease.providers !== props.providers
  ) {
    throw new Error('Remount InjectionProvider with a new key to replace its configuration');
  }
  useEffect(() => {
    if (lease.provided) return;
    lease.generation++;
    lease.injector.activate();
    return () => {
      const exiting = ++lease.generation;
      try {
        lease.injector.deactivate();
      } finally {
        // A replayed setup in the same commit renews the lease before finalization.
        queueMicrotask(() => {
          if (lease.generation === exiting) lease.injector.dispose();
        });
      }
    };
  }, [lease]);
  return <Context.Provider value={lease.injector}>{props.children}</Context.Provider>;
}

/**
 * Resolves a service during render and publishes its proposed dependencies on commit.
 * @typeParam T - Value described by the token.
 * @param key - Service descriptor or registered token to resolve.
 * @returns The owner's service or value. Signal observation uses a separate hook.
 */
export function useInject<T>(key: Token<T>): T {
  const owner = useContext(Context) ?? rootInjector();
  const proposal = useMemo(() => {
    const draft = owner.beginResolution();
    try {
      return { draft, value: draft.get(key) };
    } catch (error) {
      draft.discard();
      throw withRequester(error);
    }
  }, [key, owner]);
  useEffect(() => proposal.draft.commit(), [proposal]);
  return proposal.value;
}

let implicitRoot: Injector | undefined;

/**
 * The application root used when no {@link InjectionProvider} is above a component, so an app
 * whose services are all `providedIn: 'root'` needs no provider. It is created on first use and
 * lives as long as the page. Browser only: on the server every request needs its own root,
 * so server rendering without a provider throws instead of sharing services between requests.
 * @returns The page's implicit root injector, for code outside React that needs the same one.
 */
export function rootInjector(): Injector {
  if (typeof window === 'undefined')
    throw new Error(
      'useInject needs an InjectionProvider during server rendering. Wrap each request in <InjectionProvider injector={requestInjector}> so requests never share services.',
    );
  if (!implicitRoot) {
    implicitRoot = createInjector();
    implicitRoot.activate();
  }
  return implicitRoot;
}

/** Adds the requesting component to a missing-provider error; development builds only. */
function withRequester(error: unknown): unknown {
  if (!(error instanceof Error) || !error.message.startsWith('Missing provider')) return error;
  const stack = typeof captureOwnerStack === 'function' ? captureOwnerStack() : null;
  const name = stack && /at (\w[\w$.]*)/.exec(stack)?.[1];
  if (name)
    error.message = error.message.replace('. To fix it,', `, requested by <${name}>. To fix it,`);
  return error;
}

/**
 * Gives a component its own injector, like wrapping it in {@link InjectionProvider}. The
 * providers are fixed when the module loads, so their identity is stable.
 *
 * ```tsx
 * export const ShopPage = withProviders([Cart], function ShopPage() {
 *   return <CartBadge />; // useInject(Cart) gets ShopPage's cart
 * });
 * ```
 * @typeParam P - The component's props.
 * @param providers - Registrations for the component's injector.
 * @param component - The component rendered inside it.
 * @returns A component with the same props.
 */
export function withProviders<P extends object>(
  providers: readonly Provider[],
  component: ComponentType<P>,
): (props: P) => ReactNode {
  // biome-ignore lint/correctness/noComponentHookFactories: a higher-order component, created once per module.
  function WithProviders(props: P) {
    return (
      <InjectionProvider providers={providers}>{createElement(component, props)}</InjectionProvider>
    );
  }
  WithProviders.displayName = `withProviders(${component.displayName ?? component.name ?? 'Component'})`;
  return WithProviders;
}

/**
 * Observes a single signal through React's external store subscription.
 * @typeParam T - Signal value selected by this component.
 * @param source - Signal with stable snapshots between changes.
 * @param getServerSnapshot - Optional request-specific initial snapshot for server rendering and hydration.
 * @returns The selected value for the current render.
 */
export function useSignalValue<T>(source: ReadonlySignal<T>, getServerSnapshot?: () => T): T {
  const store = storeOf(source);
  return useSyncExternalStore(store.subscribe, store.peek, getServerSnapshot ?? store.peek);
}

// React needs `subscribe` and `getSnapshot` as stable standalone functions, and signal methods
// only work when called on their signal. Build the pair once per signal and keep it on the
// signal, so components bound to it allocate nothing per render.
const STORE = Symbol('joinbud.react.store');
interface ExternalStore<T> {
  subscribe(notify: () => void): () => void;
  peek(): T;
}
function storeOf<T>(source: ReadonlySignal<T>): ExternalStore<T> {
  const holder = source as ReadonlySignal<T> & { [STORE]?: ExternalStore<T> };
  let store = holder[STORE];
  if (!store) {
    store = { subscribe: (notify) => source.subscribe(notify), peek: () => source.peek() };
    holder[STORE] = store;
  }
  return store;
}

/**
 * Creates private component state backed by a writable signal for this mount.
 * @typeParam T - Stored value type.
 * @param initial - Starting value used on mount.
 * @returns A stable writable signal. Observe it with useSignalValue.
 */
export function useSignal<T>(initial: T): WritableSignal<T> {
  return useState(() => signal(initial))[0];
}

/**
 * Runs a signal-tracked effect after commit. A changed callback restarts the effect with fresh props.
 * @param callback - Work to run while mounted, optionally returning cleanup.
 */
export function useSignalEffect(callback: Parameters<typeof effect>[0]): void {
  useEffect(() => {
    const scope = createReactiveScope();
    scope.run(() => effect(callback));
    scope.activate();
    return () => scope.dispose();
  }, [callback]);
}

/** Render a pure calculation against the dynamic signal reads of this render attempt.
 * Each attempt owns its own snapshot. React checks its version on commit before keeping the subscription.
 * @typeParam T - Value produced for this render.
 * @param read - Synchronous render expression. Hooks must be called before this calculation.
 * @returns The current calculation result.
 */
export function useRenderValue<T>(read: () => T): T {
  // React Compiler would cache the capture on `read`'s identity, and a memoized `read` then
  // never runs again after a signal changes. Signal reads are invisible to it, so opt out.
  'use no memo';
  const capture = captureSignalReads(read);
  // A fresh render must produce a different identity after an invalidation, even when
  // its newly captured inputs are already current. A shared boolean lets React bail out.
  const snapshot = () => (capture.isCurrent() ? capture : null);
  useSyncExternalStore(capture.subscribe, snapshot, snapshot);
  return capture.value;
}
