# @joinbud/features-angular

Angular bindings for [`@joinbud/features`](../features): decisions as Angular signals. Not published.

```ts
import { Component } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { createFeatures, defineFeatures } from '@joinbud/features';
import { createFeatureBindings } from '@joinbud/features-angular';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: true, safeDefault: false },
});
const { provideFeatures, injectFeature } = createFeatureBindings(definitions);

@Component({
  selector: 'app-root',
  template: `
    @if (exporting().available && exporting().value) {
      <button type="button">Export</button>
    }
  `,
})
class App {
  readonly exporting = injectFeature('app.export');
}

const scope = createFeatures({ definitions }).scope({
  environment: 'production',
  nowMs: Date.now(),
});
bootstrapApplication(App, { providers: [provideFeatures(() => scope)] });
```

`provideFeatures` accepts a scope or the result of `hydrateFeatures`. For hydration, provide the projection of the server on the client, so that both render the same.

Outside an injection context, pass one: `injectFeature('app.export', { injector })`. Zoneless and zone-based change detection both work.

## Limits

- The signal changes when the value or the availability changes. Its `revision` may lag.
- The key and the reader are fixed when the feature is injected.
- Features that change together are rendered together. Code that reads the signals inside a listener of the scope may see only the first change.
- On a server, use one scope per request, with `pinned: true`. Angular destroys the application after the render, which ends the subscriptions. A component whose constructor throws is never destroyed, so dispose the scope when the request ends.
- The application owns the scope. The bindings never dispose it, even when the factory created it.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
