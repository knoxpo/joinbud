# @joinbud/features-delta

Reads [`@joinbud/features`](../features) decisions as [`@joinbud/delta`](../delta) signals.

```ts
import { computed } from '@joinbud/delta';
import { createFeatures, defineFeatures } from '@joinbud/features';
import { featureSignal } from '@joinbud/features-delta';

const definitions = defineFeatures({
  'app.chat': { kind: 'boolean', default: true, safeDefault: false },
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
});
const features = createFeatures({ definitions });
const scope = features.scope({ environment: 'production', nowMs: Date.now() });

const chat = featureSignal(scope, 'app.chat');
const home = featureSignal(scope, 'app.home');
const title = computed(() => {
  const { available, value } = chat();
  return `${home().value}${available && value ? ' with chat' : ''}`;
});
const stop = title.subscribe((text) => console.log(text));

stop();
scope.dispose();
```

- `featureSignal(reader, key)` accepts a scope or hydrated features. The same reader and key give the same signal.
- Features that change in one commit reach a computed together, so it publishes once.
- Check `available` before activating anything.

## Limits

- The first call for a key subscribes to the reader, whether or not anything observes the signal. Delta has no public way to learn that a signal is observed, and without the subscription an unobserved read could be out of date. There is one subscription per reader and key, and `dispose()` of the reader ends it. On a server, dispose the scope at the end of the request.
- After disposal a signal keeps its last decision. Asking for another key then throws.
- A signal moves when the reader notifies it. A listener you added to the same reader earlier runs before that, and should use the decision it is given.
- A signal publishes when value or availability changes. The `revision` of its decision may lag.

Licensed under either of MIT or Apache-2.0 at your option.
