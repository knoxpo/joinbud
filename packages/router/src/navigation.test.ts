import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createInjector, inject, onActivate, onDispose, service, token } from '@joinbud/di';
import {
  createLeaveConfirmation,
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type GuardDecision,
  LEAVE_CONFIRMATION,
  type LeaveGuard,
  type LocationEntry,
  RouteError,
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
      // ROUTE-21: only declared query values make a retained route refetch.
      query: {
        mode: {
          parse: (values: readonly string[]) => values[0] ?? null,
          serialize: (value: string | null) => (value === null ? [] : [value]),
        },
      },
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

test('A-60: leave checks of a three-level branch run child, parent, then root', async () => {
  const root = createInjector();
  const order: string[] = [];
  const leave =
    (name: string): LeaveGuard =>
    (ctx) => {
      order.push(`${name}:${ctx.current.route.id}`);
      return true;
    };
  const routes = defineRoutes([
    {
      id: 'top',
      path: 'w/:w',
      canDeactivate: [leave('root')],
      children: [
        {
          id: 'mid',
          path: 'i/:i',
          canDeactivate: [leave('parent')],
          children: [{ id: 'leaf', path: 'edit', canDeactivate: [leave('child')] }],
        },
      ],
    },
    { id: 'away', path: 'away' },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), { injector: root });
  expect((await nav.navigate('/w/1/i/2/edit')).status).toBe('committed');
  expect((await nav.navigate('/away')).status).toBe('committed');
  expect(order).toEqual(['child:leaf', 'parent:mid', 'root:top']);
  nav.dispose();
  root.dispose();
});

interface Dialog {
  readonly message: string;
  settle(allowed: boolean): void;
  closes: number;
}
function fakeDialogs() {
  const opened: Dialog[] = [];
  const confirmation = createLeaveConfirmation((options, settle) => {
    const dialog: Dialog = { message: options.message, settle, closes: 0 };
    opened.push(dialog);
    return () => {
      dialog.closes++;
    };
  });
  return { opened, confirmation };
}
function spySignal() {
  const controller = new AbortController();
  const live = new Set<unknown>();
  const { signal } = controller;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = ((
    type: string,
    fn: EventListener,
    options?: AddEventListenerOptions,
  ) => {
    live.add(fn);
    add(type, fn, options);
  }) as typeof signal.addEventListener;
  signal.removeEventListener = ((type: string, fn: EventListener) => {
    live.delete(fn);
    remove(type, fn);
  }) as typeof signal.removeEventListener;
  return { controller, signal, live };
}
test('A-61: leave confirmation settles once and removes its listener on every path', async () => {
  const { opened, confirmation } = fakeDialogs();
  // Leave, Stay and dismissal (the dialog reports false when closed without an answer).
  for (const [answer, expected] of [
    [true, true],
    [false, false],
    [false, false],
  ]) {
    const { signal, live } = spySignal();
    const result = confirmation.confirm({ message: 'm', abortSignal: signal });
    expect(live.size).toBe(1);
    const dialog = opened.at(-1);
    assert(dialog);
    dialog.settle(answer);
    dialog.settle(!answer);
    expect(await result).toBe(expected);
    expect(dialog.closes).toBe(1);
    expect(live.size).toBe(0);
  }
  const aborted = spySignal();
  const pending = confirmation.confirm({ message: 'm', abortSignal: aborted.signal });
  aborted.controller.abort();
  const dialog = opened.at(-1);
  assert(dialog);
  dialog.settle(true);
  expect(await pending).toBe(false);
  expect(dialog.closes).toBe(1);
  expect(aborted.live.size).toBe(0);
  const count = opened.length;
  expect(await confirmation.confirm({ message: 'm', abortSignal: aborted.signal })).toBe(false);
  expect(opened.length).toBe(count);
});
test('A-61: a dirty leave guard uses LEAVE_CONFIRMATION; Leave keeps the draft until commit', async () => {
  const { opened, confirmation } = fakeDialogs();
  const root = createInjector({
    providers: [{ provide: LEAVE_CONFIRMATION, useValue: confirmation }],
  });
  const draft = service(() => ({ text: '', dirty: false }), { name: 'draft', providedIn: null });
  let allowEntry = false;
  const routes = defineRoutes([
    {
      id: 'editor',
      path: 'invoice/:id',
      providers: [draft],
      canDeactivate: [
        async (ctx) => {
          if (ctx.abortSignal.aborted) return false;
          if (!ctx.injector.get(draft).dirty) return true;
          const allowed = await ctx.injector.get(LEAVE_CONFIRMATION).confirm({
            message: `Leave invoice ${ctx.current.params.id} with unsaved changes?`,
            abortSignal: ctx.abortSignal,
          });
          return !ctx.abortSignal.aborted && allowed;
        },
      ],
    },
    { id: 'other', path: 'other', canActivate: [() => allowEntry] },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), { injector: root });
  async function answer(settle: (d: Dialog) => void, abortSignal?: AbortSignal) {
    const out = nav.navigate('/other', { abortSignal });
    await tick();
    const dialog = opened.at(-1);
    assert(dialog);
    settle(dialog);
    return { out: await out, dialog };
  }
  await nav.navigate('/invoice/7');
  const before = nav.current();
  assert(before);
  const state = [...before.routes.values()][0].injector.get(draft);
  // A pristine form allows leaving without a dialog.
  allowEntry = false;
  expect((await nav.navigate('/other')).status).toBe('denied');
  expect(opened).toHaveLength(0);
  state.text = 'unsaved';
  state.dirty = true;
  // Stay and dismissal deny without discarding anything.
  for (const value of [false, false]) {
    const { out, dialog } = await answer((d) => d.settle(value));
    expect(out.status).toBe('denied');
    expect(dialog.message).toBe('Leave invoice 7 with unsaved changes?');
    expect(dialog.closes).toBe(1);
  }
  // Leave grants permission to continue; a later entry denial still preserves the draft.
  const leave = await answer((d) => d.settle(true));
  expect(leave.out.status).toBe('denied');
  expect(nav.current()).toBe(before);
  expect(state.text).toBe('unsaved');
  // Abort and supersession close only their own dialog and settle the operation.
  const abort = new AbortController();
  const cancelled = await answer(() => abort.abort(), abort.signal);
  expect(cancelled.out.status).toBe('cancelled');
  expect(cancelled.dialog.closes).toBe(1);
  const stale = nav.navigate('/other');
  await tick();
  const staleDialog = opened.at(-1);
  assert(staleDialog);
  const newer = nav.navigate('/other');
  expect((await stale).status).toBe('superseded');
  expect(staleDialog.closes).toBe(1);
  await tick();
  const newest = opened.at(-1);
  assert(newest && newest !== staleDialog);
  expect(newest.closes).toBe(0);
  allowEntry = true;
  newest.settle(true);
  expect((await newer).status).toBe('committed');
  expect(opened.every((d) => d.closes === 1)).toBe(true);
  nav.dispose();
  root.dispose();
});
test('A-62: one route resolves concurrently, deferred work stays out of data, timeouts keep the draft', async () => {
  const root = createInjector();
  const gates = [deferred<string>(), deferred<string>()];
  const started: string[] = [];
  let loads = 0;
  const deferredStats = service(
    () => {
      onActivate(() => {
        loads++;
      });
      return { ready: false };
    },
    { name: 'stats', providedIn: null },
  );
  const draft = service(() => ({ text: '' }), { name: 'draft', providedIn: null });
  const routes = defineRoutes([
    { id: 'edit', path: 'edit', providers: [draft] },
    {
      id: 'report',
      path: 'report',
      providers: [deferredStats],
      resolve: {
        a: (ctx) => {
          ctx.injector.get(deferredStats);
          started.push('a');
          return gates[0].promise;
        },
        b: () => {
          started.push('b');
          return gates[1].promise;
        },
      },
    },
    { id: 'hang', path: 'hang', resolve: { never: () => new Promise<never>(() => {}) } },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), { injector: root });
  await nav.navigate('/edit');
  const pending = nav.navigate('/report');
  await tick();
  expect(started).toEqual(['a', 'b']);
  gates[1].resolve('B');
  gates[0].resolve('A');
  const out = await pending;
  assert(out.status === 'committed');
  const frame = [...out.snapshot.routes.values()][0];
  expect(Object.keys(frame.data)).toEqual(['a', 'b']);
  expect(frame.data).toEqual({ a: 'A', b: 'B' });
  expect(loads).toBe(0);
  const release = nav.retain(frame.match.instanceKey);
  expect(loads).toBe(1);
  release();
  await nav.navigate('/edit');
  const current = nav.current();
  assert(current);
  const editor = [...current.routes.values()][0].injector.get(draft);
  editor.text = 'unsaved';
  const timed = await nav.navigate('/hang', { abortSignal: AbortSignal.timeout(5) });
  expect(timed.status).toBe('cancelled');
  expect(nav.current()).toBe(current);
  expect(editor.text).toBe('unsaved');
  nav.dispose();
  root.dispose();
});
test('A-65: sibling children keep the invoice scope; a new invoice id gets a new scope', async () => {
  const root = createInjector();
  const draft = service(() => ({ text: '' }), { name: 'invoice draft', providedIn: null });
  const routes = defineRoutes([
    {
      id: 'invoice',
      path: 'invoice/:id',
      providers: [draft],
      children: [
        { id: 'items', path: 'items' },
        { id: 'notes', path: 'notes' },
      ],
    },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), { injector: root });
  const frames = () => [...(nav.current()?.routes.values() ?? [])];
  await nav.navigate('/invoice/1/items');
  const [first] = frames();
  first.injector.get(draft).text = 'unsaved';
  await nav.navigate('/invoice/1/notes');
  expect(frames()[0].injector).toBe(first.injector);
  expect(frames()[0].injector.get(draft).text).toBe('unsaved');
  expect(frames()[1].match.route.id).toBe('notes');
  await nav.navigate('/invoice/2/notes');
  expect(frames()[0].injector).not.toBe(first.injector);
  expect(frames()[0].match.instanceKey).not.toBe(first.match.instanceKey);
  expect(frames()[0].injector.get(draft).text).toBe('');
  nav.dispose();
  root.dispose();
});
test('A-77: 1,000 rapid navigations into never-settling guards stay bounded and abort each attempt', async () => {
  const root = createInjector();
  let live = 0;
  let peak = 0;
  const signals: AbortSignal[] = [];
  let entered = deferred<void>();
  const scoped = service(
    () => {
      peak = Math.max(peak, ++live);
      onDispose(() => {
        live--;
      });
      return true;
    },
    { name: 'attempt', providedIn: null },
  );
  const routes = defineRoutes([
    { id: 'home', path: '' },
    {
      id: 'slow',
      path: 'slow/:n',
      providers: [scoped],
      canActivate: [
        (ctx) => {
          ctx.injector.get(scoped);
          signals.push(ctx.abortSignal);
          entered.resolve();
          return new Promise<boolean>(() => {});
        },
      ],
    },
  ]);
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), { injector: root });
  await nav.navigate('/');
  const results: Promise<{ status: string }>[] = [];
  for (let n = 0; n < 1000; n++) {
    entered = deferred<void>();
    results.push(nav.navigate(`/slow/${n}`));
    await entered.promise;
  }
  expect(peak).toBeLessThanOrEqual(2);
  nav.dispose();
  const settled = await Promise.all(results);
  expect(settled.slice(0, -1).every((r) => r.status === 'superseded')).toBe(true);
  expect(settled.at(-1)?.status).toBe('cancelled');
  expect(signals).toHaveLength(1000);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  expect(live).toBe(0);
  root.dispose();
});
test('A-78: redirect cycles settle as a bounded redirect-loop and same-URL navigation revalidates', async () => {
  const root = createInjector();
  const visits: string[] = [];
  let checks = 0;
  let resolves = 0;
  let leaves = 0;
  const routes = defineRoutes([
    {
      id: 'a',
      path: 'a',
      canActivate: [
        () => {
          visits.push('a');
          return { redirectTo: '/b' };
        },
      ],
    },
    {
      id: 'b',
      path: 'b',
      canActivate: [
        () => {
          visits.push('b');
          return { redirectTo: '/a' };
        },
      ],
    },
    { id: 'c', path: 'c', canActivate: [() => ({ redirectTo: '/home' })] },
    {
      id: 'home',
      path: 'home',
      canActivate: [() => ++checks > 0],
      canDeactivate: [() => ++leaves > 0],
      resolve: { n: () => ++resolves },
    },
  ]);
  const loc = createMemoryLocation('/home');
  const nav = createNavigation(createRouteMatcher(routes, { rootId: 'r' }), {
    injector: root,
    location: loc,
  });
  await nav.navigate('/home');
  const home = nav.current();
  assert(home);
  // Without a declared bound the first redirect is returned to the caller.
  expect(await nav.navigate('/a')).toEqual({ status: 'redirect', href: '/b' });
  visits.length = 0;
  expect(await nav.navigate('/a', { maxRedirects: 10 })).toEqual({
    status: 'redirect-loop',
    href: '/b',
  });
  expect(visits).toEqual(['a', 'b', 'a']);
  expect(await nav.navigate('/a', { maxRedirects: 1 })).toEqual({
    status: 'redirect-loop',
    href: '/a',
  });
  expect(nav.current()).toBe(home);
  expect(loc.current().href).toBe('/home');
  const matcher = createRouteMatcher(routes, { rootId: 'r' });
  const planC = (await matcher.recognize('/c')).matches.map((m) => m.instanceKey);
  // The expected plan belongs to the requested URL and is not reapplied to the redirect target.
  const followed = await nav.navigate('/c', { maxRedirects: 1, expectedPlan: planC });
  expect(followed.status).toBe('committed');
  const before = nav.current();
  assert(before);
  // Same-URL navigation: reuse the owner, skip leave checks, rerun entry checks and resolvers.
  const index = loc.current().index;
  const left = leaves;
  const again = await nav.navigate('/home');
  assert(again.status === 'committed');
  const [frame] = [...again.snapshot.routes.values()];
  expect(frame.injector).toBe([...before.routes.values()][0].injector);
  expect(frame.data.n).toBe(3);
  expect(checks).toBe(3);
  expect(leaves).toBe(left);
  expect(loc.current().index).toBe(index);
  nav.dispose();
  root.dispose();
});

