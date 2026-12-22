// Features shared by the tests (server render) and the browser fixture.
import { createFeatures, defineFeatures, type FeatureReader } from '@joinbud/features';

const definitions = defineFeatures({
  home: {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
    authority: { user: 'eligible-preference' },
    requiredCapabilities: ['screen'],
  },
});

/** A scope, and a reader over it that counts the subscriptions in place. */
export function setup() {
  const context = { environment: 'test', nowMs: 0, capabilities: ['screen'] };
  const scope = createFeatures({ definitions }).scope(context);
  const count = { active: 0 };
  const reader: FeatureReader<typeof definitions.features> = {
    ...scope,
    subscribe(key, listener) {
      const stop = scope.subscribe(key, listener);
      count.active++;
      return () => {
        count.active--;
        stop();
      };
    },
  };
  const choose = (value: 'classic' | 'modern') => void scope.setPreference('home', value);
  const deny = () => scope.updateContext({ ...context, capabilities: [] });
  return { scope, reader, count, choose, deny };
}
