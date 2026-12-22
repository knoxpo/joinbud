import { expect, test } from 'bun:test';
import { createInjector, inject, onDispose, service, token } from '@joinbud/di';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';
import { FEATURES, provideFeature } from './di.js';
import { type FeatureGuardOptions, featureGuard } from './router.js';

const definitions = defineFeatures({
  chat: { kind: 'boolean', default: false, safeDefault: false },
  home: {
    kind: 'variant',
    variants: ['classic', 'modern', 'toString'],
    default: 'classic',
    safeDefault: 'classic',
  },
  limit: { kind: 'number', default: 1, safeDefault: 1 },
});

function engine(initial: object = {}) {
  const features = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
  });
  let revision = 0;
  const apply = (policies: object) =>
    expect(
      features.apply({
        schemaVersion: 1,
        project: 'shop',
        environment: 'production',
        manifestId: definitions.id,
        revision: ++revision,
        features: policies,
      }).ok,
    ).toBe(true);
  apply(initial);
  const scope = (subjectId = 'u-1') =>
    features.scope({ environment: 'production', nowMs: 0, subjectId });
  return { apply, scope };
}

function app(policies: object, key: string, options?: FeatureGuardOptions) {
  const { apply, scope } = engine(policies);
  const loads = { component: 0 };
  const matcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'page',
        path: 'page',
        canMatch: [featureGuard(key, options)],
        loadComponent: async () => {
          loads.component++;
          return 'page';
        },
      },
      { id: 'home', path: 'home' },
      { id: 'other', path: '**' },
    ]),
    { rootId: 'app' },
  );
  const injector = createInjector({ providers: [{ provide: FEATURES, useValue: scope() }] });
  const navigation = createNavigation(matcher, { injector });
  const open = async () => {
    const result = await navigation.navigate('/page');
    return result.status === 'committed'
      ? result.snapshot.plan.matches.map(({ route }) => route.id)
      : result;
  };
  return { apply, loads, matcher, navigation, open };
}

test('a disabled route is skipped and never loaded', async () => {
  const { loads, matcher, open } = app({}, 'chat');
  await matcher.prefetch('/page');
  expect(await open()).toEqual(['other']);
  expect(loads.component).toBe(0);
});

test('an enabled route loads, but is not prefetched or left when the feature is disabled', async () => {
  const { apply, loads, matcher, navigation, open } = app({ chat: { assign: true } }, 'chat');
  await matcher.prefetch('/page');
  expect(loads.component).toBe(0);
  expect(await open()).toEqual(['page']);
  expect(loads.component).toBe(1);
  apply({});
  expect(navigation.current()?.plan.matches[0].route.id).toBe('page');
  expect(await open()).toEqual(['other']);
});

test('a killed feature is denied although its safe default is the wanted value', async () => {
  const classic = { equals: 'classic' };
  expect(await app({}, 'home', classic).open()).toEqual(['page']);
  expect(await app({ home: { killSwitch: true } }, 'home', classic).open()).toEqual(['other']);
});

test('a route can want a variant, and redirect otherwise', async () => {
  const options = { equals: 'modern', redirectTo: '/home' };
  expect(await app({ home: { assign: 'modern' } }, 'home', options).open()).toEqual(['page']);
  const { loads, open } = app({}, 'home', options);
  expect(await open()).toEqual({ status: 'redirect', href: '/home' });
  expect(loads.component).toBe(0);
});

test('the wanted value is compared without conversion', async () => {
  expect(await app({}, 'limit').open()).toEqual(['other']);
  expect(await app({}, 'limit', { equals: 1 }).open()).toEqual(['page']);
});

test('a redirect to a route that is also denied ends as a loop', async () => {
  const { navigation } = app({}, 'chat', { redirectTo: '/page' });
  expect(await navigation.navigate('/page', { maxRedirects: 5 })).toEqual({
    status: 'redirect-loop',
    href: '/page',
  });
});

test('a guard with an undefined feature fails the navigation', async () => {
  await expect(app({}, 'missing').open()).rejects.toThrow('"missing" is not defined');
});

