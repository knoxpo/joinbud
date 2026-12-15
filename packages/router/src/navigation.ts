import { type Injector, type Resolution, runInInjectionContext, type Token } from '@joinbud/di';
import type { LocationEntry } from './location.js';
import type { RouteDefinition, RouteMatch, RouteMatcher, RouteTarget } from './model.js';
import type {
  ActiveRoute,
  ConfirmLeaveOptions,
  EntryContext,
  GuardDecision,
  LeaveConfirmation,
  LeaveDialogOpener,
  NavigateOptions,
  Navigation,
  NavigationOptions,
  NavigationResult,
  NavigationSnapshot,
  ResolvedData,
} from './policy.js';
import { type RouteTransfer, readRouteTransfer } from './transfer.js';
import { parseRouteUrl, RouteError, reject, serializeRouteUrl } from './url.js';

// Parsed arrays and data records can be freshly allocated by a codec.
function unchanged(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth > 32 || !a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const proto = Object.getPrototypeOf(a);
  if (
    proto !== Object.getPrototypeOf(b) ||
    !(proto === null || proto === Object.prototype || Array.isArray(a))
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) => Object.hasOwn(b, k) && unchanged(Reflect.get(a, k), Reflect.get(b, k), depth + 1),
    )
  );
}
const emptyData: ResolvedData = Object.freeze({});

/** Runtime identity for the application's leave-confirmation UI; the interface alone is not a DI key. */
export const LEAVE_CONFIRMATION: Token<LeaveConfirmation> = Object.freeze({
  name: 'LeaveConfirmation',
  multi: false,
});

/** Adapt a dialog opener to the cancellable leave-confirmation contract.
 * An already-aborted signal resolves false without opening. Otherwise the opened dialog is closed exactly once,
 * the abort listener is removed, and the promise settles once on Leave, Stay, dismissal, abort or supersession.
 * Leave only allows navigation to continue; the draft survives until the whole navigation commits.
 * @param open - Shows one dialog and returns a function closing only that dialog.
 * @returns A provider value for `LEAVE_CONFIRMATION`.
 */
export function createLeaveConfirmation(open: LeaveDialogOpener): LeaveConfirmation {
  return {
    confirm(options: ConfirmLeaveOptions) {
      const signal = options.abortSignal;
      if (signal.aborted) return Promise.resolve(false);
      return new Promise<boolean>((resolve, rejectPromise) => {
        let settled = false;
        let close: (() => void) | undefined;
        const settle = (allowed: boolean) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', abort);
          try {
            close?.();
            resolve(allowed && !signal.aborted);
          } catch (error) {
            rejectPromise(error);
          }
        };
        const abort = () => settle(false);
        signal.addEventListener('abort', abort, { once: true });
        try {
          const dispose = open(options, settle);
          if (!settled) close = dispose;
          else
            try {
              dispose();
            } catch (error) {
              // Already settled: report the cleanup failure instead of losing it in rejectPromise.
              queueMicrotask(() => {
                throw error;
              });
            }
        } catch (error) {
          settled = true;
          signal.removeEventListener('abort', abort);
          rejectPromise(error);
        }
      });
    },
  };
}
interface Owner {
  injector: Injector;
  parent?: Owner;
  leases: number;
  retired: boolean;
  disposed: boolean;
}
interface Prepared {
  owner: Owner;
  draft: Resolution;
}

class Halt {
  constructor(
    readonly status: 'denied' | 'cancelled' | 'superseded' | 'route-match-conflict' | 'redirect',
    readonly href?: string,
  ) {}
}

function guard(decision: GuardDecision) {
  if (decision === true) return;
  if (decision === false) throw new Halt('denied');
  if (decision && typeof decision.redirectTo === 'string')
    throw new Halt('redirect', serializeRouteUrl(parseRouteUrl(decision.redirectTo)));
  reject('invalid-guard-decision');
}
function readonlyMap<K, V>(items: Map<K, V>): ReadonlyMap<K, V> {
  const view: ReadonlyMap<K, V> = {
    size: items.size,
    has: (key) => items.has(key),
    get: (key) => items.get(key),
    keys: () => items.keys(),
    values: () => items.values(),
    entries: () => items.entries(),
    [Symbol.iterator]: () => items.entries(),
    forEach: (fn, scope) =>
      items.forEach((v, k) => {
        fn.call(scope, v, k, view);
      }),
  };
  return Object.freeze(view);
}

