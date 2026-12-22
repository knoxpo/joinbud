/** Read feature decisions as Angular signals, inside and outside an injection context. */
import assert from 'node:assert/strict';
import { computed, Injector, runInInjectionContext } from '@angular/core';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { createFeatureBindings } from '@joinbud/features-angular';

// #region bindings
const definitions = defineFeatures(
  {
    'shop.express': { kind: 'boolean', default: true, safeDefault: false },
    'shop.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
    },
  },
  { id: 'shop-1' },
);

// Once per set of definitions, next to them. Keys and values are typed from the definitions.
const { provideFeatures, injectFeature } = createFeatureBindings(definitions);
// #endregion

// #region scope
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const scope = engine.scope({
  environment: 'production',
  nowMs: Date.now(),
  subjectId: 'u-1',
});
const providers = [provideFeatures(() => scope)];
// #endregion

// #region component
// The class of a component or a service. A template reads the signals like any others.
class CheckoutPage {
  readonly home = injectFeature('shop.home');
  private readonly express = injectFeature('shop.express');
  readonly showExpress = computed(() => {
    const { available, value } = this.express();
    return available && value;
  });
}
// #endregion

// #region outside
// Made by hand here. In an application, use `inject(Injector)` or the injector you have.
const injector = Injector.create({ providers });
// Outside an injection context, name the injector. The subscription ends with it.
const express = injectFeature('shop.express', { injector });
// #endregion

const page = runInInjectionContext(injector, () => new CheckoutPage());
assert.deepEqual([page.home().value, page.showExpress()], ['classic', true]);
const applied = engine.apply({
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: definitions.id,
  revision: 1,
  features: { 'shop.home': { assign: 'modern' }, 'shop.express': { killSwitch: true } },
});
assert.equal(applied.ok, true);
assert.deepEqual([page.home().value, page.showExpress()], ['modern', false]);
assert.equal(express().available, false);
scope.dispose();
