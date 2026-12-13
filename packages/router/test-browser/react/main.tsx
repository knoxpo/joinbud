import { createInjector, onActivate, onDispose, service } from '@joinbud/di';
import { Component, type ReactNode, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterLink, RouterOutlet, RouterProvider, useRoute } from '../../../react/dist/router.js';
import {
  createBrowserLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type QueryCodec,
} from '../../dist/index.js';

/** Lifecycle of route-owned services, read by the Chrome driver. */
const log: string[] = [];
let commits = 0;
let open: () => void = () => {};
const gate = new Promise<void>((resolve) => {
  open = resolve;
});

const probe = service(
  () => {
    const state = { id: '?' };
    onActivate(() => {
      log.push(`activate:${state.id}`);
      return () => {
        log.push(`deactivate:${state.id}`);
      };
    });
    onDispose(() => {
      log.push(`dispose:${state.id}`);
    });
    return state;
  },
  { name: 'RouteProbe', providedIn: null },
);
const page: QueryCodec<number, number> = {
  parse(values) {
    const n = values.length ? Number(values[0]) : 1;
    if (values.length > 1 || !Number.isSafeInteger(n) || n < 1) throw new RangeError('page');
    return n;
  },
  serialize: (n) => (n === 1 ? [] : [String(n)]),
};

function Home() {
  return <h1>Home</h1>;
}
function Long() {
  return (
    <>
      <h1 data-route-focus>Long page</h1>
      <p id="section">Section</p>
    </>
  );
}
function Item() {
  const { match } = useRoute();
  return <h1>Item {String(match.params.id)}</h1>;
}

const routes = defineRoutes([
  { id: 'home', path: '', component: Home, resolve: { title: () => 'Home' } },
  { id: 'long', path: 'long', component: Long, resolve: { title: () => 'Long page' } },
  {
    id: 'item',
    path: 'item/:id',
    providers: [probe],
    query: { page },
    // Navigation to an item waits on its lazy view until the driver opens the gate.
    loadComponent: () => gate.then(() => Item),
    resolve: {
      title: (ctx) => {
        ctx.injector.get(probe).id = String(ctx.route.params.id);
        return `Item ${ctx.route.params.id}`;
      },
    },
  },
]);
const matcher = createRouteMatcher(routes, { rootId: 'react-fixture' });
const location = createBrowserLocation(window, 'react-fixture');
const navigation = createNavigation(matcher, { injector: createInjector(), location });
navigation.subscribe(() => {
  commits++;
});
await navigation.navigate(location.current().href, { history: 'replace' });

class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <p role="alert">Route error: {this.state.error.message}</p>
    ) : (
      this.props.children
    );
  }
}

function Layout() {
  return (
    <>
      <nav>
        <RouterLink href="/">Home</RouterLink> <RouterLink href="/long">Long page</RouterLink>{' '}
        <RouterLink href="/long#section">Section</RouterLink>{' '}
        <RouterLink href="/item/1">Item one</RouterLink>{' '}
        <RouterLink href="/item/2">Item two</RouterLink>{' '}
        <RouterLink href="/long" target="_blank">
          Long in new tab
        </RouterLink>{' '}
        <a href="http://external.test/">External</a>{' '}
        <Boundary>
          <RouterLink href="/item/1?page=secret-value">Bad page</RouterLink>
        </Boundary>
      </nav>
      <main>
        <Suspense fallback={<p>Loading route</p>}>
          <RouterOutlet />
        </Suspense>
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing root');
createRoot(root).render(
  <StrictMode>
    <RouterProvider
      navigation={navigation}
      location={location}
      title={(snapshot) => {
        const leaf = [...snapshot.routes.values()].at(-1)?.data.title;
        return typeof leaf === 'string' ? `${leaf} · Fixture` : undefined;
      }}
    >
      <Layout />
    </RouterProvider>
  </StrictMode>,
);
Object.assign(window, {
  routerFixture: { log, commits: () => commits, openGate: () => open() },
});
