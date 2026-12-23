/** Smallest realistic client: one Boolean feature, evaluated once. */
import { createFeatures, defineFeatures } from '../../../packages/gate/core/src/index.ts';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
});
const scope = createFeatures({ definitions }).scope({ environment: 'production', nowMs: 0 });
console.log(scope.isEnabled('app.export'));
