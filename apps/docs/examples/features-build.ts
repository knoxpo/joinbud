/** Leave a feature implementation out of a bundle by fixing the feature's value when building. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures, type FeatureConfig } from '@joinbud/features';
import {
  checkStaticOutput,
  staticConflicts,
  staticDefines,
  staticFeatures,
} from '@joinbud/features/build';
import { featureModule } from '@joinbud/features/orchestration';

// #region define
const definitions = defineFeatures({
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
  'app.search': { kind: 'boolean', default: false, safeDefault: false },
});

// What this build fixes. Every other feature stays a runtime decision.
const fixed = { 'app.home': 'classic' } as const;
// #endregion

// #region sources
// Files of a small application, given as text so that this example needs no folder.
const files = {
  '/app/main.ts': `
    export const loaders = {
      classic: () => import('./classic.ts'),
      modern: __FEATURE__.app.home === 'classic' ? undefined : () => import('./modern.ts'),
    };`,
  '/app/classic.ts': `export const home = 'the classic home page';`,
  '/app/modern.ts': `export const home = 'the modern home page';`,
};
// #endregion

// #region bun
const result = await Bun.build({
  entrypoints: ['/app/main.ts'],
  files,
  splitting: true,
  define: staticDefines(definitions, fixed),
});
for (const output of result.outputs)
  if (/\.[cm]?js$/.test(output.path)) checkStaticOutput(output.path, await output.text());
// #endregion

assert.equal(result.success, true);
const code = (await Promise.all(result.outputs.map((output) => output.text()))).join('\n');
assert.equal(code.includes('the classic home page'), true);
assert.equal(code.includes('the modern home page'), false);
assert.deepEqual(staticDefines(definitions, fixed), { '__FEATURE__.app.home': '"classic"' });
assert.throws(() => checkStaticOutput('main.js', 'if (__FEATURE__.app.hoem) start();'), {
  code: 'unknown-feature',
});

// #region vite
// In vite.config.ts: `export default defineConfig(viteConfig)`.
const viteConfig = { plugins: [staticFeatures(definitions, fixed)] };
// #endregion

assert.deepEqual(viteConfig.plugins[0].config(), {
  define: { '__FEATURE__.app.home': '"classic"' },
});

// #region engine
declare const __FEATURE__: { readonly app: { readonly home: 'classic' | 'modern' } };

function start(config: unknown) {
  const features = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config,
    static: { 'app.home': __FEATURE__.app.home }, // the value the bundler used
  });
  const scope = features.scope({ environment: 'production', nowMs: Date.now() });
  return featureModule(scope, 'app.home', {
    variants: {
      classic: () => 'classic page',
      modern: __FEATURE__.app.home === 'classic' ? undefined : () => 'modern page',
    },
    unavailable: () => 'classic page', // always ships, because a denial still works
  });
}
// #endregion

// #region conflicts
const policy: FeatureConfig = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  features: { 'app.home': { assign: 'modern' } },
};
for (const { path, value, fixed: built } of staticConflicts(definitions, fixed, policy))
  console.log(`${path} asks for ${value}, but this build always uses ${built}`);
// #endregion

assert.deepEqual(staticConflicts(definitions, fixed, policy), [
  { feature: 'app.home', path: 'features.app.home.assign', value: 'modern', fixed: 'classic' },
]);

// Without the bundler there are no constants, so the example sets them, as a unit test would.
Object.assign(globalThis, { __FEATURE__: { app: { home: 'classic' } } });
const home = await start(policy).load();
assert.equal(home.name, 'classic');
assert.equal(home.decision.reason, 'static');
const killed = await start({ ...policy, features: { 'app.home': { killSwitch: true } } }).load();
assert.equal(killed.name, 'unavailable');
assert.equal(killed.implementation, 'classic page');
