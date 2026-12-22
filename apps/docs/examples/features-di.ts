/** Let a feature choose the implementation behind a dependency injection token, once per request. */
import assert from 'node:assert/strict';
import { createInjector, inject, service, token } from '@joinbud/di';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { FEATURES, provideFeature } from '@joinbud/features-joinbud/di';

// #region features
const definitions = defineFeatures(
  {
    'app.search': {
      kind: 'variant',
      variants: ['basic', 'ranked'],
      default: 'basic',
      safeDefault: 'basic',
    },
  },
  { id: 'shop-1' },
);
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
// #endregion

// #region implementations
interface Search {
  find(text: string): string;
}
const SEARCH = token<Search>('SEARCH');

const basic = service<Search>(() => ({ find: (text) => `basic results for ${text}` }), {
  name: 'basicSearch',
});
const ranked = service<Search>(() => ({ find: (text) => `ranked results for ${text}` }), {
  name: 'rankedSearch',
});

const searchProvider = provideFeature(SEARCH, {
  feature: 'app.search',
  implementations: { basic, ranked },
  fallback: basic,
});
// #endregion

// #region request
const app = createInjector();

function handleSearch(userId: string, text: string): string {
  const scope = engine.scope(
    { environment: 'production', nowMs: Date.now(), subjectId: userId },
    { pinned: true },
  );
  const request = app.createChild({
    providers: [{ provide: FEATURES, useValue: scope }, searchProvider],
  });
  try {
    return request.get(SEARCH).find(text);
  } finally {
    request.dispose();
    scope.dispose();
  }
}
// #endregion

// #region read
// Inject the token once, and read the feature on every call.
const banner = service(
  () => {
    const features = inject(FEATURES);
    return {
      text: () => (features.evaluate('app.search').available ? 'Search' : 'Search is limited'),
    };
  },
  { name: 'banner' },
);
// #endregion

const publish = (revision: number, policy: object) =>
  assert.equal(
    engine.apply({
      schemaVersion: 1,
      project: 'shop',
      environment: 'production',
      manifestId: definitions.id,
      revision,
      features: { 'app.search': policy },
    }).ok,
    true,
  );
publish(1, {
  ruleAssignments: [
    { id: 'pilot', if: { attribute: 'subjectId', op: 'eq', value: 'u-1' }, value: 'ranked' },
  ],
});
assert.equal(handleSearch('u-1', 'lamps'), 'ranked results for lamps');
assert.equal(handleSearch('u-2', 'lamps'), 'basic results for lamps');

// An injector keeps the implementation it chose first.
const scope = engine.scope({ environment: 'production', nowMs: 0, subjectId: 'u-1' });
const child = app.createChild({
  providers: [{ provide: FEATURES, useValue: scope }, searchProvider, banner],
});
const search = child.get(SEARCH);
assert.equal(child.get(banner).text(), 'Search');
publish(2, { killSwitch: true });
assert.equal(child.get(SEARCH), search);
assert.equal(search.find('lamps'), 'ranked results for lamps');
assert.equal(child.get(banner).text(), 'Search is limited');
assert.equal(handleSearch('u-1', 'lamps'), 'basic results for lamps');
app.dispose();
scope.dispose();
