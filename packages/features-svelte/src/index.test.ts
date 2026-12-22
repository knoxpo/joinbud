import { expect, test } from 'bun:test';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { hydrateFeatures } from '@joinbud/features/hydration';
import { plugin } from 'bun';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { derived, get, type Readable } from 'svelte/store';
import { setup } from '../fixture/features.ts';
import { featureStore } from './index.ts';

plugin({
  name: 'svelte',
  setup(build) {
    build.onLoad({ filter: /\.svelte$/ }, async ({ path }) => ({
      contents: compile(await Bun.file(path).text(), { filename: path, generate: 'server' }).js
        .code,
      loader: 'js',
    }));
  },
});

test('a store gives the current decision, then every change, until it is released', () => {
  const { scope, reader, count, choose, deny } = setup();
  const store: Readable<{ value: 'classic' | 'modern'; available: boolean }> = featureStore(
    reader,
    'home',
  );
  expect(get(store)).toBe(scope.getSnapshot('home'));
  expect(count.active).toBe(0);

  const seen: [string, boolean][] = [];
  const stop = store.subscribe(({ value, available }) => {
    seen.push([value, available]);
    // A change made inside the first call must arrive too.
    if (seen.length === 1) choose('modern');
  });
  deny();
  stop();
  choose('classic');
  expect(seen).toEqual([
    ['classic', true],
    ['modern', true],
    ['classic', false],
  ]);
  expect(count.active).toBe(0);
});

test('hydrated features work like a scope', () => {
  const { manifest } = setup().scope;
  const projection = (value: string, nowMs: number) => ({
    format: 'joinbud-features-projection',
    schemaVersion: 1,
    manifestId: manifest.id,
    environment: 'test',
    revision: 0,
    nowMs,
    decisions: { home: { value, status: 'resolved' } },
  });
  const features = hydrateFeatures(manifest, projection('modern', 1), { environment: 'test' });
  const seen: string[] = [];
  featureStore(features, 'home').subscribe(({ value }) => seen.push(value));
  features.update(projection('classic', 2));
  expect(seen).toEqual(['modern', 'classic']);
});

test('a derived store that reads the reader never mixes two revisions', () => {
  const flag = { kind: 'boolean', default: false, safeDefault: false } as const;
  const config = (revision: number, a: boolean) => ({
    schemaVersion: 1,
    project: 'shop',
    environment: 'test',
    manifestId: 'default',
    revision,
    features: { a: { assign: a }, b: { assign: !a } },
  });
  const engine = createFeatures({
    definitions: defineFeatures({ a: flag, b: flag }),
    project: configured('shop'),
    environment: 'test',
    config: config(1, true),
  });
  const scope = engine.scope({ environment: 'test', nowMs: 0 });
  const stores = [featureStore(scope, 'a'), featureStore(scope, 'b')];
  const seen: string[] = [];
  derived(stores, () => `${scope.isEnabled('a')} ${scope.isEnabled('b')}`).subscribe((value) =>
    seen.push(value),
  );
  engine.apply(config(2, false));
  expect(seen).toEqual(['true false', 'false true']);
});

test('an unknown key does not compile', () => {
  // @ts-expect-error 'hom' is not a feature.
  expect(() => get(featureStore(setup().reader, 'hom'))).toThrow('not defined');
});

test('a server render shows the decision and leaves no subscription', async () => {
  const { reader, count, choose } = setup();
  choose('modern');
  const { default: App } = await import('../fixture/App.svelte');
  expect(render(App, { props: { reader } }).body).toContain('<output id="home">modern</output>');
  expect(count.active).toBe(0);
});
