/** Read feature decisions in React components, render them on a server and hydrate them in the browser. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { type HydratedFeatures, hydrateFeatures } from '@joinbud/features/hydration';
import { createFeatureBindings } from '@joinbud/features-react';
import { projectFeatures, serializeForHtml } from '@joinbud/features-server';
import { useEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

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

// Once per set of definitions, at module level. Keys and values are typed from the definitions.
const { FeaturesProvider, useFeature } = createFeatureBindings(definitions);
// #endregion

// #region components
function ExpressButton() {
  const { available, value } = useFeature('shop.express');
  return available && value ? <button type="button">Express checkout</button> : null;
}

function Page() {
  const home = useFeature('shop.home');
  return (
    <main className={home.value}>
      <ExpressButton />
    </main>
  );
}
// #endregion

// #region server
// One engine for the whole server, one scope for each request.
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});

function renderPage(userId: string, sessionLabel: string): string {
  const scope = engine.scope(
    { environment: 'production', nowMs: Date.now(), subjectId: userId },
    { pinned: true },
  );
  try {
    const html = renderToString(
      <FeaturesProvider features={scope}>
        <Page />
      </FeaturesProvider>,
    );
    const json = serializeForHtml(projectFeatures(scope, { audience: sessionLabel }));
    return `<div id="root">${html}</div><script type="application/json" id="features">${json}</script>`;
  } finally {
    scope.dispose();
  }
}
// #endregion

// #region browser
type ShopFeatures = HydratedFeatures<typeof definitions.features>;

/** Asks the server for newer decisions once the page has rendered, then every minute. */
function RefreshFeatures({ features }: { features: ShopFeatures }) {
  useEffect(() => {
    const refresh = async () => {
      const response = await fetch('/features');
      if (response.ok) features.update(await response.json());
    };
    const run = () => void refresh().catch((error) => console.warn('Features not updated', error));
    run();
    const timer = setInterval(run, 60_000);
    return () => clearInterval(timer);
  }, [features]);
  return null;
}

export function startPage(root: HTMLElement, json: string, sessionLabel: string) {
  const features = hydrateFeatures(definitions, JSON.parse(json), {
    environment: 'production',
    audience: sessionLabel,
  });
  hydrateRoot(
    root,
    <FeaturesProvider features={features}>
      <Page />
      <RefreshFeatures features={features} />
    </FeaturesProvider>,
  );
}
// #endregion

const publish = (revision: number, features: object) =>
  assert.equal(
    engine.apply({
      schemaVersion: 1,
      project: 'shop',
      environment: 'production',
      manifestId: definitions.id,
      revision,
      features,
    }).ok,
    true,
  );
const main = (page: string) => page.match(/<main.*<\/main>/)?.[0];

const first = renderPage('u-1', 'page-1');
assert.equal(
  main(first),
  '<main class="classic"><button type="button">Express checkout</button></main>',
);
publish(1, { 'shop.home': { assign: 'modern' }, 'shop.express': { killSwitch: true } });
const second = renderPage('u-1', 'page-2');
assert.equal(main(second), '<main class="modern"></main>');

// The browser starts from the decisions of the server and renders the same markup.
const json = second.match(/id="features">(.*)<\/script>/)?.[1] ?? '';
const hydrated = hydrateFeatures(definitions, JSON.parse(json), {
  environment: 'production',
  audience: 'page-2',
});
const again = renderToString(
  <FeaturesProvider features={hydrated}>
    <Page />
    <RefreshFeatures features={hydrated} />
  </FeaturesProvider>,
);
assert.equal(again, main(second));
assert.throws(() => renderToString(<Page />), /needs a FeaturesProvider/);
engine.dispose();