test('ROUTE-21: retained routes keep checks and data when only an unknown key or a sibling changes', async () => {
  const root = createInjector();
  const calls: string[] = [];
  const routes = defineRoutes([
    {
      id: 'order',
      path: 'orders/:id',
      canActivate: [
        () => {
          calls.push('guard');
          return true;
        },
      ],
      resolve: {
        order: () => {
          calls.push('resolve');
          return 'loaded';
        },
      },
      children: [
        { id: 'order.view', path: '' },
        { id: 'notes', path: 'notes', outlet: 'side' },
      ],
    },
  ]);
  const matcher = createRouteMatcher(routes, { rootId: 'r' });
  const nav = createNavigation(matcher, { injector: root });
  await nav.navigate('/orders/1');
  expect(calls).toEqual(['guard', 'resolve']);
  const opened = await matcher.href({ routeId: 'notes', params: { id: '1' } });
  await nav.navigate(opened);
  await nav.navigate('/orders/1?utm=x');
  expect(calls).toEqual(['guard', 'resolve']);
  await nav.navigate('/orders/2');
  expect(calls).toEqual(['guard', 'resolve', 'guard', 'resolve']);
  await nav.navigate('/orders/2', { history: 'replace' });
  expect(calls.length).toBe(6);
  await nav.navigate('/orders/2?utm=y', { revalidate: true });
  expect(calls.length).toBe(8);
  nav.dispose();
  root.dispose();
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

/** Collect every console channel while `run` executes. */
async function captureConsole<T>(run: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const methods = ['error', 'warn', 'log', 'info', 'debug'] as const;
  const saved = methods.map((name) => console[name]);
  for (const name of methods)
    console[name] = (...args: unknown[]) => {
      lines.push(
        args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(' '),
      );
    };
  try {
    return { result: await run(), lines };
  } finally {
    methods.forEach((name, i) => {
      console[name] = saved[i];
    });
  }
}

test('A-75: resolver, form-field and session values never enter framework route errors or diagnostics', async () => {
  // Scope: errors the framework creates (RouteError codes/details, navigation results, history
  // diagnostics). A message an application resolver or guard writes is its own; the framework must
  // pass that exact object through and add no value to it.
  const SESSION = 'session-secret-4f1c';
  const FIELD = 'field-secret-9b2e';
  const RESOLVED = 'resolver-secret-c7d0';
  const secrets = [SESSION, FIELD, RESOLVED];
  const text = (value: unknown) =>
    value instanceof Error
      ? [value.name, value.message, value.stack, String((value as { cause?: unknown }).cause ?? '')]
          .concat(JSON.stringify(value))
          .join('\n')
      : typeof value === 'string'
        ? value
        : JSON.stringify(value);
  const assertClean = (value: unknown) => {
    for (const secret of secrets) expect(text(value)).not.toContain(secret);
  };

  const session = token<string>('session id from a cookie');
  const draft = service(() => ({ email: '', dirty: false }), { name: 'draft', providedIn: null });
  const appError = new Error('account lookup failed');
  let leave: 'deny' | 'invalid' | 'offsite' | 'malformed' | 'allow' = 'deny';
  const root = createInjector({ providers: [{ provide: session, useValue: SESSION }] });
  const location = createMemoryLocation('/');
  const reported: unknown[] = [];
  const matcher = createRouteMatcher(
    defineRoutes([
      { id: 'home', path: '' },
      {
        id: 'editor',
        path: 'edit/:id',
        providers: [draft],
        resolve: { account: (ctx) => ({ sid: ctx.injector.get(session), name: RESOLVED }) },
        canDeactivate: [
          (ctx) => {
            const { email } = ctx.injector.get(draft);
            const sid = ctx.injector.get(session);
            if (leave === 'deny') return false;
            if (leave === 'invalid')
              return { redirectTo: 7, email, sid, data: ctx.data } as unknown as GuardDecision;
            if (leave === 'offsite')
              return { redirectTo: `https://evil.test/?s=${sid}&e=${email}` };
            if (leave === 'malformed') return { redirectTo: `/home?e=${email} ${sid}` };
            return true;
          },
        ],
      },
      {
        id: 'failing',
        path: 'failing',
        resolve: {
          account: async (ctx) => {
            // The resolver sees the session; its rejection reason is application-authored.
            ctx.injector.get(session);
            throw appError;
          },
        },
      },
    ]),
    { rootId: 'a75' },
  );
  const navigation = createNavigation(matcher, {
    injector: root,
    location,
    onHistoryError: (error) => reported.push(error),
  });
  const failures: unknown[] = [];
  const { lines } = await captureConsole(async () => {
    expect((await navigation.navigate('/edit/7')).status).toBe('committed');
    const frame = [...(navigation.current()?.routes.values() ?? [])][0];
    expect(frame.data.account).toEqual({ sid: SESSION, name: RESOLVED });
    const form = frame.injector.get(draft);
    form.email = FIELD;
    form.dirty = true;

    // A denied leave with a dirty draft reports only a status.
    const denied = await navigation.navigate('/failing');
    expect(denied).toEqual({ status: 'denied' });
    assertClean(denied);

    // Malformed guard decisions built from the draft, session and resolved data fail by code.
    for (const [mode, code] of [
      ['invalid', 'invalid-guard-decision'],
      ['offsite', 'root-relative-required'],
      ['malformed', 'invalid-character'],
    ] as const) {
      leave = mode;
      const error = await navigation.navigate('/failing').then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(RouteError);
      expect((error as RouteError).code).toBe(code);
      failures.push(error);
    }

    // A rejected resolver reaches the caller as the same object with its own message.
    leave = 'allow';
    const rejected = await navigation.navigate('/failing').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(rejected).toBe(appError);
    expect(appError.message).toBe('account lookup failed');
    expect(Object.keys(appError)).toEqual([]);
    expect(navigation.current()?.plan.href).toBe('/edit/7');
    expect(form.email).toBe(FIELD);

    // A rejected data endpoint payload carrying the values fails by code only.
    const remote = createNavigation(matcher, {
      injector: root,
      loadData: async (plan) =>
        ({
          status: 'data',
          transfer: {
            protocol: 1,
            generation: 'g',
            rootId: 'a75',
            href: plan.href,
            routes: plan.matches.map((m) => ({
              instanceKey: m.instanceKey,
              data: { sid: SESSION, email: FIELD, name: RESOLVED, at: new Date() },
            })),
          },
        }) as never,
    });
    const odd = createNavigation(matcher, {
      injector: root,
      loadData: async () => ({ status: 'leak', sid: SESSION, email: FIELD }) as never,
    });
    try {
      for (const [nav, code] of [
        [remote, 'invalid-transfer'],
        [odd, 'invalid-data-response'],
      ] as const) {
        const error = await nav.navigate('/edit/7').then(
          () => undefined,
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(RouteError);
        expect((error as RouteError).code).toBe(code);
        failures.push(error);
      }
    } finally {
      remote.dispose();
      odd.dispose();
    }

    // A history pop into the failing route restores the entry and reports the app error as-is.
    location.push('/failing');
    location.go(-1);
    await tick();
    location.go(1);
    for (let i = 0; i < 5 && !reported.includes(appError); i++) await tick();
  });
  try {
    for (const error of failures) assertClean(error);
    for (const error of reported) {
      if (error !== appError) assertClean(error);
    }
    expect(reported).toContain(appError);
    for (const line of lines) assertClean(line);
  } finally {
    navigation.dispose();
    root.dispose();
  }
});
