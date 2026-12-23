/** The full client core: a Boolean feature that follows project configuration. */
import {
  configured,
  createFeatures,
  defineFeatures,
} from '../../../packages/gate/core/src/index.ts';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
});
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
engine.apply(JSON.parse('{}'));
console.log(engine.scope({ environment: 'production', nowMs: 0 }).isEnabled('app.export'));
