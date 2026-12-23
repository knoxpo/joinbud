import { createInjector, type Injector } from '@joinbud/di';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';
import { useEffect, useRef, useState } from 'react';
import { Action, Badge, Columns, Panel, Switch } from '../kit';

interface Attempt {
  id: number;
  href: string;
  steps: string[];
  status: string;
}
interface View {
  attempts: Attempt[];
  page?: string;
  routes: { id: string; injector: number }[];
}

/** A navigation over real routes that writes down what runs. */
function createTour(show: (view: View) => void, isSlow: () => boolean) {
  const attempts: Attempt[] = [];
  const injectors = new Map<Injector, number>();
  let finish = () => {};
  const step = (line: string) => {
    attempts[0].steps.push(line);
    update();
    return true;
  };
  const routes = defineRoutes([
    { id: 'home', path: '' },
    {
      id: 'account',
      path: 'account',
      canActivate: [() => step('account canActivate')],
      canActivateChild: [({ route }) => step(`account canActivateChild for ${route.route.id}`)],
      resolve: { user: () => step('account resolve') },
      children: [
        {
          id: 'orders',
          path: 'orders',
          canActivate: [() => step('orders canActivate')],
          canDeactivate: [() => step('orders canDeactivate')],
          resolve: {
            async orders() {
              step('orders resolve');
              if (isSlow()) await new Promise<void>((resolve) => (finish = resolve));
            },
          },
        },
        {
          id: 'settings',
          path: 'settings',
          canActivate: [() => step('settings canActivate')],
          canDeactivate: [() => step('settings canDeactivate')],
        },
      ],
    },
  ]);
  const app = createInjector();
  const navigation = createNavigation(createRouteMatcher(routes, { rootId: 'tour' }), {
    injector: app,
  });
  function update() {
    const current = navigation.current();
    show({
      attempts: attempts.slice(0, 3).map((attempt) => ({ ...attempt, steps: [...attempt.steps] })),
      page: current?.plan.href,
      routes: [...(current?.routes.values() ?? [])].map(({ match, injector }) => {
        if (!injectors.has(injector)) injectors.set(injector, injectors.size + 1);
        return { id: match.route.id, injector: injectors.get(injector) ?? 0 };
      }),
    });
  }
  return {
    async go(href: string) {
      const attempt: Attempt = { id: attempts.length, href, steps: [], status: 'running' };
      attempts.unshift(attempt);
      const result = navigation.navigate(href);
      update();
      attempt.status = (await result).status;
      update();
    },
    finish: () => finish(),
    dispose() {
      navigation.dispose();
      app.dispose();
    },
  };
}

export default function RoutingLifecycle() {
  const [slow, setSlow] = useState(false);
  const isSlow = useRef(false);
  const [view, setView] = useState<View>({ attempts: [], routes: [] });
  const tour = useRef<ReturnType<typeof createTour>>(null);
  useEffect(() => {
    let live = true;
    const created = createTour(
      (next) => live && setView(next),
      () => isSlow.current,
    );
    tour.current = created;
    return () => {
      live = false;
      created.dispose();
    };
  }, []);
  const waiting = view.attempts[0]?.status === 'running';

  return (
    <div className="grid gap-3">
      <Panel>
        <Switch
          label="Orders load slowly"
          note="The orders resolver then waits until you finish it"
          checked={slow}
          onChange={(next) => {
            setSlow(next);
            isSlow.current = next;
          }}
        />
      </Panel>
      <div className="flex flex-wrap gap-2">
        {['/', '/account/orders', '/account/settings'].map((href) => (
          <Action key={href} onClick={() => tour.current?.go(href)}>
            Go to {href}
          </Action>
        ))}
        <Action disabled={!waiting} onClick={() => tour.current?.finish()}>
          Finish loading
        </Action>
      </div>
      <Columns>
        <div className="grid content-start gap-2">
          <p className="text-xs text-fd-muted-foreground">Navigations, latest first</p>
          {view.attempts.length === 0 && <Panel title="None yet. Go to /account/orders." />}
          {view.attempts.map(({ id, href, steps, status }) => (
            <Panel
              key={id}
              title={<code>{href}</code>}
              tone={status === 'committed' ? 'on' : 'warn'}
              aside={<Badge tone={status === 'committed' ? 'on' : 'warn'}>{status}</Badge>}
            >
              {steps.length ? (
                <ol className="list-decimal ps-5 text-xs">
                  {steps.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-fd-muted-foreground">No guard or resolver ran</p>
              )}
            </Panel>
          ))}
        </div>
        <div role="status" className="grid content-start gap-2">
          <p className="text-xs text-fd-muted-foreground">
            Committed page: <code>{view.page ?? 'none'}</code>
          </p>
          {view.routes.map(({ id, injector }) => (
            <Panel key={id} title={id} aside={<Badge tone="info">Injector {injector}</Badge>} />
          ))}
        </div>
      </Columns>
    </div>
  );
}
