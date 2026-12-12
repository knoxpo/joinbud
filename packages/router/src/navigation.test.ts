import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createInjector, inject, onActivate, onDispose, service, token } from '@joinbud/di';
import {
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type GuardDecision,
  type LocationEntry,
} from './index';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
test('a committed dirty route survives denied entry, resolver failure, redirect and aborted work', async () => {
  const root = createInjector();
  const lifetime: string[] = [];
  const draft = service(
    () => {
      onActivate(() => {
        lifetime.push('active');
        return () => {
          lifetime.push('inactive');
        };
      });
      onDispose(() => {
        lifetime.push('disposed');
      });
      return { text: '' };
    },
    { name: 'editor', providedIn: null },
  );
  const calls: string[] = [];
  let allowLeave = false;
  let decision: GuardDecision = false;
  let fail = false;
  let attemptSignal: AbortSignal | undefined;
  const routes = defineRoutes([
    {
      id: 'invoice',
      path: 'invoice/:id',
      providers: [draft],
      canDeactivate: [
        (ctx) => {
          calls.push(
            `leave:${ctx.current.params.id}:${ctx.to.href}:${ctx.injector.get(draft).text}`,
          );
          return allowLeave;
        },
      ],
      resolve: { label: (ctx) => ctx.route.params.id },
    },
    {
      id: 'reports',
      path: 'reports',
      canActivate: [
        (ctx) => {
          attemptSignal = ctx.abortSignal;
          calls.push('entry');
          return decision;
        },
      ],
      resolve: {
        summary: () => {
          calls.push('resolve');
          if (fail) throw new Error('offline');
          return 'ok';
        },
      },
    },
  ]);
  const loc = createMemoryLocation('/invoice/1');
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'app' }), {
    injector: root,
    location: loc,
  });
  let notifications = 0;
  nav.subscribe(() => {
    notifications++;
  });
  const first = await nav.navigate('/invoice/1');
  expect(first.status).toBe('committed');
  const before = nav.current();
  assert(before);
  const frame = [...before.routes.values()][0];
  const form = frame.injector.get(draft);
  form.text = 'unsaved';
  expect(lifetime).toEqual([]);
  const release = nav.retain(frame.match.instanceKey);
  expect(lifetime).toEqual(['active']);
  expect(await nav.navigate('/reports')).toEqual({ status: 'denied' });
  expect(calls).toEqual(['leave:1:/reports:unsaved']);
  expect(nav.current()).toBe(before);
  allowLeave = true;
  expect(await nav.navigate('/reports')).toEqual({ status: 'denied' });
  expect(attemptSignal?.aborted).toBe(true);
  decision = { redirectTo: '/invoice/1' };
  expect(await nav.navigate('/reports')).toEqual({ status: 'redirect', href: '/invoice/1' });
  expect(nav.current()).toBe(before);
  decision = true;
  fail = true;
  await expect(nav.navigate('/reports')).rejects.toThrow('offline');
  expect(loc.current().href).toBe('/invoice/1');
  expect(notifications).toBe(1);
  expect(form.text).toBe('unsaved');
  fail = false;
  expect((await nav.navigate('/reports')).status).toBe('committed');
  expect(lifetime).toEqual(['active']);
  release();
  release();
  expect(lifetime).toEqual(['active', 'inactive', 'disposed']);
  nav.dispose();
  root.dispose();
});
test('partial recognition uses DI before lazy loading, child guards precede parent/child resolution', async () => {
  const root = createInjector();
  const permission = token<boolean>('permission');
  const seen: string[] = [];
  const disallowed = service(
    () => {
      onDispose(() => {
        seen.push('release provisional');
      });
      return false;
    },
    { name: 'deny', providedIn: null },
  );
  const routes = defineRoutes([
    {
      id: 'private',
      path: 'x',
      providers: [disallowed],
      canMatch: [(ctx) => ctx.injector.get(disallowed)],
      loadChildren: async () => {
        throw new Error('must stay lazy');
      },
    },
    {
      id: 'public',
      path: 'x',
      providers: [{ provide: permission, useValue: true }],
      canActivate: [
        (ctx) => {
          seen.push('parent entry');
          return ctx.injector.get(permission);
        },
      ],
      canActivateChild: [
        (ctx) => {
          seen.push(`child guard:${ctx.policyOwner?.route.id}:${ctx.route.params.id}`);
          return true;
        },
      ],
      resolve: {
        parent: () => {
          seen.push('parent resolver');
          return 'shared';
        },
      },
      children: [
        {
          id: 'child',
          path: ':id',
          canActivate: [
            () => {
              seen.push('child entry');
              return true;
            },
          ],
          resolve: {
            child: (ctx) => {
              seen.push('child resolver');
              return `${ctx.parentData.parent}/${ctx.route.queryParamMap.getAll('tag').join(',')}/${ctx.route.fragment}`;
            },
          },
        },
      ],
    },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'root' }), { injector: root });
  const out = await nav.navigate('/x/one?tag=1&tag=2#anchor');
  expect(out.status).toBe('committed');
  expect([...(nav.current()?.routes.values() ?? [])].at(-1)?.data.child).toBe('shared/1,2/anchor');
  expect(seen).toEqual([
    'parent entry',
    'child guard:public:one',
    'child entry',
    'parent resolver',
    'child resolver',
    'release provisional',
  ]);
  nav.dispose();
  root.dispose();
});
test('superseded and aborted pending async work settles promptly and cannot replace later state', async () => {
  const root = createInjector();
  const started = deferred<void>(),
    late = deferred<string>();
  const aborted: AbortSignal[] = [];
  let released = 0;
  const resource = service(
    () => {
      onDispose(() => {
        released++;
      });
      return true;
    },
    { name: 'job', providedIn: null },
  );
  const routes = defineRoutes([
    { id: 'home', path: '' },
    {
      id: 'slow',
      path: 'slow',
      providers: [resource],
      resolve: {
        job: (ctx) => {
          ctx.injector.get(resource);
          aborted.push(ctx.abortSignal);
          started.resolve();
          return late.promise;
        },
      },
    },
    { id: 'done', path: 'done' },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), { injector: root });
  await nav.navigate('/');
  const slow = nav.navigate('/slow');
  await started.promise;
  const done = nav.navigate('/done');
  expect((await slow).status).toBe('superseded');
  expect((await done).status).toBe('committed');
  expect(released).toBe(1);
  expect(aborted[0].aborted).toBe(true);
  late.resolve('too late');
  await tick();
  expect(nav.current()?.plan.href).toBe('/done');
  const abort = new AbortController();
  abort.abort();
  expect((await nav.navigate('/slow', { abortSignal: abort.signal })).status).toBe('cancelled');
  nav.dispose();
  root.dispose();
});
test('a retained scope and its committed query/data remain stable while its new snapshot resolves', async () => {
  const root = createInjector(),
    gate = deferred<string>(),
    started = deferred<void>();
  const state = service(() => ({ draft: 'first' }), { name: 'draft', providedIn: null });
  const routes = defineRoutes([
    {
      id: 'i',
      path: 'i/:id',
      providers: [state],
      query: { mode: { parse: (v: readonly string[]) => v[0], serialize: (v: string) => [v] } },
      resolve: {
        view: (ctx) => {
          if (ctx.route.queryParamMap.get('mode') === 'later') {
            started.resolve();
            return gate.promise;
          }
          return 'initial';
        },
      },
    },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), { injector: root });
  await nav.navigate('/i/1');
  const first = nav.current();
  assert(first);
  const frame = [...first.routes.values()][0],
    draft = frame.injector.get(state);
  draft.draft = 'edited';
  const pending = nav.navigate('/i/1?mode=later');
  await started.promise;
  expect(nav.current()).toBe(first);
  expect(frame.data.view).toBe('initial');
  expect(frame.match.queryParamMap.get('mode')).toBeNull();
  gate.resolve('final');
  await pending;
  const next = [...(nav.current()?.routes.values() ?? [])][0];
  expect(next.injector).toBe(frame.injector);
  expect(next.injector.get(state)).toBe(draft);
  expect(next.data.view).toBe('final');
  nav.dispose();
  root.dispose();
});
test('denied pop restores the known entry once without running the leave guard again', async () => {
  const root = createInjector(),
    memory = createMemoryLocation('/a');
  let checks = 0;
  const pops: LocationEntry[] = [];
  const errors: unknown[] = [];
  memory.onPop((entry) => pops.push(entry));
  const routes = defineRoutes([
    { id: 'a', path: 'a' },
    {
      id: 'b',
      path: 'b',
      canDeactivate: [
        () => {
          checks++;
          return false;
        },
      ],
    },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), {
    injector: root,
    location: memory,
    onHistoryError: (error) => errors.push(error),
  });
  await nav.navigate('/a');
  await nav.navigate('/b');
  const b = memory.current();
  memory.go(-1);
  await tick();
  expect(memory.current()).toEqual(b);
  expect(pops.map((p) => p.href)).toEqual(['/a', '/b']);
  expect(checks).toBe(1);
  expect(nav.current()?.plan.href).toBe('/b');
  expect(errors).toEqual([]);
  nav.dispose();
  root.dispose();
});
test('expected server plan conflict follows independent guards and precedes critical resolvers', async () => {
  const user = token<string>('request identity');
  let resolutions = 0;
  let checks = 0;
  const routes = defineRoutes([
    {
      id: 'home',
      path: '',
      canActivate: [
        (ctx) => {
          checks++;
          return ctx.injector.get(user) !== 'denied';
        },
      ],
      resolve: {
        user: (ctx) => {
          resolutions++;
          return ctx.injector.get(user);
        },
      },
    },
  ]);
  const matcher = createRouteMatcher(routes, { rootId: 'shared' });
  const roots = ['A', 'B', 'denied'].map((id) =>
    createInjector({ providers: [{ provide: user, useValue: id }] }),
  );
  const [a, b, denied] = roots.map((injector) => createNavigation(matcher, { injector }));
  const [ra, rb] = await Promise.all([a.navigate('/'), b.navigate('/')]);
  expect(ra.status).toBe('committed');
  expect(rb.status).toBe('committed');
  expect([...(a.current()?.routes.values() ?? [])][0].data.user).toBe('A');
  expect([...(b.current()?.routes.values() ?? [])][0].data.user).toBe('B');
  expect((await denied.navigate('/', { expectedPlan: ['fake'] })).status).toBe('denied');
  expect((await a.navigate('/', { expectedPlan: ['fake'] })).status).toBe('route-match-conflict');
  expect(checks).toBe(4);
  expect(resolutions).toBe(2);
  for (const nav of [a, b, denied]) nav.dispose();
  for (const root of roots) root.dispose();
});

