# @joinbud/features-vue

Vue bindings for [`@joinbud/features`](../features): decisions as read-only refs. Not published.

```ts
import { createFeatures, defineFeatures } from '@joinbud/features';
import { createFeatureBindings } from '@joinbud/features-vue';
import { createApp, defineComponent, h } from 'vue';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: true, safeDefault: false },
});
const { provideFeatures, useFeature } = createFeatureBindings(definitions);

const ExportButton = defineComponent(() => {
  const exporting = useFeature('app.export');
  return () => (exporting.value.available && exporting.value.value ? h('button', 'Export') : null);
});

const scope = createFeatures({ definitions }).scope({
  environment: 'production',
  nowMs: Date.now(),
});
const App = defineComponent(() => {
  provideFeatures(scope);
  return () => h(ExportButton);
});
createApp(App).mount('#app');
```

`provideFeatures` accepts a scope or the result of `hydrateFeatures`. For hydration, provide the projection of the server on the client, so that both render the same.

## Limits

- `provideFeatures` serves the components below. As with Vue's `provide`, the component that calls it cannot use the features itself.
- The ref is replaced when the value or the availability changes. Its `revision` may lag.
- The key and the reader are fixed at setup. To switch to another scope, give the providing component a new `key`.
- Features that change together are rendered together. A watcher with `flush: 'sync'` runs between them and may see only the first.
- Nothing is subscribed during server rendering, because Vue does not dispose component scopes there. The ref reads the decision when the component renders, and markup already rendered does not change. Use one scope per request, with `pinned: true`.
- The application owns the scope. The bindings never dispose it.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
