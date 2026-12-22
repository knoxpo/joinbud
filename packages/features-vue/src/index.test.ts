import { expect, test } from 'bun:test';
import { defineFeatures } from '@joinbud/features';
import { createTestFeatures } from '@joinbud/features/testing';
import { createRenderer, createSSRApp, effectScope, h, onServerPrefetch, watchEffect } from 'vue';
import { renderToString } from 'vue/server-renderer';
import {
  manifest,
  modern,
  provideFeatures,
  type Reader,
  setup,
  useFeature,
} from '../fixture/features.ts';

// Components in these tests render nothing, so they need no DOM.
const { createApp } = createRenderer<object, object>({
  insert() {},
  remove() {},
  patchProp() {},
  setText() {},
  setElementText() {},
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  parentNode: () => null,
  nextSibling: () => null,
});

/** Mount a component that calls `use`, below one that provides the reader. */
function mount<T>(reader: Reader, use: () => T) {
  let used: { result: T } | undefined;
  const child = {
    setup() {
      used = { result: use() };
      return () => null;
    },
  };
  const app = createApp({
    setup() {
      provideFeatures(reader);
      return () => h(child);
    },
  });
  app.mount({});
  return { result: (used as unknown as { result: T }).result, unmount: () => app.unmount() };
}

test('a ref follows the value and the availability, and ends with its component', () => {
  const { reader, publish, live } = setup();
  const seen: string[] = [];
  const { result, unmount } = mount(reader, () => {
    const header = useFeature('app.header');
    watchEffect(() => seen.push(header.value.value), { flush: 'sync' });
    return { header, exporting: useFeature('app.export') };
  });
  expect(result.exporting.value.available).toBe(true);
  publish(modern);
  publish({ ...modern, 'app.export': { killSwitch: true } });
  expect(seen).toEqual(['classic', 'modern']);
  expect(result.exporting.value).toMatchObject({ available: false, value: false });
  expect(live()).toBe(2);
  unmount();
  expect(live()).toBe(0);
  publish({});
  expect(result.header.value.value).toBe('modern');
});

test.each(['before', 'after'])('a change just %s subscribing is not lost', (when) => {
  const { reader, publish } = setup();
  const changing: Reader = {
    ...reader,
    subscribe(key, listener) {
      if (when === 'before') publish(modern);
      const stop = reader.subscribe(key, listener);
      // A failing listener would surface as an unhandled rejection, which fails this test.
      if (when === 'after') publish(modern);
      return stop;
    },
  };
  expect(mount(changing, () => useFeature('app.header')).result.value.value).toBe('modern');
});

test('keys and values are typed from the definitions', () => {
  const { reader } = setup();
  mount(reader, () => {
    const theme: 'classic' | 'modern' = useFeature('app.header').value.value;
    expect(theme).toBe('classic');
    // @ts-expect-error: the manifest has no such feature.
    expect(() => useFeature('app.missing')).toThrow('app.missing');
  });
});

test('misuse is reported', () => {
  const other = createTestFeatures(defineFeatures({ ...manifest.features }, { id: 'other' }));
  expect(() => provideFeatures(other.scope)).toThrow('manifest "fixture", not "other"');
  expect(() => useFeature('app.header')).toThrow('needs a Vue scope');
  const app = createApp({});
  expect(() => app.runWithContext(() => effectScope().run(() => useFeature('app.header')))).toThrow(
    'found no features',
  );
});

test('a denial while a component fetches on the server is rendered', async () => {
  const { reader, publish } = setup();
  const child = {
    setup() {
      const exporting = useFeature('app.export');
      onServerPrefetch(async () => publish({ 'app.export': { killSwitch: true } }));
      return () => h('b', String(exporting.value.available));
    },
  };
  const app = createSSRApp({
    setup() {
      provideFeatures(reader);
      return () => h(child);
    },
  });
  expect(await renderToString(app)).toBe('<b>false</b>');
});

test('interleaved server renders do not mix and leave no subscription', async () => {
  const requests = Array.from({ length: 10 }, (_, index) => {
    const request = setup();
    if (index % 2) request.publish(modern);
    return request;
  });
  const child = {
    setup() {
      const header = useFeature('app.header');
      onServerPrefetch(() => Bun.sleep(1));
      return () => h('b', header.value.value);
    },
  };
  const html = await Promise.all(
    requests.map(({ reader }) =>
      renderToString(
        createSSRApp({
          setup() {
            provideFeatures(reader);
            return () => h(child);
          },
        }),
      ),
    ),
  );
  expect(html).toEqual(requests.map((_, i) => `<b>${i % 2 ? 'modern' : 'classic'}</b>`));
  expect(requests.map(({ live }) => live())).toEqual(requests.map(() => 0));
});
