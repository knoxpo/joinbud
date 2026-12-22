import { expect, test } from 'bun:test';
import { configured, createFeatures, defineFeatures, type FeatureReader } from '@joinbud/features';
import { type ReactNode, Suspense, use } from 'react';
import { renderToReadableStream, renderToString } from 'react-dom/server';
import { createFeatureBindings } from './index.ts';

const features = {
  home: {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
} as const;
const definitions = defineFeatures(features, { id: 'shop' });
const { FeaturesProvider, useFeature } = createFeatureBindings(definitions);
const scope = (home: 'classic' | 'modern') =>
  createFeatures({ definitions, static: { home } }).scope({ environment: 'test', nowMs: 0 });

function Home() {
  return <b>{useFeature('home').value}</b>;
}

function Late({ gate, children }: { gate: Promise<void>; children: ReactNode }) {
  use(gate);
  return children;
}

function Typed() {
  const home: 'classic' | 'modern' = useFeature('home').value;
  // @ts-expect-error: the feature is not defined.
  useFeature('hom');
  return home;
}

test('a server render shows the decision and does not subscribe', () => {
  let subscriptions = 0;
  const reader: FeatureReader<typeof definitions.features> = {
    ...scope('modern'),
    subscribe: () => {
      subscriptions++;
      return () => {};
    },
  };
  const html = renderToString(
    <FeaturesProvider features={reader}>
      <Home />
    </FeaturesProvider>,
  );
  expect(html).toBe('<b>modern</b>');
  expect(subscriptions).toBe(0);
});

test('interleaved requests keep their own scopes', async () => {
  const gate = Promise.withResolvers<void>();
  const request = (home: 'classic' | 'modern') =>
    renderToReadableStream(
      <FeaturesProvider features={scope(home)}>
        <Suspense>
          <Late gate={gate.promise}>
            <Home />
          </Late>
        </Suspense>
      </FeaturesProvider>,
    );
  // Both renders have started and wait before either one reads the feature.
  const streams = await Promise.all([request('classic'), request('modern')]);
  gate.resolve();
  const [classic, modern] = await Promise.all(streams.map((stream) => new Response(stream).text()));
  expect(classic).toContain('<b>classic</b>');
  expect(classic).not.toContain('modern');
  expect(modern).toContain('<b>modern</b>');
  expect(modern).not.toContain('classic');
});

test('a configuration change does not split a page that is being streamed', async () => {
  const environment = 'test';
  const engine = createFeatures({ definitions, project: configured('shop'), environment });
  const gate = Promise.withResolvers<void>();
  const stream = await renderToReadableStream(
    <FeaturesProvider features={engine.scope({ environment, nowMs: 0 })}>
      <Home />
      <Suspense>
        <Late gate={gate.promise}>
          <Home />
        </Late>
      </Suspense>
    </FeaturesProvider>,
  );
  const changed = engine.apply({
    schemaVersion: 1,
    project: 'shop',
    environment,
    manifestId: 'shop',
    revision: 1,
    features: { home: { assign: 'modern' } },
  });
  expect(changed.ok).toBe(true);
  gate.resolve();
  const html = await new Response(stream).text();
  expect(html.match(/<b>\w+/g)).toEqual(['<b>classic', '<b>classic']);
});

test('a missing provider and a reader of another manifest are refused', () => {
  expect(() => renderToString(<Home />)).toThrow('useFeature("home") needs a FeaturesProvider');
  const other = createFeatures({ definitions: defineFeatures(features, { id: 'blog' }) });
  const reader = other.scope({ environment: 'test', nowMs: 0 });
  expect(() => renderToString(<FeaturesProvider features={reader} />)).toThrow(
    'expects features of manifest "shop", not "blog"',
  );
});

test('keys and values are typed from the definitions', () => {
  expect(() =>
    renderToString(
      <FeaturesProvider features={scope('classic')}>
        <Typed />
      </FeaturesProvider>,
    ),
  ).toThrow('"hom" is not defined');
});
