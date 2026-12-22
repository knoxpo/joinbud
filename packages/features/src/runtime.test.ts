import { describe, expect, test } from 'bun:test';
import { hydrateFeatures } from './hydration.js';
import { configured, createFeatures, defineFeatures, type FeatureScope } from './index.js';
import { choosePreference, listLabs, mergePreferences, prunePreferences } from './labs.js';
import { activateFeature, featureModule, trackExposure } from './orchestration.js';
import {
  type ConfigurationProvider,
  type ConnectionOptions,
  connect,
  httpProvider,
} from './providers.js';

const definitions = defineFeatures({
  home: {
    kind: 'variant',
    variants: ['classic', 'modern', 'unavailable'],
    default: 'classic',
    safeDefault: 'classic',
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference', tenant: 'restrict' },
    labs: { label: 'Home', optInVariant: 'modern', optOutVariant: 'classic', channels: ['beta'] },
  },
  chat: { kind: 'boolean', default: false, safeDefault: false },
  old: {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference' },
    labs: { label: 'Old', graduated: true },
  },
  hidden: {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    authority: { user: 'eligible-preference' },
    labs: { label: 'Secret' },
  },
});
const config = (revision: number, features: object = {}, extra: object = {}) => ({
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  revision,
  features,
  ...extra,
});
const create = (initial?: object) =>
  createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: initial,
  });
