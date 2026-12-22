// The JIT compiler must load before any Angular package that ships partially compiled code.
import '@angular/compiler';
import { expect, test } from 'bun:test';
import {
  Component,
  computed,
  DestroyRef,
  Injector,
  inject,
  PendingTasks,
  provideZonelessChangeDetection,
  runInInjectionContext,
} from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { defineFeatures } from '@joinbud/features';
import { createTestFeatures } from '@joinbud/features/testing';
import {
  injectFeature,
  manifest,
  modern,
  provideFeatures,
  type Reader,
  setup,
} from '../fixture/features.ts';

const context = (reader: Reader) =>
  Injector.create({ providers: [provideFeatures(() => reader)] }) as Injector & {
    destroy(): void;
  };

test('a signal follows the value and the availability, and ends with its injector', () => {
  const { reader, publish, live } = setup();
  const injector = context(reader);
  const header = runInInjectionContext(injector, () => injectFeature('app.header'));
  const exporting = injectFeature('app.export', { injector });
  const upper = computed(() => header().value.toUpperCase());
  expect([upper(), exporting().available]).toEqual(['CLASSIC', true]);
  publish({ ...modern, 'app.export': { killSwitch: true } });
  expect(upper()).toBe('MODERN');
  expect(exporting()).toMatchObject({ available: false, value: false });
  expect(live()).toBe(2);
  injector.destroy();
  expect(live()).toBe(0);
  publish({});
  expect(header().value).toBe('modern');
});

test.each(['before', 'after'])('a change just %s subscribing is not lost', (when) => {
  const { reader, publish } = setup();
  const injector = context({
    ...reader,
    subscribe(key, listener) {
      if (when === 'before') publish(modern);
      const stop = reader.subscribe(key, listener);
      // A failing listener would surface as an unhandled rejection, which fails this test.
      if (when === 'after') publish(modern);
      return stop;
    },
  });
  expect(injectFeature('app.header', { injector })().value).toBe('modern');
});

test('keys and values are typed from the definitions', () => {
  const injector = context(setup().reader);
  const theme: 'classic' | 'modern' = injectFeature('app.header', { injector })().value;
  expect(theme).toBe('classic');
  // @ts-expect-error: the manifest has no such feature.
  expect(() => injectFeature('app.missing', { injector })).toThrow('app.missing');
});

test('misuse is reported and leaves no subscription', () => {
  const other = createTestFeatures(defineFeatures({ ...manifest.features }, { id: 'other' }));
  expect(() => injectFeature('app.header', { injector: context(other.scope) })).toThrow(
    'manifest "fixture", not "other"',
  );
  expect(() => injectFeature('app.header')).toThrow('NG0203');
  const { reader, live } = setup();
  // What a component's DestroyRef does once the component is gone.
  const destroyed = {
    onDestroy() {
      throw new Error('destroyed');
    },
  };
  const alive = context(reader);
  const injector = {
    get: (token: unknown) => (token === DestroyRef ? destroyed : alive.get(token as never)),
  } as Injector;
  expect(() => injectFeature('app.header', { injector })).toThrow('destroyed');
  expect(live()).toBe(0);
});

test('interleaved server renders do not mix and leave no subscription', async () => {
  const requests = Array.from({ length: 10 }, (_, index) => {
    const request = setup();
    if (index % 2) request.publish(modern);
    return request;
  });
  const App = Component({ selector: 'app-root', template: '<b>{{ header().value }}</b>' })(
    class {
      readonly header = injectFeature('app.header');
      readonly wait = inject(PendingTasks).run(() => Bun.sleep(1));
    },
  );
  const pages = await Promise.all(
    requests.map(({ reader }) =>
      renderApplication(
        (server) =>
          bootstrapApplication(
            App,
            {
              providers: [
                provideServerRendering(),
                provideZonelessChangeDetection(),
                provideFeatures(() => reader),
              ],
            },
            server,
          ),
        {
          document: '<app-root></app-root>',
          url: 'http://localhost/',
          allowedHosts: ['localhost'],
        },
      ),
    ),
  );
  expect(pages.map((page) => page.match(/<b>(\w+)<\/b>/)?.[1])).toEqual(
    requests.map((_, i) => (i % 2 ? 'modern' : 'classic')),
  );
  expect(requests.map(({ live }) => live())).toEqual(requests.map(() => 0));
});
