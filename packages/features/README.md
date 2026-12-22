# @joinbud/features

Typed feature flags with targeting, rollouts, dependencies and user preferences. No dependencies, no network, no clock: the same inputs give the same decision everywhere.

```ts
import { configured, createFeatures, defineFeatures } from '@joinbud/features';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
});

// Local definitions only.
const local = createFeatures({ definitions });
local.scope({ environment: 'production', nowMs: Date.now() }).isEnabled('app.export');

// Following a project's configuration.
const features = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const scope = features.scope({ environment: 'production', nowMs: Date.now(), subjectId: 'u-1' });
const stop = scope.subscribe('app.home', ({ value }) => render(value));
features.apply(await loadConfiguration());
```

- Check `available` before activating anything. An unavailable feature returns its `safeDefault`.
- `apply` returns why a configuration was refused. The previous one stays in effect.
- The engine reads no clock. Call `scope.refreshTime(Date.now())` when a window or an expiry may have passed.
- A rollout is not an access control. Authorize on the server.

`@joinbud/features/schema` parses and validates untrusted JSON. `@joinbud/features/testing` creates isolated engines with forced values.

Behavior is defined by [the specification](https://github.com/knoxpo/joinbud/blob/main/spec/features/v1/semantics.md).