const context = { environment: 'production', nowMs: 0, channel: 'beta' };
const home = (value: string) => ({ home: { assign: value } });
const killed = { home: { killSwitch: true } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const settle = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

describe('A-06: feature modules', () => {
  const load = (calls: string[], name: string) => () => {
    calls.push(name);
    return Promise.resolve(`${name} module`);
  };
  const bind = (scope: FeatureScope<typeof definitions.features>, calls: string[]) =>
    featureModule(scope, 'home', {
      variants: {
        classic: load(calls, 'classic'),
        modern: load(calls, 'modern'),
        unavailable: load(calls, 'variant called unavailable'),
      },
      unavailable: load(calls, 'denied'),
    });

  test('only the selected loader runs, once for concurrent loads', async () => {
    const calls: string[] = [];
    const module = bind(create(config(1, home('modern'))).scope(context), calls);
    const [a, b] = await Promise.all([module.load(), module.load()]);
    expect([a.implementation, b.name, calls]).toEqual(['modern module', 'modern', ['modern']]);
  });
  test('a denied feature loads its fallback and never an implementation', async () => {
    const calls: string[] = [];
    const engine = create(config(1, killed));
    const module = bind(engine.scope(context), calls);
    expect((await module.load()).implementation).toBe('denied module');
    engine.apply(config(2, home('unavailable')));
    expect((await module.load()).implementation).toBe('variant called unavailable module');
    expect(calls).toEqual(['denied', 'variant called unavailable']);
    const chat = featureModule(engine.scope(context), 'chat', {
      variants: { on: () => 1, off: () => 0 },
    });
    engine.apply(config(3, { chat: { killSwitch: true } }));
    expect((await chat.load()).implementation).toBeUndefined();
  });
  test('a slow load that is no longer selected does not win', async () => {
    const engine = create(config(1, home('modern')));
    const slow = deferred<string>();
    const module = featureModule(engine.scope(context), 'home', {
      variants: { classic: () => 'classic', modern: () => slow.promise, unavailable: undefined },
    });
    const loading = module.load();
    engine.apply(config(2, home('classic')));
    slow.resolve('modern');
    expect((await loading).implementation).toBe('classic');
  });
  test('failures use the explicit fallback, or reach the caller, and can be retried', async () => {
    const scope = create(config(1, home('modern'))).scope(context);
    let broken = true;
    const variants = {
      classic: () => 'classic',
      modern: () => {
        if (broken) throw new Error('offline');
        return 'modern';
      },
      unavailable: undefined,
    };
    const strict = featureModule(scope, 'home', { variants });
    await expect(strict.load()).rejects.toThrow('offline');
    const lenient = featureModule(scope, 'home', { variants, failed: () => 'safe' });
    expect(await lenient.load()).toMatchObject({ implementation: 'safe', name: 'modern' });
    broken = false;
    expect((await strict.load()).implementation).toBe('modern');
    const excluded = create(config(1, home('unavailable'))).scope(context);
    await expect(featureModule(excluded, 'home', { variants }).load()).rejects.toMatchObject({
      code: 'load-failed',
    });
  });
});

describe('module selection', () => {
  const scopeOf = (value: string) => {
    const engine = create(config(1, home(value)));
    return { engine, scope: engine.scope(context) };
  };
  test('a load that hangs does not block the next selection', async () => {
    const { engine, scope } = scopeOf('modern');
    const module = featureModule(scope, 'home', {
      variants: {
        classic: () => 'classic',
        modern: () => new Promise<string>(() => {}),
        unavailable: undefined,
      },
    });
    const loading = module.load();
    await settle();
    engine.apply(config(2, home('classic')));
    expect((await loading).implementation).toBe('classic');
  });
  test('the failure fallback is not loaded for a selection that has passed', async () => {
    const { engine, scope } = scopeOf('modern');
    const slow = deferred<string>();
    let fallbacks = 0;
    const module = featureModule(scope, 'home', {
      variants: { classic: () => 'classic', modern: () => slow.promise, unavailable: undefined },
      failed: () => ++fallbacks,
    });
    const loading = module.load();
    await settle();
    engine.apply(config(2, home('classic')));
    slow.reject(new Error('offline'));
    expect((await loading).implementation).toBe('classic');
    await settle();
    expect(fallbacks).toBe(0);
  });
  test('a result for a passed selection is dropped even before the change is announced', async () => {
    const { engine, scope } = scopeOf('modern');
    // Deliveries are queued, so a loader can finish before listeners hear of a change.
    const silent = { ...scope, subscribe: () => () => {} };
    const module = featureModule(silent, 'home', {
      variants: {
        classic: () => 'classic',
        modern: () => {
          engine.apply(config(2, home('classic')));
          return 'modern';
        },
        unavailable: undefined,
      },
    });
    expect(await module.load()).toMatchObject({ name: 'classic', implementation: 'classic' });
  });
  test('a load rejects when the scope is disposed before it ends', async () => {
    const { scope } = scopeOf('modern');
    const slow = deferred<string>();
    const module = featureModule(scope, 'home', {
      variants: { classic: () => 'classic', modern: () => slow.promise, unavailable: undefined },
    });
    const loading = module.load();
    await settle();
    scope.dispose();
    slow.resolve('modern');
    expect(loading).rejects.toThrow('disposed');
  });
  test('a load rejects when hydrated features are disposed before it ends', async () => {
    const hydrated = hydrateFeatures(
      definitions,
      {
        format: 'joinbud-features-projection',
        schemaVersion: 1,
        manifestId: 'default',
        environment: 'production',
        revision: 1,
        nowMs: 0,
        decisions: { old: { value: true, status: 'resolved' } },
      },
      { environment: 'production' },
    );
    const slow = deferred<string>();
    const module = featureModule(hydrated, 'old', {
      variants: { on: () => slow.promise, off: () => 'off' },
    });
    const loading = module.load();
    await settle();
    hydrated.dispose();
    slow.resolve('on');
    await expect(loading).rejects.toThrow('disposed');
    expect(hydrated.getSnapshot('old').value).toBe(true);
  });
  test('types: a loader that the build may leave out keeps its type', async () => {
    const { scope } = scopeOf('modern');
    const included = Math.random() < 2;
    const module = featureModule(scope, 'home', {
      variants: {
        classic: () => ({ classic: 1 }),
        modern: included ? () => ({ modern: 2 }) : undefined,
        unavailable: undefined,
      },
    });
    const { implementation } = await module.load();
    const n: number | undefined =
      implementation && 'modern' in implementation ? implementation.modern : undefined;
    expect(n).toBe(2);
  });
  test('types: implementations may differ, and names are checked', async () => {
    const { scope } = scopeOf('modern');
    const module = featureModule(scope, 'home', {
      variants: {
        classic: () => Promise.resolve({ n: 1, old: true }),
        modern: () => Promise.resolve({ n: 2, extra: 'x' }),
        unavailable: undefined,
      },
    });
    const n: number | undefined = (await module.load()).implementation?.n;
    expect(n).toBe(2);
    const wrong = () => [
      // @ts-expect-error a variant is missing
      featureModule(scope, 'home', { variants: { classic: () => 1 } }),
      // @ts-expect-error there is no such implementation
      featureModule(scope, 'chat', { variants: { on: () => 1, off: () => 2, other: () => 3 } }),
    ];
    expect(wrong).toBeFunction();
  });
});

describe('activation', () => {
  function setup(first: object, options: { switch?: 'manual'; fail?: string } = {}) {
    const engine = create(config(1, first));
    const log: string[] = [];
    const errors: unknown[] = [];
    const slow = deferred<string>();
    const step = (name: string) => (instance: string) => {
      log.push(`${name} ${instance}`);
      if (options.fail === `${name} ${instance}`) throw new Error(options.fail);
    };
    const activation = activateFeature(
      featureModule(engine.scope(context), 'home', {
        variants: {
          classic: () => 'classic',
          modern: () => 'modern',
          unavailable: () => slow.promise,
        },
      }),
      {
        prepare: ({ implementation }) => {
          step('prepare')(implementation as string);
          return implementation as string;
        },
        activate: step('activate'),
        deactivate: step('deactivate'),
        dispose: step('dispose'),
      },
      { switch: options.switch, onError: (error) => errors.push(error) },
    );
    return { engine, log, errors, slow, activation };
  }
  test('a replacement is prepared before the old instance goes', async () => {
    const { engine, log, activation } = setup(home('classic'));
    await activation.apply();
    engine.apply(config(2, home('modern')));
    await settle();
    expect(activation.current).toBe('modern');
    await activation.dispose();
    expect(log).toEqual([
      'prepare classic',
      'activate classic',
      'prepare modern',
      'deactivate classic',
      'dispose classic',
      'activate modern',
      'deactivate modern',
      'dispose modern',
    ]);
  });
  test('a denial takes effect at once, even while another module hangs', async () => {
    const { engine, log, activation, slow } = setup(home('classic'));
    await activation.apply();
    engine.apply(config(2, home('unavailable')));
    await settle();
    expect(activation.current).toBe('classic');
    engine.apply(config(3, killed));
    expect(activation.current).toBeUndefined();
    await settle();
    expect(log.slice(2)).toEqual(['deactivate classic', 'dispose classic']);
    slow.resolve('late');
    await settle();
    expect(log).toHaveLength(4);
  });
  test('manual switching waits for apply, except for a denial', async () => {
    const { engine, activation } = setup(home('classic'), { switch: 'manual' });
    await activation.apply();
    engine.apply(config(2, home('modern')));
    await settle();
    expect(activation.current).toBe('classic');
    await activation.apply();
    expect(activation.current).toBe('modern');
    engine.apply(config(3, killed));
    await settle();
    expect(activation.current).toBeUndefined();
  });
  test('a failed preparation keeps the old instance, a failed activation leaves none', async () => {
    const preparing = setup(home('classic'), { fail: 'prepare modern' });
    await preparing.activation.apply();
    preparing.engine.apply(config(2, home('modern')));
    await settle();
    expect(preparing.errors).toHaveLength(1);
    expect(preparing.activation.current).toBe('classic');
    const activating = setup(home('classic'), { fail: 'activate modern' });
    await activating.activation.apply();
    activating.engine.apply(config(2, home('modern')));
    await settle();
    expect(activating.errors).toHaveLength(1);
    expect(activating.activation.current).toBeUndefined();
    expect(activating.log.filter((entry) => entry === 'dispose modern')).toHaveLength(1);
  });
  for (const mode of ['immediate', 'manual'] as const)
    test(`a denial during activation takes effect when activation ends (${mode})`, async () => {
      const engine = create(config(1, home('classic')));
      const gate = deferred<void>();
      const log: string[] = [];
      const activation = activateFeature(
        featureModule(engine.scope(context), 'home', {
          variants: { classic: () => 'classic', modern: () => 'modern', unavailable: undefined },
          unavailable: () => {
            log.push('load fallback');
            return new Promise<string>(() => {});
          },
        }),
        {
          prepare: ({ name }) => name,
          activate: () => gate.promise,
          deactivate: async () => {
            await settle();
            log.push('deactivated');
          },
        },
        { switch: mode, onError: (error) => log.push(String(error)) },
      );
      void activation.apply();
      await settle();
      engine.apply(config(2, killed));
      gate.resolve();
      await settle();
      await settle();
      await settle();
      expect(activation.current).toBeUndefined();
      expect(log).toEqual(['deactivated', 'load fallback']);
    });
  test('apply looks again after releasing a denied instance', async () => {
    const engine = create(config(1, home('classic')));
    const gate = deferred<void>();
    const activation = activateFeature(
      featureModule(engine.scope(context), 'home', {
        variants: { classic: () => 'classic', modern: () => 'modern', unavailable: undefined },
      }),
      { prepare: ({ name }) => name, deactivate: () => gate.promise },
      { switch: 'manual', onError: () => {} },
    );
    await activation.apply();
    engine.apply(config(2, killed));
    const applying = activation.apply();
    await settle();
    engine.apply(config(3, home('modern')));
    gate.resolve();
    await applying;
    expect(activation.current).toBe('modern');
  });
  test('disposal while a module loads leaves nothing active', async () => {
    const { log, activation, slow } = setup(home('unavailable'));
    const applying = activation.apply();
    await settle();
    await activation.dispose();
    slow.resolve('late');
    await applying;
    expect([activation.current, log]).toEqual([undefined, []]);
  });
});

test('exposures are reported once per decision, and never for a denial', () => {
  const engine = create(config(1, home('modern')));
  const seen: unknown[] = [];
  const expose = trackExposure(engine.scope({ ...context, subjectId: 'u-1' }), (e) => seen.push(e));
  expose('home');
  expose('home');
  engine.apply(config(2, killed));
  expose('home');
  engine.apply(config(3, home('classic')));
  expose('home');
  expect(seen).toEqual([
    { key: 'home', value: 'modern', reason: 'environment', revision: 1 },
    { key: 'home', value: 'classic', reason: 'environment', revision: 3 },
  ]);
});

test('an exposure names the rule in force, and equal ones are reported once', () => {
  const rule = (id: string, value: string) => ({ home: { ruleAssignments: [{ id, value }] } });
  const engine = create(config(1, rule('r1', 'modern')));
  const scope = engine.scope(context);
  scope.getSnapshot('home');
  engine.apply(config(2, rule('r2', 'modern')));
  const seen: unknown[] = [];
  const expose = trackExposure(scope, ({ ruleId, revision }) => seen.push([ruleId, revision]));
  expose('home');
  engine.apply(config(3, rule('r3', 'modern')));
  expose('home');
  engine.apply(config(4, rule('r2', 'modern')));
  expose('home');
  expect(seen).toEqual([
    ['r2', 2],
    ['r3', 3],
  ]);
});

describe('Labs', () => {
  test('lists what the user may try, and suppressed choices as unavailable', () => {
    const engine = create(config(1));
    const scope = engine.scope(context, {
      preferences: { home: 'modern', hidden: true, old: true },
    });
    expect(listLabs(scope)).toMatchObject([
      { key: 'home', active: true, editable: true, preference: 'modern', optIn: 'modern' },
    ]);
    engine.apply(config(2, killed));
    expect(listLabs(scope)).toMatchObject([
      { key: 'home', active: false, preference: 'modern', decision: { available: false } },
    ]);
    const stable = { ...context, channel: 'stable' };
    expect(listLabs(engine.scope(stable))).toEqual([]);
    const kept = engine.scope(stable, { preferences: { home: 'modern' } });
    expect(listLabs(kept)).toMatchObject([{ key: 'home', editable: false }]);
  });
  test('merging keeps the account and drops what can never apply', () => {
    const { manifest } = create();
    expect(
      prunePreferences(manifest, { home: 'gone', old: true, chat: true, hidden: true }),
    ).toEqual({ hidden: true });
    expect(
      mergePreferences(manifest, { home: 'modern', hidden: true }, { home: 'classic' }),
    ).toEqual({ home: 'classic', hidden: true });
  });
  test('a choice that cannot be stored is taken back, and saves do not overlap', async () => {
    const scope = create(config(1)).scope(context);
    const saves: unknown[] = [];
    const first = deferred<void>();
    const one = choosePreference(scope, 'home', 'modern', (preferences) => {
      saves.push(preferences);
      return first.promise;
    });
    const two = choosePreference(scope, 'hidden', true, async (preferences) => {
      saves.push(preferences);
    });
    expect(scope.variant('home')).toBe('modern');
    await settle();
    expect(saves).toHaveLength(1);
    first.reject(new Error('offline'));
    await expect(one).rejects.toThrow('offline');
    expect(await two).toMatchObject({ ok: true });
    expect([scope.variant('home'), saves[1]]).toEqual(['classic', { hidden: true }]);
    expect(await choosePreference(scope, 'chat', true, async () => {})).toMatchObject({
      ok: false,
    });
  });
});

describe('Labs: overlapping saves', () => {
  const start = (preferences: { [key: string]: boolean | string } = {}, features: object = {}) => {
    const engine = create(config(1, features));
    const scope = engine.scope(context, { preferences });
    const gates: ReturnType<typeof deferred<void>>[] = [];
    let stored: object = preferences;
    const save = (next: object) => {
      const gate = deferred<void>();
      gates.push(gate);
      return gate.promise.then(() => {
        stored = next;
      });
    };
    const finish = async (i: number, error?: Error) => {
      await settle();
      if (error) gates[i].reject(error);
      else gates[i].resolve();
      await settle();
    };
    const choose = (key: string, value: boolean | string | undefined) =>
      choosePreference(scope, key, value, save).then(
        ({ ok }) => ok,
        (error: Error) => error.message,
      );
    return { engine, scope, finish, choose, stored: () => stored };
  };
  const offline = new Error('offline');

  test('two failures in a row return to what was stored', async () => {
    const run = start();
    const results = [run.choose('hidden', true), run.choose('hidden', false)];
    await run.finish(0, offline);
    await run.finish(1, offline);
    expect(await Promise.all(results)).toEqual(['offline', 'offline']);
    expect([run.scope.preferences, run.stored()]).toEqual([{}, {}]);
  });
  test('the same choice again survives the failure of the first', async () => {
    const run = start();
    const results = [run.choose('hidden', true), run.choose('hidden', true)];
    await run.finish(0, offline);
    await run.finish(1);
    expect(await Promise.all(results)).toEqual(['offline', true]);
    expect([run.scope.preferences, run.stored()]).toEqual([{ hidden: true }, { hidden: true }]);
  });
  test('a save contains no choice whose own save is still to come', async () => {
    const run = start();
    const results = [run.choose('home', 'modern'), run.choose('hidden', true)];
    await run.finish(0);
    await run.finish(1, offline);
    expect(await Promise.all(results)).toEqual([true, 'offline']);
    expect([run.scope.preferences, run.stored()]).toEqual([{ home: 'modern' }, { home: 'modern' }]);
  });
  test('a suppressed choice comes back when clearing it cannot be stored', async () => {
    const run = start({ home: 'modern' }, killed);
    const result = run.choose('home', undefined);
    await run.finish(0, offline);
    expect(await result).toBe('offline');
    run.engine.apply(config(2));
    expect(run.scope.variant('home')).toBe('modern');
  });
  test('preferences the host replaces during a save are neither overwritten nor undone', async () => {
    const run = start({ hidden: true });
    const results = [run.choose('hidden', false), run.choose('home', 'modern')];
    await settle();
    // Another user signs in. The first save has started, the second has not.
    run.scope.updateContext({ ...context, subjectId: 'bob' });
    run.scope.replacePreferences({ home: 'classic' });
    const later = run.choose('hidden', true);
    await run.finish(0, offline);
    await run.finish(1);
    expect(await Promise.all(results)).toEqual(['offline', expect.stringContaining('replaced')]);
    expect(await later).toBe(true);
    const bob = { home: 'classic', hidden: true };
    expect([run.scope.preferences, run.stored()]).toEqual([bob, bob]);
  });
  test('choices waiting when the scope is disposed are still stored', async () => {
    const run = start();
    const results = [run.choose('hidden', true), run.choose('home', 'modern')];
    await settle();
    run.scope.dispose();
    await run.finish(0, offline);
    await run.finish(1);
    expect(await Promise.all(results)).toEqual(['offline', true]);
    expect(run.stored()).toEqual({ home: 'modern' });
  });
  test('a choice made by a listener of another choice does not save that one', async () => {
    const run = start();
    let inner: Promise<unknown> | undefined;
    run.scope.subscribe('hidden', () => {
      inner ??= run.choose('home', 'modern');
    });
    const outer = run.choose('hidden', true);
    await run.finish(0, offline);
    await run.finish(1, offline);
    expect([await outer, await inner]).toEqual(['offline', 'offline']);
    expect(run.scope.preferences).toEqual({});
  });
  test('the storage failure is thrown even when the scope is gone', async () => {
    const run = start();
    const result = run.choose('hidden', true);
    run.scope.dispose();
    await run.finish(0, offline);
    expect(await result).toBe('offline');
  });
});

describe('A-08 and A-11: providers', () => {
  /** Fake clock: `advance` runs due timers in order. */
  function clock() {
    let now = 1_000_000;
    let timers: { at: number; run: () => void }[] = [];
    return {
      host: {
        now: () => now,
        random: () => 0.5,
        schedule(run: () => void, delayMs: number) {
          const timer = { at: now + delayMs, run };
          timers.push(timer);
          return () => {
            timers = timers.filter((other) => other !== timer);
          };
        },
      },
      pending: () => timers.length,
      async advance(ms: number) {
        const end = now + ms;
        for (;;) {
          const next = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
          if (!next) break;
          timers = timers.filter((other) => other !== next);
          now = next.at;
          next.run();
          await settle();
        }
        now = end;
      },
    };
  }
  function start(loads: (() => unknown)[], options: ConnectionOptions = {}, extra: object = {}) {
    const engine = create();
    const time = clock();
    let count = 0;
    const provider: ConfigurationProvider = {
      load: async () => {
        count++;
        return (loads.shift() ?? (() => undefined))();
      },
      ...extra,
    };
    const connection = connect(engine, provider, { host: time.host, ...options });
    return { engine, time, connection, loads, count: () => count };
  }
  const offline = () => {
    throw new Error('offline');
  };

  test('failures are retried with growing delays and keep the last good configuration', async () => {
    const run = start([() => config(1, home('modern')), offline, offline, () => config(2)], {
      pollMs: 10_000,
    });
    await run.connection.settled;
    expect(run.connection.status).toMatchObject({ state: 'ready', revision: 1 });
    await run.time.advance(10_000);
    expect(run.connection.status).toMatchObject({
      state: 'degraded',
      revision: 1,
      problem: { code: 'transport' },
    });
    expect(run.engine.config?.revision).toBe(1);
    await run.time.advance(750);
    expect(run.count()).toBe(3);
    await run.time.advance(1_499);
    expect(run.count()).toBe(3);
    await run.time.advance(1);
    expect(run.connection.status).toMatchObject({ state: 'ready', revision: 2 });
    expect(run.connection.status.problem).toBeUndefined();
  });
  test('problems are told apart', async () => {
    const problems = [
      [offline, 'transport'],
      [() => config(1, { nope: {} }), 'invalid'],
      [() => ({ ...config(1), schemaVersion: 2 }), 'unsupported'],
      [() => ({ ...config(1), project: 'other' }), 'scope-mismatch'],
      [() => ({ ...config(1), manifestId: 'other' }), 'scope-mismatch'],
      [() => config(1, {}, { tenantId: 'acme' }), 'scope-mismatch'],
      [() => config(1, {}, { expiresAtMs: 5 }), 'expired'],
    ] as const;
    for (const [load, code] of problems) {
      const { connection } = start([load]);
      await connection.settled;
      expect(connection.status.problem?.code).toBe(code);
    }
  });
  test('an unchanged answer after a refused one does not count as a success', async () => {
    const { connection } = start([() => config(1), () => config(2, { nope: {} })]);
    await connection.settled;
    await connection.refresh();
    expect(await connection.refresh()).toMatchObject({
      state: 'degraded',
      problem: { code: 'invalid' },
    });
  });
  test('patches need their exact base; a gap loads everything', async () => {
    let push: (update: unknown) => void = () => {};
    const run = start(
      [() => config(1, home('modern')), () => config(5, home('classic'))],
      {},
      {
        subscribe(receive: typeof push) {
          push = receive;
          return () => {};
        },
      },
    );
    await run.connection.settled;
    push({ patch: true, baseRevision: 1, revision: 2, set: { chat: { assign: true } } });
    expect(run.engine.config).toMatchObject({
      revision: 2,
      features: { home: { assign: 'modern' }, chat: { assign: true } },
    });
    push({ patch: true, baseRevision: 1, revision: 2, remove: ['home'] });
    push(config(1));
    expect([run.engine.config?.revision, run.count()]).toEqual([2, 1]);
    push({ patch: true, baseRevision: 3, revision: 4, remove: ['home'] });
    await settle();
    expect([run.engine.config?.revision, run.count()]).toEqual([5, 2]);
  });
  test('a subscription that fails, even immediately, is opened again', async () => {
    let opened = 0;
    let closed = 0;
    const run = start(
      [() => config(1)],
      {},
      {
        subscribe(_: unknown, onError: (error: unknown) => void) {
          if (++opened === 1) onError(new Error('refused'));
          return () => {
            closed++;
          };
        },
      },
    );
    await run.connection.settled;
    await run.time.advance(60_000);
    expect([opened, closed]).toEqual([2, 1]);
    await run.connection.close();
    expect([closed, run.time.pending()]).toEqual([2, 0]);
  });
  test('status turns stale by time and by expiry', async () => {
    const byAge = start([() => config(1)], { staleAfterMs: 5_000 });
    const heard: string[] = [];
    byAge.connection.subscribe(({ state }) => heard.push(state));
    await byAge.connection.settled;
    await byAge.time.advance(5_000);
    expect(heard).toEqual(['ready', 'stale']);
    const byExpiry = start([() => config(1, {}, { expiresAtMs: 1_002_000 })]);
    await byExpiry.connection.settled;
    await byExpiry.time.advance(2_000);
    expect(byExpiry.connection.status).toMatchObject({
      state: 'stale',
      problem: { code: 'expired' },
    });
  });
  test('a stored configuration serves until a load succeeds, and is validated', async () => {
    const written: unknown[] = [];
    const cache = (entry: unknown) => ({
      read: async () => entry,
      write: async (next: unknown) => void written.push(next),
    });
    const stored = { syncedAtMs: 999_000, config: config(3, home('modern')) };
    const run = start([offline, () => config(4)], { cache: cache(stored) });
    await run.connection.settled;
    expect(run.engine.config?.revision).toBe(3);
    expect(run.connection.status).toMatchObject({ revision: 3, syncedAtMs: 999_000 });
    expect(run.connection.status.state).not.toBe('ready');
    await run.connection.refresh();
    await settle();
    expect(run.connection.status).toMatchObject({ state: 'ready', revision: 4 });
    expect(written).toEqual([{ syncedAtMs: 1_000_000, config: config(4) }]);
    const refused = [
      { ...stored, syncedAtMs: 1_000_001 },
      { ...stored, syncedAtMs: 1 },
      { ...stored, config: { ...stored.config, project: 'other' } },
      { ...stored, config: { ...stored.config, tenantId: 'acme' } },
      'text',
    ];
    for (const entry of refused) {
      const { engine, connection } = start([offline], {
        cache: cache(entry),
        maxCacheAgeMs: 5_000,
      });
      await connection.settled;
      expect(engine.config).toBeUndefined();
    }
  });
  test('nothing arrives after closing', async () => {
    const slow = deferred<unknown>();
    const run = start([() => slow.promise], { pollMs: 1 });
    await run.connection.close();
    slow.resolve(config(1));
    await run.connection.settled;
    expect([run.engine.config, run.connection.status.state, run.time.pending()]).toEqual([
      undefined,
      'closed',
      0,
    ]);
  });
  test('a tenant connection accepts only its tenant', async () => {
    const engine = create(config(1));
    const load = (document: unknown) =>
      connect(engine, { load: async () => document }, { tenantId: 'a', host: clock().host });
    const deny = { home: { deny: true } };
    const wrong = load(config(9, deny, { tenantId: 'b' }));
    const project = load(config(9));
    const right = load(config(1, deny, { tenantId: 'a' }));
    await Promise.all([wrong.settled, project.settled, right.settled]);
    expect([wrong, project, right].map(({ status }) => status.problem?.code)).toEqual([
      'scope-mismatch',
      'scope-mismatch',
      undefined,
    ]);
    expect(engine.config?.revision).toBe(1);
    expect(engine.scope({ ...context, tenantId: 'a' }).evaluate('home').reason).toBe(
      'tenant-denied',
    );
    expect(engine.scope({ ...context, tenantId: 'b' }).evaluate('home').available).toBe(true);
  });
  test('a provider that throws synchronously is tried again', async () => {
    for (const broken of ['subscribe', 'load']) {
      const time = clock();
      const engine = create();
      let calls = 0;
      const once = (name: string) => {
        if (name === broken && ++calls === 1) throw new Error('blocked');
      };
      let subscribed = 0;
      const connection = connect(
        engine,
        {
          load() {
            once('load');
            return Promise.resolve(config(1));
          },
          subscribe() {
            once('subscribe');
            subscribed++;
            return () => {};
          },
        },
        { host: time.host },
      );
      await connection.settled;
      await time.advance(5_000);
      expect([connection.status.state, subscribed]).toEqual(['ready', 1]);
    }
  });
  /** A provider whose pushes and loads the test controls. */
  function pushing(loads: (() => unknown)[], options: ConnectionOptions = {}) {
    let push: (update: unknown) => void = () => {};
    let lose: (error: unknown) => void = () => {};
    const run = start(loads, options, {
      subscribe(receive: typeof push, onError: typeof lose) {
        push = receive;
        lose = onError;
        return () => {};
      },
    });
    return { ...run, push: (update: unknown) => push(update), lose: () => lose(new Error('lost')) };
  }
  test('a patch that arrives during a load is not lost', async () => {
    const slow = deferred<unknown>();
    const run = pushing([() => slow.promise, () => config(1), () => config(2, killed)]);
    await settle();
    run.push({ patch: true, baseRevision: 1, revision: 2, set: killed });
    slow.resolve(config(1));
    await settle();
    // The replica still lags, so the missing revision is asked for again.
    await run.time.advance(5_000);
    expect([run.engine.config?.revision, run.count()]).toEqual([2, 3]);
    await run.time.advance(100_000);
    expect(run.count()).toBe(3);
  });
  test('a patch with anything unknown or malformed is replaced by a full load', async () => {
    const patch = { patch: true, baseRevision: 1, revision: 2 };
    for (const extra of [
      { denyAll: true },
      { project: 'other' },
      { remove: 'chat' },
      { set: [] },
      { expiresAtMs: 'soon' },
    ]) {
      const run = pushing([() => config(1), () => config(2, killed)]);
      await run.connection.settled;
      run.push({ ...patch, ...extra });
      await settle();
      expect([run.count(), run.engine.config?.features]).toEqual([2, killed] as never);
    }
  });
  test('an unusable patch during a load causes another load', async () => {
    const slow = deferred<unknown>();
    const run = pushing([() => slow.promise, () => config(2, killed)]);
    await settle();
    run.push({ patch: true, baseRevision: 1, revision: 2, denyAll: true });
    slow.resolve(config(1));
    await settle();
    expect([run.count(), run.engine.config?.revision]).toEqual([2, 2]);
  });
  test('"unchanged" about a refused document does not confirm the one in effect', async () => {
    const run = start([() => config(1), () => config(1, { nope: {} }), () => undefined]);
    await run.connection.settled;
    for (let i = 0; i < 2; i++)
      expect(await run.connection.refresh()).toMatchObject({
        state: 'degraded',
        problem: { code: 'invalid' },
      });
  });
  test('an answer older than what is in effect is asked for again, with growing delays', async () => {
    const cache = {
      read: async () => ({ syncedAtMs: 999_000, config: config(5) }),
      write: async () => {},
    };
    const behind = start([() => config(4), () => config(6)], { cache });
    await behind.connection.settled;
    expect(behind.connection.status.state).toBe('stale');
    await behind.time.advance(5_000);
    expect(behind.connection.status).toMatchObject({ state: 'ready', revision: 6 });
    const older = pushing([() => config(1), offline, ...Array(200).fill(() => config(1))]);
    await older.connection.settled;
    older.push(config(2));
    await older.connection.refresh();
    await older.time.advance(600_000);
    expect(older.count()).toBeLessThan(30);
  });
  test('an update that was refused or unreadable is asked for until it arrives', async () => {
    for (const update of [
      { patch: true, baseRevision: 1, revision: 2, set: killed, denyAll: true },
      config(2, { nope: {} }),
    ]) {
      const run = pushing([() => config(1), () => config(1), () => config(2, killed)]);
      await run.connection.settled;
      await run.time.advance(100);
      run.push(update);
      await run.connection.refresh();
      expect(run.connection.status).toMatchObject({
        state: 'degraded',
        revision: 1,
        problem: { code: 'behind' },
        syncedAtMs: 1_000_000,
      });
      await run.time.advance(10_000);
      expect(run.connection.status).toMatchObject({ state: 'ready', revision: 2 });
    }
  });
  test('"unchanged" restores what the engine has lost', async () => {
    const engine = create(config(1));
    const time = clock();
    const denied = config(3, { home: { deny: true } }, { tenantId: 'a' });
    const loads = [() => denied];
    const connection = connect(
      engine,
      { load: async () => loads.shift()?.() },
      { tenantId: 'a', host: time.host },
    );
    await connection.settled;
    const reason = () => engine.scope({ ...context, tenantId: 'a' }).evaluate('home').reason;
    expect(reason()).toBe('tenant-denied');
    engine.removeTenant('a');
    await connection.refresh();
    expect(reason()).toBe('tenant-denied');
  });
  test('patches do not bypass the delay after failures', async () => {
    const run = pushing([() => config(1), ...Array(500).fill(offline)]);
    await run.connection.settled;
    await run.connection.refresh();
    for (let i = 0; i < 300; i++) {
      run.push({ patch: true, baseRevision: 50 + i, revision: 51 + i });
      await run.time.advance(100);
    }
    expect(run.count()).toBeLessThan(10);
  });
  test('pushes that prove nothing do not postpone the next load', async () => {
    const run = pushing([() => config(2), () => config(3)], { pollMs: 30_000 });
    await run.connection.settled;
    for (let i = 0; i < 5; i++) {
      run.push(config(1));
      await run.time.advance(10_000);
    }
    expect(run.connection.status.revision).toBe(3);
  });
  test('a patch confirms every connection of the engine', async () => {
    const engine = create();
    const pushes: ((update: unknown) => void)[] = [];
    const provider = {
      load: async () => config(1),
      subscribe(receive: (update: unknown) => void) {
        pushes.push(receive);
        return () => {};
      },
    };
    const connections = [1, 2].map(() => connect(engine, provider, { host: clock().host }));
    await Promise.all(connections.map(({ settled }) => settled));
    for (const push of pushes) push({ patch: true, baseRevision: 1, revision: 2, set: killed });
    expect(connections.map(({ status }) => status.revision)).toEqual([2, 2]);
  });
  test('nothing is loaded for a connection closed while it subscribes', async () => {
    let loads = 0;
    const connection = connect(
      create(),
      {
        async load() {
          loads++;
          return config(1);
        },
        subscribe(receive) {
          receive(config(1));
          return () => {};
        },
      },
      { host: clock().host },
    );
    connection.subscribe(() => void connection.close());
    await connection.settled;
    expect(loads).toBe(0);
  });
  test('one HTTP provider can serve several connections', async () => {
    const provider = httpProvider({
      url: 'https://example.test/config',
      fetch: async (_, { headers }) => ({
        status: headers['if-none-match'] ? 304 : 200,
        headers: { get: () => '"1"' },
        text: async () => JSON.stringify(config(1)),
      }),
    });
    for (let i = 0; i < 2; i++) {
      const engine = create();
      const connection = connect(engine, provider, { host: clock().host });
      await connection.settled;
      expect([connection.status.state, engine.config?.revision]).toEqual(['ready', 1]);
      await connection.close();
    }
  });
  test('"unchanged" before any document is a failure', async () => {
    const { connection } = start([() => undefined]);
    await connection.settled;
    expect(connection.status.problem?.code).toBe('transport');
  });
  test('a new connection recognizes what the engine already has', async () => {
    const engine = create(config(1));
    const document = config(4, {}, { tenantId: 'a' });
    for (let i = 0; i < 2; i++) {
      const connection = connect(
        engine,
        { load: async () => document },
        { tenantId: 'a', host: clock().host },
      );
      await connection.settled;
      expect(connection.status).toMatchObject({ state: 'ready', revision: 4 });
      await connection.close();
    }
    const run = start([() => config(1), () => config(2)]);
    await run.connection.settled;
    run.engine.apply(config(2));
    expect(await run.connection.refresh()).toMatchObject({ state: 'ready', revision: 2 });
  });
  test('a confirmation renews the stored configuration', async () => {
    const written: { syncedAtMs: number }[] = [];
    const run = start([() => config(1)], {
      pollMs: 1_000,
      cache: { read: async () => undefined, write: async (entry) => void written.push(entry) },
    });
    await run.connection.settled;
    await run.time.advance(1_000);
    expect(written.map(({ syncedAtMs }) => syncedAtMs)).toEqual([1_000_000, 1_001_000]);
  });
  test('"unchanged" about an older document does not confirm a newer one', async () => {
    const run = pushing([() => config(1)], { pollMs: 1_000, staleAfterMs: 5_000 });
    await run.connection.settled;
    run.push(config(2));
    await run.time.advance(5_000);
    expect(run.connection.status).toMatchObject({
      state: 'stale',
      revision: 2,
      syncedAtMs: 1_000_000,
    });
  });
  test('a feature listener may close the connection or cause another update', async () => {
    const closing = pushing([() => config(1)]);
    await closing.connection.settled;
    closing.engine.scope(context).subscribe('home', () => void closing.connection.close());
    closing.push(config(2, killed));
    expect(closing.connection.status.state).toBe('closed');
    const nesting = pushing([() => config(1)]);
    await nesting.connection.settled;
    nesting.engine.scope(context).subscribe('home', () => nesting.push(config(3)));
    nesting.push(config(2, killed));
    expect(nesting.connection.status).toMatchObject({ state: 'ready', revision: 3 });
  });
  test('every status reaches listeners, in order and frozen', async () => {
    const run = pushing([() => config(1)]);
    await run.connection.settled;
    const heard: unknown[] = [];
    run.connection.subscribe(({ revision }) => {
      if (revision === 2) run.push(config(3));
    });
    run.connection.subscribe((status) => heard.push([status.revision, Object.isFrozen(status)]));
    run.push(config(2));
    expect(heard).toEqual([
      [2, true],
      [3, true],
    ]);
  });
  test('a failing cache neither hides a sync problem nor degrades the connection', async () => {
    const cache = {
      read: async () => undefined,
      write: async () => {
        throw new Error('full');
      },
    };
    const run = pushing([() => config(1), () => config(2, { nope: {} })], { cache });
    await run.connection.settled;
    await settle();
    expect(run.connection.status).toMatchObject({ state: 'ready', problem: { code: 'cache' } });
    expect(await run.connection.refresh()).toMatchObject({
      state: 'degraded',
      problem: { code: 'invalid' },
    });
  });
  test('a cache that hangs does not hold up a load that succeeded', async () => {
    const { connection } = start([() => config(1)], {
      cache: { read: () => new Promise(() => {}), write: async () => {} },
    });
    await connection.settled;
    expect(connection.status.state).toBe('ready');
  });
  test('cleanup that throws prevents neither retries nor closing', async () => {
    let opened = 0;
    let lose: (error: unknown) => void = () => {};
    const closed = deferred<void>();
    const run = start(
      [() => config(1)],
      {},
      {
        subscribe(_: unknown, onError: typeof lose) {
          opened++;
          lose = onError;
          return () => {
            throw new Error('already closed');
          };
        },
        close: () => closed.promise,
      },
    );
    await run.connection.settled;
    lose(new Error('lost'));
    await run.time.advance(5_000);
    expect(opened).toBe(2);
    let ended = 0;
    for (let i = 0; i < 2; i++) void run.connection.close().then(() => ended++);
    await settle();
    expect([run.connection.status.state, ended]).toEqual(['closed', 0]);
    closed.resolve();
    await settle();
    expect(ended).toBe(2);
  });
  test('a very long poll interval does not overflow the timer', async () => {
    const delays: number[] = [];
    const { host } = clock();
    const connection = connect(
      create(),
      { load: async () => config(1) },
      {
        pollMs: 2 ** 40,
        host: {
          ...host,
          schedule: (_, delay) => {
            delays.push(delay);
            return () => {};
          },
        },
      },
    );
    await connection.settled;
    expect(delays).toEqual([2 ** 31 - 1]);
  });
  test('the HTTP provider revalidates by entity tag and refuses repeated fields', async () => {
    const sent: unknown[] = [];
    const answers = [
      [200, JSON.stringify(config(1)), '"1"'],
      [304, '', null],
      [500, '', null],
      [200, '{"a":1,"a":2}', null],
    ] as [number, string, string | null][];
    const provider = httpProvider({
      url: 'https://example.test/config',
      async fetch(_, { headers }) {
        sent.push(headers['if-none-match']);
        const [status, body, tag] = answers.shift() as [number, string, string | null];
        return { status, headers: { get: () => tag }, text: async () => body };
      },
    });
    const signal = { aborted: false };
    expect(await provider.load(signal)).toEqual(config(1));
    expect(await provider.load(signal)).toBeUndefined();
    await expect(provider.load(signal)).rejects.toThrow('500');
    await expect(provider.load(signal)).rejects.toThrow('duplicate');
    expect(sent).toEqual([undefined, '"1"', '"1"', '"1"']);
  });
});
