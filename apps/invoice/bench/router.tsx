import { createInjector } from '@joinbud/di';
import {
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { RouterOutlet, RouterProvider, useRoute } from '@joinbud/react/router';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { type Cell, cell, check, setInput, useCell, type Variant } from './common';

function Detail({ title }: { title: string }) {
  return (
    <article>
      <h2>{title}</h2>
      <label>
        Local draft <input defaultValue="" />
      </label>
    </article>
  );
}
function Title() {
  return <Detail title={String(useRoute().data.title)} />;
}
function Layout({ children }: { children: ReactNode }) {
  return (
    <section>
      <h1>Orders</h1>
      {children}
    </section>
  );
}
function Inspector() {
  return <aside>History</aside>;
}
function RouteLayout() {
  return (
    <Layout>
      <RouterOutlet />
      <RouterOutlet name="inspector" />
    </Layout>
  );
}
function ControlLayout({ state }: { state: Cell<{ title: string; show: boolean }> }) {
  const { title, show } = useCell(state);
  return (
    <Layout>
      <Detail key={title} title={title} />
      {show && <Inspector />}
    </Layout>
  );
}
async function display(host: HTMLElement, title: string) {
  const test = () => host.querySelector('h2')?.textContent === title;
  if (test()) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error('Route DOM commit timed out'));
    }, 3000);
    const observer = new MutationObserver(() => {
      if (test()) {
        observer.disconnect();
        clearTimeout(timer);
        resolve();
      }
    });
    observer.observe(host, { subtree: true, childList: true, characterData: true });
  });
}
export async function measureRoute(host: HTMLElement, variant: Variant) {
  const started = performance.now(),
    counts = { entry: 0, leave: 0, resolved: 0 },
    trace: string[] = [];
  function enter(id: string) {
    counts.entry++;
    return id !== 'blocked';
  }
  function leave() {
    counts.leave++;
    return true;
  }
  function resolve(id: string) {
    counts.resolved++;
    return `Order ${id}`;
  }
  const prefix = '/orders/';
  const grid = Array.from({ length: 32 }, (_, i) => ({ id: `static${i}`, path: `fixed${i}` }));
  const routes = defineRoutes([
    {
      id: 'orders',
      path: 'orders',
      component: RouteLayout,
      children: [
        ...grid,
        { id: 'history', outlet: 'inspector', path: 'history', component: Inspector },
        {
          id: 'order',
          path: ':id',
          component: Title,
          canActivate: [(ctx) => enter(String(ctx.route.params.id))],
          canDeactivate: [leave],
          resolve: { title: (ctx) => resolve(String(ctx.route.params.id)) },
        },
      ],
    },
  ]);
  const root = variant === 'joinbud' ? createInjector() : undefined;
  const nav = root
    ? createNavigation(createRouteMatcher(routes, { rootId: 'benchmark' }), {
        injector: root,
        location: createMemoryLocation('/'),
      })
    : undefined;
  const store = cell({ title: '', show: false });
  const outlet = JSON.stringify([[[null, 'orders']], 'inspector', ['history']]);
  let committed = '';
  async function navigate(href: string) {
    if (nav) {
      const result = await nav.navigate(href);
      if (result.status === 'committed') committed = nav.current()?.plan.href ?? '';
      return result.status;
    }
    const parsed = new URL(href, 'https://benchmark.test'),
      segments = parsed.pathname.split('/');
    if (
      segments.length !== 3 ||
      segments[1] !== 'orders' ||
      grid.some((route) => route.path === segments[2])
    )
      throw new Error('Unsupported benchmark route');
    const id = decodeURIComponent(segments[2]);
    if (committed) leave();
    if (!enter(id)) return 'denied';
    const branch = parsed.searchParams.get('__jb_outlet');
    if (branch !== null && branch !== outlet) throw new Error('Unsupported outlet');
    store.write({ title: resolve(id), show: branch !== null });
    committed = href;
    return 'committed';
  }
  const reactRoot = createRoot(host);
  try {
    check((await navigate(`${prefix}0`)) === 'committed', 'Initial route failed');
    flushSync(() =>
      reactRoot.render(nav ? <RouterProvider navigation={nav} /> : <ControlLayout state={store} />),
    );
    const mountMs = performance.now() - started,
      begin = performance.now();
    for (let i = 1; i <= 6; i++) {
      const href = prefix + i + (i % 2 ? `?__jb_outlet=${encodeURIComponent(outlet)}` : '');
      check((await navigate(href)) === 'committed', 'Valid route denied');
      await display(host, `Order ${i}`);
      check(
        (host.querySelector('aside')?.textContent ?? '') === (i % 2 ? 'History' : ''),
        'Incorrect named outlet',
      );
      const input = host.querySelector('input');
      check(input, 'Missing route input');
      setInput(input, `draft ${i}`);
      check((await navigate(`${prefix}blocked`)) === 'denied', 'Guard allowed blocked route');
      check(
        committed === href && host.querySelector('input') === input && input.value === `draft ${i}`,
        'Denial discarded committed state',
      );
      trace.push(`${href}=${input.value}`);
    }
    const traceMs = performance.now() - begin;
    check(counts.entry === 13 && counts.resolved === 7, 'Guard or resolver count changed');
    const output = [
      host.textContent,
      trace.join(','),
      counts.entry,
      counts.leave,
      counts.resolved,
      ...Array.from(host.querySelectorAll('*'), (el) => el.tagName),
    ].join('|');
    const end = performance.now();
    reactRoot.unmount();
    nav?.dispose();
    root?.dispose();
    return { mountMs, traceMs, releaseMs: performance.now() - end, output };
  } catch (error) {
    reactRoot.unmount();
    nav?.dispose();
    root?.dispose();
    throw error;
  }
}
