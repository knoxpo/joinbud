/** A client that loads its configuration over HTTP, keeps it current and decides itself. */
import {
  configured,
  createFeatures,
  defineFeatures,
} from '../../../packages/gate/core/src/index.ts';
import { connect, httpProvider } from '../../../packages/gate/core/src/providers.ts';

const engine = createFeatures({
  definitions: defineFeatures({
    'app.export': { kind: 'boolean', default: false, safeDefault: false },
  }),
  project: configured('shop'),
  environment: 'production',
});
await connect(
  engine,
  httpProvider({ url: '/features.json', fetch: (url, init) => fetch(url, init) }),
  { pollMs: 60_000 },
).settled;
console.log(engine.scope({ environment: 'production', nowMs: 0 }).isEnabled('app.export'));