function retire(owner: Owner) {
  owner.retired = true;
  if (owner.leases || owner.disposed) return;
  owner.disposed = true;
  owner.injector.dispose();
}
function releaseOwner(owner: Owner) {
  if (--owner.leases) return;
  try {
    owner.injector.deactivate();
  } finally {
    if (owner.retired) retire(owner);
  }
}

/** Own one independent navigation state machine. Route tables may be shared across requests.
 * @typeParam Routes - Route declarations understood by the bound matcher.
 * @param matcher - Headless recognizer and typed URL builder.
 * @param options - Application/request injector and optional history adapter.
 * @returns The committed-state reader, navigation entry point and mount lifecycle.
 */
export function createNavigation<Routes extends readonly RouteDefinition[]>(
  matcher: RouteMatcher<Routes>,
  options: NavigationOptions,
): Navigation<Routes> {
  const listeners = new Set<() => void>();
  const ownersByFrame = new WeakMap<ActiveRoute, Owner>();
  // Hydrated frames carry only server-selected transfer data; their client resolvers never ran,
  // so ROUTE-21 reuse must not keep them past the first client navigation.
  const hydratedFrames = new WeakSet<ActiveRoute>();
  const location = options.location;
  let current: NavigationSnapshot<Routes> | undefined;
  let committedEntry: LocationEntry | undefined;
  let restoring: LocationEntry | undefined;
  let active: AbortController | undefined;
  let publishing = false;
  let disposed = false;
  let attempts = 0;
  function report(error: unknown) {
    // A cleanup failure has no caller. Throwing from a microtask is an uncaught
    // exception, which ends a server process after the response already went out.
    if (options.onHistoryError) options.onHistoryError(error);
    else if (typeof document !== 'undefined' && typeof reportError === 'function')
      reportError(error);
    else console.error(error);
  }
  function safe(action: () => void) {
    try {
      action();
    } catch (error) {
      report(error);
    }
  }
  function checkOpen() {
    if (disposed) reject('navigation-disposed');
  }

  async function navigate(
    target: string | RouteTarget<Routes>,
    settings: NavigateOptions = {},
    initial?: RouteTransfer,
  ): Promise<NavigationResult<Routes>> {
    attempts++;
    // Synchronous callbacks from committing user services cannot interrupt an atomic publication.
    if (publishing) await Promise.resolve();
    checkOpen();
    if (restoring && settings.history !== 'none') reject('history-recovery-pending');
    const previous = current;
    active?.abort(new Halt('superseded'));
    const controller = new AbortController();
    active = controller;
    const signal = controller.signal;
    const cancel = () => controller.abort(new Halt('cancelled'));
    settings.abortSignal?.addEventListener('abort', cancel, { once: true });
    options.generationSignal?.addEventListener('abort', cancel, { once: true });
    if (settings.abortSignal?.aborted || options.generationSignal?.aborted) cancel();
    const allocated = new Set<Owner>();
    const staged = new Map<string, Prepared>();
    const trails = new Map<string, Owner>();
    const selected = new Set<string>();
    let accepted = false;
    const check = () => signal.throwIfAborted();

    // Stop awaiting a stale callback even if it ignores AbortSignal. Late failures are observed.
    function wait<T>(result: T | Promise<T>): Promise<T> {
      const pending = Promise.resolve(result);
      return new Promise<T>((resolve, rejectPromise) => {
        const abort = () => rejectPromise(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        pending.then(
          (value) => {
            signal.removeEventListener('abort', abort);
            resolve(value);
          },
          (error) => {
            signal.removeEventListener('abort', abort);
            rejectPromise(error);
          },
        );
      });
    }
    function prepare(match: RouteMatch): Prepared {
      check();
      const existing = staged.get(match.instanceKey);
      if (existing) return existing;
      const committed = previous?.routes.get(match.instanceKey);
      let owner = committed && ownersByFrame.get(committed);
      if (!owner) {
        const parent = trails.get(JSON.stringify(match.trail.slice(0, -1)));
        if (match.trail.length > 1 && !parent) reject('unprepared-route-parent');
        owner = {
          injector: (parent?.injector ?? options.injector).createChild({
            providers: match.route.providers,
          }),
          parent,
          leases: 0,
          retired: false,
          disposed: false,
        };
        allocated.add(owner);
      }
      const pending = { owner, draft: owner.injector.beginResolution() };
      staged.set(match.instanceKey, pending);
      trails.set(JSON.stringify(match.trail), owner);
      return pending;
    }
    function context(
      match: RouteMatch,
      injector: Resolution,
      parentData: ResolvedData = emptyData,
      policyOwner?: RouteMatch,
    ): EntryContext {
      return Object.freeze({
        route: match,
        injector,
        abortSignal: signal,
        parentData,
        policyOwner,
      });
    }
    try {
      check();
      const href = typeof target === 'string' ? target : await wait(matcher.href(target, false));
      const plan = await wait(
        matcher.recognize(href, {
          async allow(match) {
            const pending = prepare(match);
            const stage = context(match, pending.draft);
            for (const fn of match.route.canMatch ?? []) {
              check();
              const decision = await wait(runInInjectionContext(pending.draft, () => fn(stage)));
              check();
              if (decision === false) return false;
              guard(decision);
            }
            return true;
          },
        }),
      );
      check();
      if (typeof target !== 'string' && !plan.matches.some((m) => m.route.id === target.routeId))
        reject('shadowed-route', target.routeId);
      const redirect = plan.matches.find((m) => m.route.redirectTo !== undefined)?.route.redirectTo;
      if (redirect !== undefined) guard({ redirectTo: redirect });
      for (const match of plan.matches) selected.add(match.instanceKey);
      const previousFrames = [...(previous?.routes.values() ?? [])];
      for (const frame of previousFrames
        .toReversed()
        .filter((f) => !selected.has(f.match.instanceKey))) {
        const stage = Object.freeze({
          current: frame.match,
          to: plan,
          injector: frame.injector,
          data: frame.data,
          abortSignal: signal,
        });
        for (const fn of frame.match.route.canDeactivate ?? []) {
          check();
          guard(await wait(runInInjectionContext(frame.injector, () => fn(stage))));
        }
      }

      // ROUTE-21: a retained instance whose path params and declared query values are unchanged
      // keeps its accepted checks and data. Same-URL navigation and `revalidate` rerun everything;
      // a changed ancestor makes every descendant rerun, since its data and context may differ.
      // A fragment-only change is not the same URL: anchors must not refetch.
      const sameUrl =
        previous !== undefined &&
        serializeRouteUrl(previous.plan.url) === serializeRouteUrl(plan.url);
      const reusable = new Map<string, ActiveRoute>();
      if (
        previous &&
        !initial &&
        !options.loadData &&
        options.environment !== 'server' &&
        !settings.expectedPlan &&
        settings.expectedGeneration === undefined &&
        settings.expectedRootId === undefined &&
        !(settings.revalidate ?? sameUrl)
      ) {
        const kept = new Set<string>();
        for (const match of plan.matches) {
          const frame = previous.routes.get(match.instanceKey);
          const parent = match.trail.length > 1 ? JSON.stringify(match.trail.slice(0, -1)) : '';
          if (
            frame &&
            !hydratedFrames.has(frame) &&
            frame.match.route === match.route &&
            (parent === '' || kept.has(parent)) &&
            unchanged(frame.match.params, match.params) &&
            unchanged(frame.match.queryParams, match.queryParams)
          ) {
            kept.add(JSON.stringify(match.trail));
            reusable.set(match.instanceKey, frame);
          }
        }
      }
      const byTrail = new Map<string, RouteMatch>();
      for (const match of plan.matches) {
        const pending = prepare(match);
        if (initial || reusable.has(match.instanceKey)) {
          byTrail.set(JSON.stringify(match.trail), match);
          continue;
        }
        if (match.route.requiresRouteData && !options.loadData)
          reject('missing-route-data-endpoint', match.route.id);
        if (options.environment === 'server' && match.route.entryEnvironment === 'client')
          reject('client-entry-requires-boundary', match.route.id);
        for (let depth = 1; depth < match.trail.length; depth++) {
          const ancestor = byTrail.get(JSON.stringify(match.trail.slice(0, depth)));
          if (!ancestor) reject('unprepared-route-parent');
          const policy = context(match, prepare(ancestor).draft, emptyData, ancestor);
          for (const fn of ancestor.route.canActivateChild ?? []) {
            check();
            guard(await wait(runInInjectionContext(prepare(ancestor).draft, () => fn(policy))));
          }
        }
        const stage = context(match, pending.draft);
        for (const fn of match.route.canActivate ?? []) {
          check();
          guard(await wait(runInInjectionContext(pending.draft, () => fn(stage))));
        }
        byTrail.set(JSON.stringify(match.trail), match);
      }
      check();
      if (
        settings.expectedPlan &&
        (plan.matches.length !== settings.expectedPlan.length ||
          plan.matches.some((m, i) => m.instanceKey !== settings.expectedPlan?.[i]))
      )
        throw new Halt('route-match-conflict');
      if (
        settings.expectedGeneration !== undefined &&
        settings.expectedGeneration !== options.generation
      )
        throw new Halt('route-match-conflict');
      if (settings.expectedRootId !== undefined && settings.expectedRootId !== plan.rootId)
        throw new Halt('route-match-conflict');
      let transfer = initial;
      if (!initial && options.loadData) {
        const response = await wait(options.loadData(plan, signal));
        check();
        if (response.status === 'denied' || response.status === 'route-match-conflict')
          throw new Halt(response.status);
        if (response.status === 'redirect') guard({ redirectTo: response.href });
        if (response.status !== 'data') reject('invalid-data-response');
        transfer = readRouteTransfer(response.transfer);
      }
      const sharedHref = serializeRouteUrl({ ...plan.url, fragment: null });
      if (
        transfer &&
        ((options.generation !== undefined && transfer.generation !== options.generation) ||
          transfer.href !== sharedHref ||
          transfer.rootId !== plan.rootId ||
          transfer.routes.length !== plan.matches.length ||
          transfer.routes.some((r, i) => r.instanceKey !== plan.matches[i].instanceKey))
      )
        throw new Halt('route-match-conflict');
      const portable = new Map(transfer?.routes.map((row) => [row.instanceKey, row.data]));
      const frames = new Map<string, ActiveRoute>();
      for (const match of plan.matches) {
        check();
        const pending = prepare(match);
        const kept = reusable.get(match.instanceKey);
        if (kept) {
          const frame = Object.freeze({
            component: kept.component,
            match,
            injector: pending.owner.injector,
            data: kept.data,
          });
          frames.set(match.instanceKey, frame);
          ownersByFrame.set(frame, pending.owner);
          continue;
        }
        const ancestor = byTrail.get(JSON.stringify(match.trail.slice(0, -1)));
        const parentData = ancestor && frames.get(ancestor.instanceKey)?.data;
        const stage = context(match, pending.draft, parentData);
        const data: Record<string, unknown> = Object.assign(
          Object.create(null),
          portable.get(match.instanceKey),
        );
        const resolvers = Object.entries(initial ? {} : (match.route.resolve ?? {}));
        for (const [key] of resolvers)
          if (Object.hasOwn(data, key)) reject('conflicting-data-key', key);
        const values = await wait(
          Promise.all(
            // A synchronous throw must become a rejection inside the array. Otherwise the
            // siblings already started are never awaited and reject unhandled on abort.
            resolvers.map(
              ([, fn]) =>
                new Promise((resolve) => {
                  resolve(runInInjectionContext(pending.draft, () => fn(stage)));
                }),
            ),
          ),
        );
        check();
        resolvers.forEach(([key], index) => {
          data[key] = values[index];
        });
        let component = previous?.routes.get(match.instanceKey)?.component ?? match.route.component;
        if (match.route.loadComponent && !component) {
          check();
          const module = await wait(match.route.loadComponent());
          check();
          component =
            module && typeof module === 'object' && 'default' in module ? module.default : module;
          if (!component) reject('missing-route-component', match.route.id);
        }
        const frame = Object.freeze({
          component,
          match,
          injector: pending.owner.injector,
          data: Object.freeze(data),
        });
        frames.set(match.instanceKey, frame);
        ownersByFrame.set(frame, pending.owner);
        if (initial) hydratedFrames.add(frame);
      }
      check();
      publishing = true;
      try {
        for (const key of selected) staged.get(key)?.draft.commit();
        const mode = settings.history ?? 'push';
        if (location && mode !== 'none') {
          if (mode === 'replace') location.replace(plan.href);
          else if (location.current().href !== plan.href) location.push(plan.href);
        }
        current = Object.freeze({ plan, routes: readonlyMap(frames) });
        accepted = true;
        for (const key of selected) {
          const stage = staged.get(key);
          if (stage) allocated.delete(stage.owner);
        }
        committedEntry = location?.current();
        for (const frame of previousFrames.toReversed()) {
          if (!selected.has(frame.match.instanceKey)) {
            const owner = ownersByFrame.get(frame);
            if (owner) safe(() => retire(owner));
          }
        }
        for (const fn of [...listeners]) safe(fn);
        return { status: 'committed', snapshot: current };
      } finally {
        publishing = false;
      }
    } catch (error) {
      if (error instanceof Halt) {
        if (error.status === 'redirect') return { status: 'redirect', href: error.href as string };
        return { status: error.status };
      }
      throw error;
    } finally {
      if (!accepted && !signal.aborted) cancel();
      if (active === controller) active = undefined;
      settings.abortSignal?.removeEventListener('abort', cancel);
      options.generationSignal?.removeEventListener('abort', cancel);
      for (const { draft } of [...staged.values()].reverse()) safe(() => draft.discard());
      for (const owner of [...allocated].reverse()) safe(() => retire(owner));
    }
  }

  function restore(observed: LocationEntry) {
    const last = committedEntry;
    if (
      !location ||
      !last ||
      location.current().href !== observed.href ||
      location.current().key !== observed.key
    )
      return;
    if (
      !last.key ||
      !observed.key ||
      last.index === null ||
      observed.index === null ||
      last.lineage !== observed.lineage ||
      last.index === observed.index
    ) {
      report(new RouteError('history-recovery-required', last.href));
      return;
    }
    restoring = last;
    try {
      location.go(last.index - observed.index);
    } catch (error) {
      restoring = undefined;
      report(error);
    }
  }
  const unlisten = location?.onPop((entry) => {
    if (restoring) {
      const expected = restoring;
      restoring = undefined;
      if (
        entry.key === expected.key &&
        entry.lineage === expected.lineage &&
        entry.href === expected.href
      )
        return;
    }
    void navigate(entry.href, { history: 'none' }).then(
      (out) => {
        if (out.status !== 'committed' && out.status !== 'superseded' && !disposed) restore(entry);
      },
      (error) => {
        if (!disposed) {
          restore(entry);
          report(error);
        }
      },
    );
  });

  return {
    current: () => current,
    async navigate(target, settings = {}) {
      const limit = settings.maxRedirects ?? 0;
      const seen = new Set<string>();
      let attempt = attempts + 1;
      let result = await navigate(target, settings);
      while (result.status === 'redirect' && limit > 0) {
        if (seen.has(result.href) || seen.size >= limit)
          return { status: 'redirect-loop', href: result.href };
        // A newer attempt owns navigation now; following would supersede it.
        if (attempt !== attempts || disposed) return { status: 'superseded' };
        seen.add(result.href);
        attempt = attempts + 1;
        // Expectations describe the original target's plan; the redirect target has its own.
        result = await navigate(result.href, {
          ...settings,
          expectedPlan: undefined,
          expectedRootId: undefined,
          expectedGeneration: undefined,
        });
      }
      return result;
    },
    async hydrate(input, generation, href) {
      checkOpen();
      if (current || active) reject('hydrate-only-initial');
      const transfer = readRouteTransfer(input);
      const url = parseRouteUrl(href);
      if (
        transfer.generation !== generation ||
        transfer.href !== serializeRouteUrl({ ...url, fragment: null })
      )
        return { status: 'route-match-conflict' };
      return navigate(serializeRouteUrl(url), { history: 'none' }, transfer);
    },
    subscribe(listener) {
      checkOpen();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    retain(instanceKey, snapshot = current) {
      checkOpen();
      const frame = snapshot?.routes.get(instanceKey);
      const owner = frame && ownersByFrame.get(frame);
      if (!owner || owner.disposed || owner.retired) reject('inactive-route-owner');
      const chain: Owner[] = [];
      for (let step: Owner | undefined = owner; step; step = step.parent) chain.unshift(step);
      const held: Owner[] = [];
      try {
        for (const entry of chain) {
          if (!entry.leases) entry.injector.activate();
          entry.leases++;
          held.push(entry);
        }
      } catch (error) {
        for (const entry of held.reverse()) safe(() => releaseOwner(entry));
        throw error;
      }
      return () => {
        for (const entry of held.splice(0).reverse()) safe(() => releaseOwner(entry));
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      active?.abort(new Halt('cancelled'));
      unlisten?.();
      listeners.clear();
      for (const frame of [...(current?.routes.values() ?? [])].reverse()) {
        const owner = ownersByFrame.get(frame);
        if (owner) safe(() => retire(owner));
      }
      current = undefined;
    },
  };
}
