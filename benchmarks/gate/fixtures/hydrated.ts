/** A client that shows the decisions of its server and cannot decide itself. */

import { hydrateFeatures } from '../../../packages/gate/core/src/hydration.ts';
import { defineFeatures } from '../../../packages/gate/core/src/index.ts';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
});
const features = hydrateFeatures(definitions, await (await fetch('/decisions')).json(), {
  environment: 'production',
});
console.log(features.isEnabled('app.export'));