interface Greeter {
  greet(): string;
}
const GREETER = token<Greeter>('GREETER');

function greeters() {
  const log: string[] = [];
  const greeter = (name: string) =>
    service<Greeter>(
      () => {
        log.push(name);
        onDispose(() => log.push(`${name} disposed`));
        return { greet: () => name };
      },
      { name },
    );
  const home = provideFeature(GREETER, {
    feature: 'home',
    implementations: { classic: greeter('classic'), modern: greeter('modern') },
    fallback: greeter('fallback'),
  });
  return { greeter, home, log };
}

test('each request injector gets the implementation of its user, and disposes it', () => {
  const { home, log } = greeters();
  const { scope } = engine({
    home: {
      ruleAssignments: [
        {
          id: 'pilot',
          if: { attribute: 'subjectId', op: 'eq', value: 'pilot' },
          value: 'modern',
        },
      ],
    },
  });
  const root = createInjector();
  const request = (user: string) =>
    root.createChild({ providers: [{ provide: FEATURES, useValue: scope(user) }, home] });
  const [pilot, regular] = [request('pilot'), request('regular')];
  expect([pilot.get(GREETER).greet(), regular.get(GREETER).greet()]).toEqual(['modern', 'classic']);
  pilot.dispose();
  expect(log).toEqual(['modern', 'classic', 'modern disposed']);
  root.dispose();
});

test('an injector keeps its choice after the configuration changes', () => {
  const { home, log } = greeters();
  const { apply, scope } = engine();
  const providers = [{ provide: FEATURES, useValue: scope() }, home] as const;
  const parent = createInjector({ providers });
  const first = parent.get(GREETER);
  apply({ home: { assign: 'modern' } });
  expect(parent.createChild().get(GREETER)).toBe(first);
  expect(createInjector({ providers }).get(GREETER).greet()).toBe('modern');
  expect(log).toEqual(['classic', 'modern']);
});

test('Boolean features choose on or off, and everything else uses the fallback', () => {
  const { greeter, home } = greeters();
  const choose = (policies: object, provider = home) =>
    createInjector({
      providers: [{ provide: FEATURES, useValue: engine(policies).scope() }, provider],
    })
      .get(GREETER)
      .greet();
  const chat = provideFeature(GREETER, {
    feature: 'chat',
    implementations: { on: greeter('on'), off: greeter('off') },
    fallback: greeter('fallback'),
  });
  expect(choose({ chat: { assign: true } }, chat)).toBe('on');
  expect(choose({}, chat)).toBe('off');
  expect(choose({ chat: { killSwitch: true } }, chat)).toBe('fallback');
  // Every object inherits a member with the name of this variant.
  expect(choose({ home: { assign: 'toString' } })).toBe('fallback');
  const missing = provideFeature(GREETER, {
    feature: 'missing',
    implementations: {},
    fallback: greeter('fallback'),
  });
  expect(() => choose({}, missing)).toThrow('"missing" is not defined');
});

test('an implementation can inject, and one of another type does not compile', () => {
  const NAME = token<string>('NAME');
  const named = service<Greeter>(
    () => {
      const name = inject(NAME);
      return { greet: () => name };
    },
    { name: 'named' },
  );
  const wrong = service(() => ({ wave: () => {} }), { name: 'wrong' });
  provideFeature(GREETER, {
    feature: 'chat',
    // @ts-expect-error The service is not a Greeter.
    implementations: { on: wrong },
    fallback: named,
  });
  const provider = provideFeature(GREETER, {
    feature: 'chat',
    implementations: {},
    fallback: named,
  });
  // @ts-expect-error The injector checks the provider against its token.
  createInjector({ providers: [{ ...provider, provide: NAME }] });
  const injector = createInjector({
    providers: [
      { provide: FEATURES, useValue: engine().scope() },
      { provide: NAME, useValue: 'Ada' },
      provider,
    ],
  });
  expect(injector.get(GREETER).greet()).toBe('Ada');
});
