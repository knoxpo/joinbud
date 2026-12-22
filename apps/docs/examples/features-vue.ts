/** Read feature decisions as Vue refs, render them on a server and hydrate them in the browser. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures, type FeatureReader } from '@joinbud/features';
import { hydrateFeatures } from '@joinbud/features/hydration';
import { projectFeatures, serializeForHtml } from '@joinbud/features-server';
import { createFeatureBindings } from '@joinbud/features-vue';
import { createSSRApp, defineComponent, h } from 'vue';
import { renderToString } from 'vue/server-renderer';

// #region bindings
const definitions = defineFeatures(
  {
    'shop.express': {
      kind: 'boolean',
      default: true,
      safeDefault: false,
      visibility: 'server-resolved',
    },
    'shop.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
      visibility: 'server-resolved',
    },
  },
  { id: 'shop-1' },
);

// Once per set of definitions, next to them. Keys and values are typed from the definitions.
const { provideFeatures, useFeature } = createFeatureBindings(definitions);
// #endregion

// #region components
const Page = defineComponent(() => {
  const home = useFeature('shop.home');
  const express = useFeature('shop.express');
  return () =>
    h('main', { class: home.value.value }, [
      express.value.available && express.value.value ? h('button', 'Express checkout') : null,
    ]);
});

// Provides for the components below it. It cannot call useFeature itself.
const createShopApp = (features: FeatureReader<typeof definitions.features>) =>
  createSSRApp(
    defineComponent(() => {
      provideFeatures(features);
      return () => h(Page);
    }),
  );
// #endregion

// #region server
// One engine for the whole server, one scope for each request.
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});

async function renderPage(userId: string, sessionLabel: string): Promise<string> {
  const scope = engine.scope(
    { environment: 'production', nowMs: Date.now(), subjectId: userId },
    { pinned: true },
  );
  try {
    const html = await renderToString(createShopApp(scope));
    const json = serializeForHtml(projectFeatures(scope, { audience: sessionLabel }));
    return `<div id="app">${html}</div><script type="application/json" id="features">${json}</script>`;
  } finally {
    scope.dispose();
  }
}
// #endregion

// #region browser
export function startPage(json: string, sessionLabel: string) {
  const features = hydrateFeatures(definitions, JSON.parse(json), {
    environment: 'production',
    audience: sessionLabel,
  });
  createShopApp(features).mount('#app');
  // Pass newer projections from the server to `features.update`.
  return features;
}
// #endregion

const main = (page: string) => page.match(/<main.*<\/main>/)?.[0];
assert.equal(
  main(await renderPage('u-1', 'page-1')),
  '<main class="classic"><button>Express checkout</button></main>',
);
const applied = engine.apply({
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: definitions.id,
  revision: 1,
  features: { 'shop.home': { assign: 'modern' }, 'shop.express': { killSwitch: true } },
});
assert.equal(applied.ok, true);
const page = await renderPage('u-1', 'page-2');
assert.equal(main(page), '<main class="modern"><!----></main>');

// The browser starts from the decisions of the server and renders the same markup.
const hydrated = hydrateFeatures(
  definitions,
  JSON.parse(page.match(/id="features">(.*)<\/script>/)?.[1] ?? ''),
  { environment: 'production', audience: 'page-2' },
);
assert.equal(await renderToString(createShopApp(hydrated)), main(page));
engine.dispose();
