import { expect, test } from 'bun:test';
import { computed, createReactiveScope, effect, flushEffects } from '@joinbud/delta';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { hydrateFeatures } from '@joinbud/features/hydration';
import { featureSignal } from './index.js';

const definitions = defineFeatures({
  chat: { kind: 'boolean', default: false, safeDefault: false },
  home: {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
  other: { kind: 'boolean', default: false, safeDefault: false },
});

function setup() {
  const engine = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
  });
  let revision = 0;
  const assign = (values: Record<string, unknown>) => {
    const features = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, { assign: value }]),
    );
    const result = engine.apply({
      schemaVersion: 1,
      project: 'shop',
      environment: 'production',
      manifestId: definitions.id,
      revision: ++revision,
      features,
    });
    expect(result.ok).toBe(true);
  };
  assign({});
  return { assign, scope: engine.scope({ environment: 'production', nowMs: 0 }) };
}

test('features changed in one commit publish a dependent computed once', () => {
  const { assign, scope } = setup();
  const chat = featureSignal(scope, 'chat');
  const home = featureSignal(scope, 'home');
  featureSignal(scope, 'other');
  const evaluated: string[] = [];
  const page = computed(() => {
    evaluated.push(`${chat().value} ${home().value}`);
    return evaluated.at(-1);
  });
  const published: unknown[] = [];
  page.subscribe((value) => published.push(value));
  assign({ chat: true, home: 'modern' });
  assign({ chat: true, home: 'modern', other: true });
  expect(evaluated).toEqual(['false classic', 'true modern']);
  expect(published).toEqual(['true modern']);
});

test('a read is current while nothing observes the signal', () => {
  const { assign, scope } = setup();
  const chat = featureSignal(scope, 'chat');
  expect(featureSignal(scope, 'chat')).toBe(chat);
  expect(chat().value).toBe(false);
  assign({ chat: true });
  expect(chat().value).toBe(true);
  chat.subscribe(() => {})();
  assign({ chat: false });
  expect(chat.peek().value).toBe(false);
});

test('an effect follows a feature, and the last decision outlives the scope', () => {
  const { assign, scope } = setup();
  const home = featureSignal(scope, 'home');
  const seen: string[] = [];
  const owner = createReactiveScope();
  owner.activate();
  owner.run(() => effect(() => void seen.push(home().value)));
  flushEffects(owner);
  assign({ home: 'modern' });
  flushEffects(owner);
  scope.dispose();
  assign({ home: 'classic' });
  flushEffects(owner);
  expect(seen).toEqual(['classic', 'modern']);
  expect(home().value).toBe('modern');
  expect(featureSignal(scope, 'home')).toBe(home);
  expect(() => featureSignal(scope, 'chat')).toThrow('disposed');
  owner.dispose();
});

test('signals nobody read keep the decision they had at disposal', () => {
  const { assign, scope } = setup();
  const chat = featureSignal(scope, 'chat');
  const home = featureSignal(scope, 'home');
  chat.subscribe(() => {
    scope.dispose();
    assign({});
  });
  assign({ chat: true, home: 'modern' });
  expect([chat().value, home().value]).toEqual([true, 'modern']);

  const other = setup();
  const unread = featureSignal(other.scope, 'chat');
  other.scope.dispose();
  other.assign({ chat: true });
  expect(unread().value).toBe(false);
});

test('a listener that runs before the signals sees none of the change', () => {
  const { assign, scope } = setup();
  const seen: unknown[] = [];
  scope.subscribe('chat', () => seen.push(chat().value, home().value));
  const chat = featureSignal(scope, 'chat');
  const home = featureSignal(scope, 'home');
  chat();
  assign({ chat: true, home: 'modern' });
  expect(seen).toEqual([false, 'classic']);
});

test('hydrated features work like a scope', () => {
  const projection = (revision: number, value: boolean) => ({
    format: 'joinbud-features-projection',
    schemaVersion: 1,
    manifestId: definitions.id,
    environment: 'production',
    revision,
    nowMs: 0,
    decisions: { chat: { value, status: 'resolved' } },
  });
  const options = { environment: 'production' };
  const hydrated = hydrateFeatures(definitions, projection(1, false), options);
  const chat = featureSignal(hydrated, 'chat');
  expect(chat().value).toBe(false);
  hydrated.update(projection(2, true));
  expect(chat().value).toBe(true);
});

test('keys and values are typed by the definitions', () => {
  const { scope } = setup();
  const value: 'classic' | 'modern' = featureSignal(scope, 'home')().value;
  expect(value).toBe('classic');
  // @ts-expect-error The feature is not defined.
  expect(() => featureSignal(scope, 'missing')).toThrow('not defined');
  // @ts-expect-error A Boolean feature has no text value.
  const wrong: string = featureSignal(scope, 'chat')().value;
  expect(wrong as unknown).toBe(false);
});
