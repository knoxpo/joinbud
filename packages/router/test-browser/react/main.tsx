import { createInjector, onActivate, onDispose, service } from '@joinbud/di';
import { Component, type ReactNode, StrictMode, Suspense, use, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterLink, RouterOutlet, RouterProvider, useRoute } from '../../../react/dist/router.js';
import {
  createBrowserLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type OwnerTrail,
  type QueryCodec,
  serializeRouteUrl,
} from '../../dist/index.js';

/** Lifecycle of route-owned services, read by the Chrome driver. */
const log: string[] = [];
let commits = 0;
let open: () => void = () => {};
const gate = new Promise<void>((resolve) => {
  open = resolve;
});
let release: (value: string) => void = () => {};
// A committed route's view suspends on this until the driver releases it.
const slowData = new Promise<string>((resolve) => {
  release = resolve;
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

function Slow() {
  return <h1>Slow {use(slowData)}</h1>;
}

/** Leaves before React runs passive effects, like a fast click on the first view. */
function Hop() {
  useLayoutEffect(() => {
    void navigation.navigate('/');
  }, []);
  return <h1>Hop</h1>;
}

/** Hrefs for a document with a nested named-outlet inspector (1.R0 tuples). */
const doc: OwnerTrail = [[null, 'doc']];
const summary: OwnerTrail = [...doc, ['inspector', 'inspector.summary']];
function docHref(id: string, inspector: boolean, notes = false) {
  return serializeRouteUrl({
    primary: ['doc', id],
    queryPairs: [],
    outlets: [
      ...(inspector ? [[doc, 'inspector', []] as const] : []),
      ...(notes ? [[summary, 'notes', ['notes']] as const] : []),
    ],
    fragment: null,
  });
}
function Doc() {
  const { match } = useRoute();
  const id = String(match.params.id);
  return (
    <>
      <h1>Doc {id}</h1>
      <RouterOutlet name="inspector" />
      {/* Precedes nothing focusable once the inspector closes: focus returns here. */}
      <RouterLink data-route-focus href={docHref(id, true)}>
        Open inspector
      </RouterLink>
    </>
  );
}
function Inspector() {
  const { match } = useRoute();
  const id = String(match.params.id);
  return (
    <aside aria-label="Inspector">
      <h2 data-route-focus>Inspector summary</h2>
      <RouterLink href={docHref(id, true, true)}>Show notes</RouterLink>{' '}
      <RouterLink href={docHref(id, false)}>Close inspector</RouterLink>
      <RouterOutlet name="notes" />
    </aside>
  );
}
function Notes() {
  return <p id="notes">Inspector notes</p>;
}

const routes = defineRoutes([
  { id: 'home', path: '', component: Home, resolve: { title: () => 'Home' } },
  { id: 'hop', path: 'hop', component: Hop },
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
  {
    id: 'slow',
    path: 'slow',
    providers: [probe],
    component: Slow,
    resolve: {
      title: (ctx) => {
        ctx.injector.get(probe).id = 'slow';
        return 'Slow';
      },
    },
  },
  {
    id: 'doc',
    path: 'doc/:id',
    component: Doc,
    resolve: { title: (ctx) => `Doc ${ctx.route.params.id}` },
    children: [
      {
        id: 'inspector.summary',
        path: '',
        outlet: 'inspector',
        component: Inspector,
        children: [{ id: 'inspector.notes', path: 'notes', outlet: 'notes', component: Notes }],
      },
    ],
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
        <RouterLink href="/item/2">Item two</RouterLink> <RouterLink href="/slow">Slow</RouterLink>{' '}
        <RouterLink href="/doc/7">Doc</RouterLink>{' '}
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
        const leaf = [...snapshot.routes.values()].findLast((r) => r.data.title)?.data.title;
        return typeof leaf === 'string' ? `${leaf} · Fixture` : undefined;
      }}
    >
      <Layout />
    </RouterProvider>
  </StrictMode>,
);
Object.assign(window, {
  routerFixture: {
    log,
    commits: () => commits,
    openGate: () => open(),
    releaseSlow: () => release('ready'),
    nestedHref: docHref('7', true, true),
  },
});