test('scoped synchronous policies, selective refresh and failed renderer staging preserve committed data', async () => {
  const root = createInjector(),
    location = createMemoryLocation('/');
  const local = service(() => ({ value: 3 }), { name: 'local', providedIn: null });
  let reads = 0,
    access = 0,
    leave = 0,
    loads = 0;
  const matcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'edit',
        path: 'edit',
        providers: [local],
        canMatch: [() => inject(local).value === 3],
        canActivate: [
          () => {
            access++;
            return inject(local).value === 3;
          },
        ],
        canDeactivate: [
          () => {
            leave++;
            return inject(local).value === 3;
          },
        ],
        resolve: {
          n: () => {
            reads++;
            return inject(local).value;
          },
        },
        loadComponent: async () => {
          loads++;
          return { default: () => null };
        },
      },
      {
        id: 'broken',
        path: 'broken',
        loadComponent: async () => {
          throw Error('missing chunk');
        },
      },
    ]),
    { rootId: 'staging' },
  );
  const navigation = createNavigation(matcher, { injector: root, location });
  try {
    for (const url of ['/edit', '/edit#here', '/edit?extra=1#here'])
      expect((await navigation.navigate(url)).status).toBe('committed');
    expect([loads, access, reads]).toEqual([1, 1, 1]);
    await navigation.navigate('/edit', { revalidate: true });
    expect([loads, access, reads]).toEqual([1, 2, 2]);
    const before = navigation.current(),
      entry = location.current();
    await assert.rejects(navigation.navigate('/broken'), /missing chunk/);
    expect(leave).toBe(1);
    expect(navigation.current()).toBe(before);
    expect(location.current()).toEqual(entry);
  } finally {
    navigation.dispose();
    root.dispose();
  }
});
